-- XREQ-091 package management: version numbers and history order, non-archived
-- filter, unpublished drafts, version notes, suggested validity and lesson formats.
-- Paid eligibility-only events admit current allowed-package holders without a fee.
begin;

-- Drafts never feed sales or rights; publication remains the only writer of versions.
create table private.product_drafts(
 id uuid primary key,
 org_id uuid not null references core.organizations(id) on delete cascade,
 center_id uuid not null,
 product_id uuid,
 version bigint not null default 1 check(version>0),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 terms jsonb not null check(jsonb_typeof(terms)='object'),
 version_note text check(version_note is null or length(btrim(version_note)) between 1 and 2000),
 foreign key(org_id,center_id) references core.centers(org_id,id) on delete cascade,
 foreign key(org_id,product_id) references core.products(org_id,id) on delete cascade
);
create unique index product_drafts_one_per_product on private.product_drafts(org_id,product_id) where product_id is not null;
create index product_drafts_page on private.product_drafts(org_id,center_id,created_at,id);
alter table private.product_drafts enable row level security;
revoke all on private.product_drafts from public,anon,authenticated;
grant select,insert,update,delete on private.product_drafts to service_role;

alter table core.product_versions add column if not exists version_note text check(version_note is null or length(btrim(version_note)) between 1 and 2000);
alter table core.product_versions add column if not exists suggested_validity_days integer check(suggested_validity_days is null or suggested_validity_days between 1 and 3650);
-- A lesson scope may narrow to group or private sessions; null keeps both formats.
alter table core.product_scopes add column if not exists session_formats text[]
 check(session_formats is null or (cardinality(session_formats) between 1 and 2
  and session_formats<@array['group','private']::text[] and 'lesson'=any(usage_targets) and event_id is null));

create or replace function private.lesson_scope_matches(org uuid,session uuid,product uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from core.sessions s join core.product_scopes sc on sc.org_id=s.org_id and sc.product_version_id=product
 where s.org_id=org and s.id=session and 'lesson'=any(sc.usage_targets) and sc.event_id is null
 and (sc.class_id is null or sc.class_id=s.class_id)
 and (sc.session_formats is null or s.format=any(sc.session_formats))
 and ((sc.scope_kind in ('center_discipline','center_all_disciplines') and sc.center_id=s.center_id) or sc.scope_kind in ('organization_discipline','organization_all'))
 and (sc.scope_kind in ('center_all_disciplines','organization_all') or sc.discipline_id=s.discipline_id))
$$;

-- Optional keys are emitted only when stored, so existing terms stay byte-identical.
create or replace function private.catalog_terms(org uuid,product uuid,wanted_version uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('name',v.published_name,'kind',v.kind,'booking_mode',v.booking_mode,'credits',v.credits,
 'price_minor',v.price_minor::text,'currency',v.currency,'freeze',v.freeze_terms,'refund',v.refund_terms,'quota',v.quota,
 'scopes',coalesce((select jsonb_agg(jsonb_build_object('scope_kind',s.scope_kind,'center_id',s.center_id,
 'discipline_id',s.discipline_id,'class_id',s.class_id,'event_id',s.event_id,'usage_targets',to_jsonb(s.usage_targets))
 ||case when s.session_formats is null then '{}'::jsonb else jsonb_build_object('session_formats',to_jsonb(s.session_formats)) end order by s.created_at,s.id)
 from core.product_scopes s where s.org_id=org and s.product_version_id=v.id),'[]'::jsonb))
 ||case when v.suggested_validity_days is null then '{}'::jsonb else jsonb_build_object('suggested_validity_days',v.suggested_validity_days) end
 from core.products p join core.product_versions v on v.org_id=p.org_id and v.product_id=p.id
 where p.org_id=org and p.id=product and v.id=wanted_version
$$;

create function private.product_draft_write(r jsonb,org uuid,center uuid,new_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
#variable_conflict use_column
declare d private.product_drafts;action text:=r#>>'{draft,action}';draft_id uuid:=(r#>>'{draft,id}')::uuid;expected bigint:=(r#>>'{draft,expected_version}')::bigint;
 product uuid:=(r->>'product_id')::uuid;
begin
 if center is null or action not in ('save','discard') or r->>'expected_version' is not null
  or (action='save' and (r->'terms' is null or jsonb_typeof(r->'terms')<>'object'))
  or (action='discard' and (draft_id is null or r ? 'version_note'))
  or (r->>'version_note' is not null and length(btrim(r->>'version_note')) not between 1 and 2000) then perform private.fail('VALIDATION_FAILED');end if;
 if draft_id is not null then
  select x.* into d from private.product_drafts x where x.org_id=org and x.center_id=center and x.id=draft_id for update;
  if d.id is null then perform private.fail('NOT_FOUND');end if;
  if expected is null or d.version<>expected then perform private.fail('VERSION_CONFLICT');end if;
  if action='discard' then
   delete from private.product_drafts x where x.org_id=org and x.id=d.id;
   return jsonb_build_object('id',d.id,'version',d.version+1,'audit',jsonb_build_object('action','discard','before',jsonb_build_object('product_id',d.product_id,'version',d.version)));
  end if;
  if d.product_id is distinct from product then perform private.fail('VALIDATION_FAILED');end if;
  update private.product_drafts x set terms=r->'terms',version_note=r->>'version_note',version=x.version+1,updated_at=now() where x.org_id=org and x.id=d.id;
  return jsonb_build_object('id',d.id,'version',d.version+1,'audit',jsonb_build_object('action','save','before',jsonb_build_object('product_id',d.product_id,'version',d.version)));
 end if;
 if expected is not null then perform private.fail('VALIDATION_FAILED');end if;
 if product is not null then
  perform 1 from core.products p where p.org_id=org and p.center_id=center and p.id=product and p.state<>'archived' for update;
  if not found then perform private.fail(case when exists(select 1 from core.products p where p.org_id=org and p.center_id=center and p.id=product) then 'INVALID_STATE_TRANSITION' else 'NOT_FOUND' end);end if;
  if exists(select 1 from private.product_drafts x where x.org_id=org and x.product_id=product) then perform private.fail('VERSION_CONFLICT');end if;
 end if;
 insert into private.product_drafts(id,org_id,center_id,product_id,terms,version_note) values(new_id,org,center,product,r->'terms',r->>'version_note');
 return jsonb_build_object('id',new_id,'version',1,'audit',jsonb_build_object('action','save','product_id',product));
end$$;

create function private.product_version_number(org uuid,version_id uuid) returns bigint
language sql stable security invoker set search_path='' as $$
 -- Publication ordinal within the product; ties follow the effective-version reader order.
 select count(*) from core.product_versions x join core.product_versions v on v.org_id=org and v.id=version_id
 where x.org_id=org and x.product_id=v.product_id and (x.effective_at,x.created_at,x.id)<=(v.effective_at,v.created_at,v.id)
$$;
create or replace function private.product_management_page(r jsonb,org uuid,center uuid,actor uuid,account uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
#variable_conflict use_column
declare view_name text:=coalesce(r->>'view','products');newest bool:=coalesce(r->>'order','oldest_first')='newest_first';items jsonb;totals jsonb;result jsonb;at timestamptz:=clock_timestamp();is_starter bool:=private.current_plan_name(org)='starter';
begin
 if center is null or not private.is_manager(org,actor,center) then perform private.fail('FORBIDDEN');end if;
 if view_name not in ('products','versions','sales','drafts') or coalesce(r->>'order','oldest_first') not in ('oldest_first','newest_first')
  or coalesce(r->>'status','all') not in ('all','not_archived','on_sale','closed','archived') then perform private.fail('VALIDATION_FAILED');end if;
 if view_name not in ('products','drafts') and r->>'product_id' is null then perform private.fail('VALIDATION_FAILED');end if;
 if r->>'product_id' is not null and not exists(select 1 from core.products p where p.org_id=org and p.center_id=center and p.id=(r->>'product_id')::uuid) then perform private.fail('NOT_FOUND');end if;
 if coalesce((r->>'include_timed_products')::bool,false) then perform private.require_feature(org,'F16');end if;
 with catalog as materialized(
  select p.* from core.products p join lateral(select v.id,v.kind from core.product_versions v where v.org_id=org and v.product_id=p.id and v.effective_at<=at order by v.effective_at desc,v.created_at desc,v.id desc limit 1) v on true
  where p.org_id=org and p.center_id=center and (not is_starter or private.starter_product_allowed(org,v.id)) and (v.kind='credits' or coalesce((r->>'include_timed_products')::bool,false))
 ), current_rights as materialized(
  select s.id,s.person_id,s.product_version_id from core.sales s join core.entitlement_accounts a on a.org_id=s.org_id and a.sale_id=s.id
  join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id join catalog p on p.id=v.product_id
  where s.org_id=org and s.center_id=center and (not is_starter or private.member_summary_enabled(org,array['finance_get_v1'],jsonb_build_object('org_id',org,'center_id',center,'person_id',private.p07_person_root(org,s.person_id)))) and s.state='active' and a.state='active' and s.valid_from<=at and s.valid_until>at
   and (v.kind='timed' or private.credit_available(org,s.id)+(select coalesce(sum(x.quantity),0) from core.entitlement_allocations x where x.org_id=org and x.sale_id=s.id and x.state='reserved')>0)
 ) select jsonb_build_object('on_sale',(select count(*) from catalog p where p.state='active'),'closed',(select count(*) from catalog p where p.state='inactive'),
  'archived',(select count(*) from catalog p where p.state='archived'),'active_right_holders',(select count(distinct private.p07_person_root(org,s.person_id)) from current_rights s),
  'last_30_days',coalesce((select jsonb_agg(jsonb_build_object('currency',q.currency,'sales',q.n,'net_minor',q.net::text) order by q.currency) from(
   select s.currency,count(*) n,sum(s.net_minor::numeric) net from core.sales s join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id join catalog p on p.id=v.product_id
   where s.org_id=org and s.center_id=center and (not is_starter or private.member_summary_enabled(org,array['finance_get_v1'],jsonb_build_object('org_id',org,'center_id',center,'person_id',private.p07_person_root(org,s.person_id)))) and s.created_at>=at-interval '30 days' and s.created_at<=at group by s.currency) q),'[]'::jsonb)) into totals;
 if view_name='products' then
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'version',p.version,'created_at',p.created_at,'state',p.state,'name',p.name,'version_id',v.id,'version_number',private.product_version_number(org,v.id),'terms',private.catalog_terms(org,p.id,v.id),
   'draft',(select jsonb_build_object('id',x.id,'version',x.version) from private.product_drafts x where x.org_id=org and x.product_id=p.id),
   'active_right_holders',(select count(distinct private.p07_person_root(org,s.person_id)) from core.sales s join core.entitlement_accounts a on a.org_id=s.org_id and a.sale_id=s.id join core.product_versions x on x.org_id=s.org_id and x.id=s.product_version_id
    where s.org_id=org and s.center_id=center and (not is_starter or private.member_summary_enabled(org,array['finance_get_v1'],jsonb_build_object('org_id',org,'center_id',center,'person_id',private.p07_person_root(org,s.person_id)))) and x.product_id=p.id and s.state='active' and a.state='active' and s.valid_from<=at and s.valid_until>at
     and (x.kind='timed' or private.credit_available(org,s.id)+(select coalesce(sum(z.quantity),0) from core.entitlement_allocations z where z.org_id=org and z.sale_id=s.id and z.state='reserved')>0))) order by p.created_at,p.id),'[]') into items
  from core.products p join lateral(select x.* from core.product_versions x where x.org_id=org and x.product_id=p.id and x.effective_at<=at order by x.effective_at desc,x.created_at desc,x.id desc limit 1) v on true
  where p.org_id=org and p.center_id=center and (not is_starter or private.starter_product_allowed(org,v.id)) and (r->>'product_id' is null or p.id=(r->>'product_id')::uuid)
   and (v.kind='credits' or coalesce((r->>'include_timed_products')::bool,false))
   and (coalesce(r->>'status','all')='all' or (r->>'status'='not_archived' and p.state<>'archived') or p.state=case r->>'status' when 'on_sale' then 'active' when 'closed' then 'inactive' when 'archived' then 'archived' end)
   and (r->>'query' is null or strpos(lower(p.name),lower(r->>'query'))>0);
 elsif view_name='versions' then
  select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'version',v.version,'version_number',private.product_version_number(org,v.id),'created_at',v.created_at,'product_id',v.product_id,'terms',private.catalog_terms(org,v.product_id,v.id))||case when v.version_note is null then '{}'::jsonb else jsonb_build_object('version_note',v.version_note) end order by case when newest then v.created_at end desc,case when newest then v.id end desc,v.created_at,v.id),'[]') into items
  from core.product_versions v where v.org_id=org and v.center_id=center and (not is_starter or private.starter_product_allowed(org,v.id)) and v.product_id=(r->>'product_id')::uuid
   and (v.kind='credits' or coalesce((r->>'include_timed_products')::bool,false)) and (r->>'query' is null or strpos(lower(v.published_name),lower(r->>'query'))>0);
 elsif view_name='drafts' then
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'version',x.version,'created_at',x.created_at,'updated_at',x.updated_at,'target_product_id',x.product_id,'terms',x.terms)
   ||case when x.version_note is null then '{}'::jsonb else jsonb_build_object('version_note',x.version_note) end
   order by case when newest then x.created_at end desc,case when newest then x.id end desc,x.created_at,x.id),'[]') into items
  from private.product_drafts x where x.org_id=org and x.center_id=center and (r->>'product_id' is null or x.product_id=(r->>'product_id')::uuid)
   and (x.terms->>'kind'='credits' or coalesce((r->>'include_timed_products')::bool,false)) and (r->>'query' is null or strpos(lower(x.terms->>'name'),lower(r->>'query'))>0);
 else
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'version',s.version,'created_at',s.created_at,'person_id',private.p07_person_root(org,s.person_id),
   'display_name',private.directory_person_name(org,center,actor,s.person_id),'product_version_id',v.id,'product_version_number',private.product_version_number(org,v.id),'product_name',v.published_name,'net_minor',s.net_minor::text,'currency',s.currency,'state',s.state) order by case when newest then s.created_at end desc,case when newest then s.id end desc,s.created_at,s.id),'[]') into items
  from core.sales s join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id where s.org_id=org and s.center_id=center and (not is_starter or private.member_summary_enabled(org,array['finance_get_v1'],jsonb_build_object('org_id',org,'center_id',center,'person_id',private.p07_person_root(org,s.person_id)))) and (not is_starter or private.starter_product_allowed(org,v.id)) and v.product_id=(r->>'product_id')::uuid
   and (v.kind='credits' or coalesce((r->>'include_timed_products')::bool,false)) and (r->>'query' is null or strpos(lower(v.published_name),lower(r->>'query'))>0);
 end if;
 result:=private.p06_page(items,r->'page',md5(jsonb_build_object('actor',actor,'account',account,'request',r-'request_id'-'page')::text),at);
 return result||jsonb_build_object('view',view_name,'totals',totals);
end$$;

do $patch$
declare b text:=pg_get_functiondef('private.execute_sale_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,uuid,uuid)'::regprocedure);a text;
begin
 foreach a in array array[$a$
 when 'product_publish_v1' then
  if r->>'expected_version' is not null$a$,$a$  insert into core.product_versions(id,org_id,center_id,product_id,published_name,kind,booking_mode,credits,price_minor,currency,refund_method,freeze_terms,quota,effective_at,refund_terms)
   values(record_id,org,center,selected,terms->>'name',terms->>'kind',terms->>'booking_mode',(terms->>'credits')::int,(terms->>'price_minor')::bigint,terms->>'currency',terms#>>'{refund,method}',terms->'freeze',nullif(terms->'quota','null'),now(),terms->'refund');$a$,$a$   insert into core.product_scopes(id,org_id,product_version_id,scope_kind,center_id,discipline_id,class_id,event_id,usage_targets)
    values(private.new_id(p_ids,idx),org,record_id,entry->>'scope_kind',(entry->>'center_id')::uuid,(entry->>'discipline_id')::uuid,(entry->>'class_id')::uuid,(entry->>'event_id')::uuid,array(select jsonb_array_elements_text(entry->'usage_targets')));$a$,$a$  subject:='product_versions';

 when 'collection_record_v1' then$a$] loop
  if array_length(string_to_array(b,a),1)<>2 then raise exception 'Product package publication anchor drift: %',left(a,60);end if;
 end loop;
 b:=replace(b,$a$
 when 'product_publish_v1' then
  if r->>'expected_version' is not null$a$,$a$
 when 'product_publish_v1' then
  if r#>>'{draft,action}' in ('save','discard') then
   terms:=private.product_draft_write(r,org,center,record_id);
   record_id:=(terms->>'id')::uuid;version_n:=(terms->>'version')::bigint;subject:='product_drafts';audit_delta:=terms->'audit';
  else
  if r->>'expected_version' is not null$a$);
 b:=replace(b,$a$  insert into core.product_versions(id,org_id,center_id,product_id,published_name,kind,booking_mode,credits,price_minor,currency,refund_method,freeze_terms,quota,effective_at,refund_terms)
   values(record_id,org,center,selected,terms->>'name',terms->>'kind',terms->>'booking_mode',(terms->>'credits')::int,(terms->>'price_minor')::bigint,terms->>'currency',terms#>>'{refund,method}',terms->'freeze',nullif(terms->'quota','null'),now(),terms->'refund');$a$,$a$  insert into core.product_versions(id,org_id,center_id,product_id,published_name,kind,booking_mode,credits,price_minor,currency,refund_method,freeze_terms,quota,effective_at,refund_terms,version_note,suggested_validity_days)
   values(record_id,org,center,selected,terms->>'name',terms->>'kind',terms->>'booking_mode',(terms->>'credits')::int,(terms->>'price_minor')::bigint,terms->>'currency',terms#>>'{refund,method}',terms->'freeze',nullif(terms->'quota','null'),now(),terms->'refund',r->>'version_note',(terms->>'suggested_validity_days')::int);$a$);
 b:=replace(b,$a$   insert into core.product_scopes(id,org_id,product_version_id,scope_kind,center_id,discipline_id,class_id,event_id,usage_targets)
    values(private.new_id(p_ids,idx),org,record_id,entry->>'scope_kind',(entry->>'center_id')::uuid,(entry->>'discipline_id')::uuid,(entry->>'class_id')::uuid,(entry->>'event_id')::uuid,array(select jsonb_array_elements_text(entry->'usage_targets')));$a$,$a$   insert into core.product_scopes(id,org_id,product_version_id,scope_kind,center_id,discipline_id,class_id,event_id,usage_targets,session_formats)
    values(private.new_id(p_ids,idx),org,record_id,entry->>'scope_kind',(entry->>'center_id')::uuid,(entry->>'discipline_id')::uuid,(entry->>'class_id')::uuid,(entry->>'event_id')::uuid,array(select jsonb_array_elements_text(entry->'usage_targets')),
     case when entry ? 'session_formats' then array(select distinct f from jsonb_array_elements_text(entry->'session_formats') f order by f) end);$a$);
 b:=replace(b,$a$  subject:='product_versions';

 when 'collection_record_v1' then$a$,$a$  if r#>>'{draft,action}'='publish' then
   -- The reviewed draft is consumed atomically with the version it became.
   delete from private.product_drafts x where x.org_id=org and x.center_id=center and x.id=(r#>>'{draft,id}')::uuid
    and x.version=(r#>>'{draft,expected_version}')::bigint and x.product_id is not distinct from (r->>'product_id')::uuid;
   if not found then perform private.fail(case when exists(select 1 from private.product_drafts x where x.org_id=org and x.center_id=center and x.id=(r#>>'{draft,id}')::uuid) then 'VERSION_CONFLICT' else 'NOT_FOUND' end);end if;
  end if;
  subject:='product_versions';
  end if;

 when 'collection_record_v1' then$a$);
 execute b;
 -- Discarding a draft carries no terms; the Starter shape check applies whenever terms exist.
 b:=pg_get_functiondef('private.starter_request_guard(text,jsonb,uuid)'::regprocedure);a:=$g$ if op='product_publish_v1' then
  if jsonb_array_length(r#>'{terms,scopes}')<>1$g$;
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Starter product draft anchor drift';end if;
 execute replace(b,a,$g$ if op='product_publish_v1' and r ? 'terms' then
  if jsonb_array_length(r#>'{terms,scopes}')<>1$g$);
 -- Draft receipts reference the draft, not a product version.
 b:=pg_get_functiondef('private.starter_replay_guard(text,uuid,uuid)'::regprocedure);a:=$g$elsif op='product_publish_v1' then if not private.starter_product_allowed(org,reference) then$g$;
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Starter product draft replay anchor drift';end if;
 execute replace(b,a,$g$elsif op='product_publish_v1' then if exists(select 1 from core.product_versions v where v.org_id=org and v.id=reference) and not private.starter_product_allowed(org,reference) then$g$);
end$patch$;

-- A paid eligibility-only event charges its fee only to people without a
-- current allowed package; holders join free and no lesson right is touched.
do $event$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.event_capacity_request(uuid,uuid,jsonb)'::regprocedure);
 a:=$x$((r#>>'{terms,fee_minor}')::bigint<>0 or jsonb_array_length(r#>'{terms,allowed_product_version_ids}')=0)$x$;
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Paid practice save anchor drift';end if;
 execute replace(b,a,$x$jsonb_array_length(r#>'{terms,allowed_product_version_ids}')=0$x$);

 b:=pg_get_functiondef('private.event_eligibility(uuid,uuid,uuid,uuid)'::regprocedure);
 a:=$x$  if private.event_package_eligible(org,event,target,e.terms,source) then return null;end if;
  return 'ENTITLEMENT_UNAVAILABLE';
 end if;$x$;
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Paid practice eligibility anchor drift';end if;
 execute replace(b,a,$x$  if private.event_package_eligible(org,event,target,e.terms,source) then return null;end if;
  if source is not null or (e.terms->>'fee_minor')::bigint=0 then return 'ENTITLEMENT_UNAVAILABLE';end if;
 end if;$x$);

 b:=pg_get_functiondef('private.preparation_eligibility(uuid,uuid,uuid,uuid)'::regprocedure);
 a:=$x$ if e.terms->>'package_usage'='eligibility_only' then
  if preparation is not null then return 'VALIDATION_FAILED';end if;$x$;
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Paid practice preparation anchor drift';end if;
 execute replace(b,a,$x$ if e.terms->>'package_usage'='eligibility_only' and ((e.terms->>'fee_minor')::bigint=0 or (preparation is null and private.event_package_eligible(org,event,target,e.terms))) then
  if preparation is not null then return 'VALIDATION_FAILED';end if;$x$);

 b:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 a:=$x$and terms->>'package_usage'='eligibility_only') then perform private.fail('VALIDATION_FAILED');end if;$x$;
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Paid practice payment anchor drift';end if;
 b:=replace(b,a,$x$and terms->>'package_usage'='eligibility_only' and (terms->>'fee_minor')::bigint=0) then perform private.fail('VALIDATION_FAILED');end if;$x$);
 a:=$x$   insert into core.event_registrations(id,org_id,center_id,event_id,person_id,amount_minor,currency,terms_hash,state,attendance_result,terms_snapshot,package_sale_id)$x$;
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Paid practice registration anchor drift';end if;
 b:=replace(b,a,$x$   if terms->>'package_usage'='eligibility_only' and (terms->>'fee_minor')::bigint>0 then
    -- A payment or the absence of a current allowed package selects the paid route.
    if r->>'sale_id' is null and (prep.id is not null or not private.event_package_eligible(org,e.id,target,terms)) then terms:=terms-'package_usage';
    else amount:=0;end if;
   end if;
$x$||a);
 execute b;
end$event$;
revoke all on function private.product_draft_write(jsonb,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.product_draft_write(jsonb,uuid,uuid,uuid) to service_role;
revoke all on function private.product_version_number(uuid,uuid) from public,anon,authenticated;
grant execute on function private.product_version_number(uuid,uuid) to service_role;
commit;
