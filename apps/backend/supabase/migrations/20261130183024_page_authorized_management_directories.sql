begin;

CREATE OR REPLACE FUNCTION private.instructor_finance_directory(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb; items jsonb; closed_count bigint; stamp timestamptz:=statement_timestamp();
 bounds private.offset_page_cursor; members uuid[];
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;
 perform private.assert_center(p_org,p_center);perform private.require_feature(p_org,'F20');
 if not private.is_org_reader(p_org,p_actor) and not private.is_manager(p_org,p_actor,p_center) then perform private.fail('FORBIDDEN');end if;
 if r?'interval' and ((r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz) then perform private.fail('VALIDATION_FAILED');end if;
 if r->>'view' not in ('instructors','earnings','payments') then perform private.fail('VALIDATION_FAILED');end if;
 if r->>'person_id' is not null then
  if not exists(select 1 from core.people where org_id=p_org and id=(r->>'person_id')::uuid) then perform private.fail('NOT_FOUND');end if;
  members:=private.p07_person_members(p_org,(r->>'person_id')::uuid);
 end if;
 bounds:=private.offset_page_bounds(r->'page',encode(extensions.digest(jsonb_build_object('actor',p_actor,'account',p_account,'request',r-'page'-'request_id')::text,'sha256'),'hex'));
 with payment_rows as materialized (
  select p.* from core.instructor_payments p where r->>'view'='payments' and p.org_id=p_org and p.center_id=p_center
   and (members is null or p.person_id=any(members))
   and (not r?'interval' or p.occurred_at>=(r#>>'{interval,starts_at}')::timestamptz and p.occurred_at<(r#>>'{interval,ends_at}')::timestamptz)
 ), earning_rows as materialized (
  select e.* from core.earnings e where r->>'view'='earnings' and e.org_id=p_org and e.center_id=p_center
   and (members is null or e.person_id=any(members))
   and (not r?'interval' or e.created_at>=(r#>>'{interval,starts_at}')::timestamptz and e.created_at<(r#>>'{interval,ends_at}')::timestamptz)
 ), names as materialized (
  select i.person_id,p.display_name from (select person_id from payment_rows union select person_id from earning_rows) i
  join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,i.person_id)
 ), corrections as (
  select a.previous_id,count(*) n from core.instructor_payments a join payment_rows b on b.previous_id is null and b.id=a.previous_id
  where a.org_id=p_org group by a.previous_id
 ), subjects as (
  select person_id from core.instructor_agreements where org_id=p_org and center_id=p_center
  union select person_id from core.earnings where org_id=p_org and center_id=p_center
  union select person_id from core.instructor_payments where org_id=p_org and center_id=p_center
  union select person_id from core.center_relationships where org_id=p_org and center_id=p_center and kind='instructor' and state='active'
 ), roots as (select distinct private.p07_person_root(p_org,person_id) id from subjects where members is null or person_id=any(members)),
 listed as materialized (
  select e.created_at at_time,e.id,item from earning_rows e join names p using(person_id)
  left join core.sessions s on s.org_id=e.org_id and s.id=e.session_id left join core.classes c on c.org_id=s.org_id and c.id=s.class_id
  left join core.disciplines d on d.org_id=s.org_id and d.id=s.discipline_id
  left join core.event_assignments ea on ea.org_id=e.org_id and ea.id=e.event_assignment_id left join core.events ev on ev.org_id=ea.org_id and ev.id=ea.event_id
  left join core.instructor_agreements ag on ag.org_id=e.org_id and ag.id=e.agreement_id
  cross join lateral (select 'earning'::text kind,private.earning_view(e::core.earnings) earning,p.display_name,
   coalesce(c.name,d.name,ev.name) session_name,e.agreement_id,ag.version agreement_version) item
  union all
  select p.occurred_at,p.id,item from payment_rows p join names n using(person_id) left join corrections a on a.previous_id=p.id
  cross join lateral (select 'payment'::text kind,p.id,p.person_id,n.display_name,coalesce(p.previous_id,p.id) root_payment_id,
   case when p.previous_id is null then 1+coalesce(a.n,0) else p.version end version,p.previous_id,p.direction,
   p.amount_minor::text amount_minor,p.currency,p.occurred_at,p.payment_details payment,p.reason) item
  union all
  select p.created_at,p.id,item from roots z join core.people p on p.org_id=p_org and p.id=z.id
  cross join lateral (select private.p07_person_members(p_org,p.id) family offset 0) f
  cross join lateral (
   select coalesce(array_agg(a.id order by a.created_at,a.id),'{}') all_ids,
    coalesce(array_agg(a.id order by a.created_at,a.id) filter(where a.id=private.agreement_at(p_org,p_center,a.person_id,a.discipline_id,a.format,stamp)),'{}') current_ids
   from core.instructor_agreements a where a.org_id=p_org and a.center_id=p_center and a.person_id=any(f.family)
  ) ag
  cross join lateral (select 'instructor'::text kind,p.id person_id,p.display_name,
   private.instructor_finance_totals(r||jsonb_build_object('person_id',p.id),p_org,p_center) totals,
   ag.all_ids agreement_ids,ag.current_ids current_agreement_ids) item
  where r->>'view'='instructors'
 ), selected as (
  select * from listed x order by x.at_time,x.id limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from listed)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item) order by x.at_time,x.id),'[]') from selected x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)),''::bytea order by x.at_time,x.id),''::bytea)),'hex') from listed x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item) order by x.at_time,x.id),'[]')::text) from listed x) end,stamp)
 into data from size;
 closed_count:=private.closed_earning_session_count(p_org,p_center,(r->>'person_id')::uuid,r->'interval');
 if r->'include_closed_session_count'='true'::jsonb then
  if r->>'view'<>'instructors' then perform private.fail('VALIDATION_FAILED');end if;
  select coalesce(jsonb_agg(x||jsonb_build_object('closed_session_count',
   private.closed_earning_session_count(p_org,p_center,(x->>'person_id')::uuid,r->'interval')) order by n),'[]')
  into items from jsonb_array_elements(data->'items') with ordinality q(x,n);
  data:=jsonb_set(data,'{items}',items);
 end if;
 return jsonb_build_object('data',data||jsonb_build_object('view',r->'view','totals',private.instructor_finance_totals(r,p_org,p_center),'closed_session_count',closed_count),'primary_id',p_center,'subject','centers');
end
$function$;

CREATE OR REPLACE FUNCTION private.tracking_directory(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid, p_auth uuid, p_session uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb;summary jsonb;stamp timestamptz:=statement_timestamp();bounds private.offset_page_cursor;
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;perform private.assert_center(p_org,p_center);
 if r?'interval' and (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
 bounds:=private.offset_page_bounds(r->'page',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,'request',r-'page'-'request_id')::text,'sha256'),'hex'));
 with entries as (
  select q.id,q.created_at,'operation'::text kind,q.operation,
   case when q.result_expires_at<=stamp then 'result_expired' else q.state end state,q.state native_state,
   q.result_expires_at expires_at,null::bigint progress_count,null::bigint total_count,null::text safe_error_code,
   null::timestamptz next_attempt_at,case when q.business_reference is not null and q.result_expires_at>stamp then jsonb_build_object('type',c.subject,'id',q.business_reference) end result_reference,
   null::private.p06_jobs job
  from private.p06_contexts c join core.operation_receipts q on q.id=c.receipt_id and q.org_id=c.org_id
  where c.org_id=p_org and c.account_id=p_account and q.actor_account_id=p_account and (c.request->>'center_id')::uuid=p_center
   and private.tracking_original_allowed(c.operation,c.request,p_auth,p_session,ids)
  union all
  select p.id,p.created_at,'preview',c.operation,case when p.state='current' and c.expires_at<=stamp then 'expired' else p.state end,p.state,
   c.expires_at,null,null,null,null,null,null
  from private.p06_previews c join core.previews p on p.org_id=c.org_id and p.id=c.preview_id
  where c.org_id=p_org and c.account_id=p_account and p.actor_account_id=p_account and (c.request->>'center_id')::uuid=p_center
   and private.tracking_original_allowed(c.operation,c.request,p_auth,p_session,ids)
  union all
  select q.id,q.created_at,'job',c.operation,q.state,q.state,null,c.progress_count,c.total_count,c.safe_error_code,
   case when q.state in ('pending','retry_wait') then q.next_attempt_at end,c.result_reference,c
  from private.p06_jobs c join core.outbox_jobs q on q.org_id=c.org_id and q.id=c.job_id
  where c.org_id=p_org and c.account_id=p_account and c.center_id=p_center
   and private.import_discovery_job_allowed(jsonb_build_object('job_id',c.job_id),p_org,p_center,p_actor,p_account)
 ), visible as materialized (
  select * from entries where (not r?'interval' or created_at>=(r#>>'{interval,starts_at}')::timestamptz and created_at<(r#>>'{interval,ends_at}')::timestamptz)
   and (r->>'query' is null or operation ilike '%'||(r->>'query')||'%' or id::text=r->>'query')
 ), listed as not materialized (
  select v.created_at,v.id,v.kind,item,case when v.kind='job' then private.tracking_job_result(v.job,v.state,p_actor) else '{}'::jsonb end extra
  from visible v cross join lateral (select v.kind,v.id,v.created_at,v.operation,v.state,v.expires_at,v.progress_count,v.total_count,v.safe_error_code,v.next_attempt_at,v.result_reference) item
  where (coalesce(r->>'kind','all')='all' or v.kind=r->>'kind') and (r->>'state' is null or v.state=r->>'state')
 ), selected as (
  select * from listed x order by x.created_at,x.id,x.kind limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from listed)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item)||x.extra order by x.created_at,x.id,x.kind),'[]') from selected x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)||pg_catalog.jsonb_send(x.extra)),''::bytea order by x.created_at,x.id,x.kind),''::bytea)),'hex') from listed x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item)||x.extra order by x.created_at,x.id,x.kind),'[]')::text) from listed x) end,stamp),
 (select jsonb_build_object('total',count(*),'previews',count(*) filter(where kind='preview'),'operations',count(*) filter(where kind='operation'),'jobs',count(*) filter(where kind='job'),
  'attention',count(*) filter(where kind='preview' and state='current'),'running',count(*) filter(where kind='job' and state in ('pending','running')),
  'retry',count(*) filter(where kind='job' and state='retry_wait'),'completed',count(*) filter(where kind in ('operation','job') and native_state='succeeded' or kind='preview' and native_state='applied')) from visible)
 into data,summary from size;
 return data||jsonb_build_object('summary',summary);
end
$function$;

CREATE OR REPLACE FUNCTION private.audit_discovery(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb; bounds private.offset_page_cursor; stamp timestamptz:=statement_timestamp();
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;
 perform private.assert_center(p_org,p_center);

 if r->'export_csv'='true'::jsonb and not private.is_org_reader(p_org,p_actor)
  and not private.is_manager(p_org,p_actor,p_center) and not private.p06_granted(p_org,p_actor,p_center,'report.export')
 then perform private.fail('FORBIDDEN');end if;

 if not private.is_org_reader(p_org,p_actor) and not private.is_manager(p_org,p_actor,p_center) and not private.p06_granted(p_org,p_actor,p_center,'report.read') then perform private.fail('FORBIDDEN');end if;
 if r?'interval' and (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
 if r->'export_csv' is distinct from 'true'::jsonb then
  bounds:=private.offset_page_bounds(r->'page',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,'request',r-'page'-'request_id')::text,'sha256'),'hex'));
 end if;
 with candidates as materialized (
  select a.* from core.audit_events a where a.org_id=p_org and exists(select 1 from private.runtime_operations o where o.name=a.action)
  and (not r?'interval' or a.created_at>=(r#>>'{interval,starts_at}')::timestamptz and a.created_at<(r#>>'{interval,ends_at}')::timestamptz)
  and (r->>'module' is null or private.tracking_operation_module(a.action)=r->>'module')
 ), allowed as materialized (
  select s.* from (select distinct subject_table,subject_id from candidates) s where
   private.audit_discovery_allowed(jsonb_build_object('subject',jsonb_build_object('type',s.subject_table,'id',s.subject_id)),p_org,p_center,p_actor)
 ), actor_names as materialized (
  select ids.actor_person_id,p.display_name from (select distinct actor_person_id from candidates) ids
  join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,ids.actor_person_id)
 ), listed as materialized (
  select a.created_at,a.id,item
 from candidates a join allowed z using(subject_table,subject_id) left join actor_names p using(actor_person_id)
 left join core.operation_receipts receipt on receipt.org_id=a.org_id and receipt.id=a.operation_id
 left join lateral(select case a.subject_table
  when 'people' then (select display_name from core.people where org_id=p_org and id=private.p07_person_root(p_org,a.subject_id))
  when 'centers' then (select name from core.centers where org_id=p_org and id=a.subject_id)
  when 'rooms' then (select name from core.rooms where org_id=p_org and id=a.subject_id)
  when 'classes' then (select name from core.classes where org_id=p_org and id=a.subject_id)
  when 'events' then (select name from core.events where org_id=p_org and id=a.subject_id)
  when 'product_versions' then (select published_name from core.product_versions where org_id=p_org and id=a.subject_id)
  end title) label on true
 left join lateral(select jsonb_agg(jsonb_build_object('field',k,'old_value',null,'new_value',v) order by k) v from jsonb_each(coalesce(a.diff,'{}')) d(k,v)
  where k in ('state','version','progress_count','total_count') and jsonb_typeof(v) in ('string','number','boolean','null')) changes on true
 cross join lateral (
  select a.id,a.action,jsonb_build_object('type',a.subject_table,'id',a.subject_id) subject,coalesce(p.display_name,'System') actor_display,
   a.created_at,null::text reason,case when changes.v is not null then jsonb_build_object('changes',changes.v) end diff,
   private.tracking_operation_module(a.action) module,'recorded'::text result,a.operation_id,coalesce(label.title,a.subject_table) subject_title,receipt.state operation_state
 ) item
 where (r->>'query' is null or a.action ilike '%'||(r->>'query')||'%' or p.display_name ilike '%'||(r->>'query')||'%' or label.title ilike '%'||(r->>'query')||'%' or a.subject_table ilike '%'||(r->>'query')||'%' or a.subject_id::text=r->>'query')
 ), selected as (
  select * from listed x order by x.created_at,x.id limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from listed)
 select case when r->'export_csv'='true'::jsonb then
  (select private.audit_center_csv(coalesce(jsonb_agg(to_jsonb(x.item) order by x.created_at,x.id),'[]'),p_org,p_center) from listed x)
 else private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item) order by x.created_at,x.id),'[]') from selected x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)),''::bytea order by x.created_at,x.id),''::bytea)),'hex') from listed x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item) order by x.created_at,x.id),'[]')::text) from listed x) end,stamp) end into data from size;
 return data;
end
$function$;

-- Keep requirement truth in its native fields until a visible document row is rendered.
create type private.document_directory_fact as (
 key text,kind text,person_id uuid,display_name text,context jsonb,document_id uuid,required_version_id uuid,accepted boolean,
 status text,evidence_id uuid,evidence_version_id uuid,evidence_at timestamptz,evidence_matches_version boolean
);
revoke all on type private.document_directory_fact from public,anon,authenticated;
grant usage on type private.document_directory_fact to service_role;

create function private.document_requirement_rows(p_org uuid,p_center uuid,p_actor uuid,p_account uuid)
returns setof private.document_directory_fact language sql stable security invoker set search_path='' as $function$
 select encode(extensions.digest(c.person_id::text||c.row_key||q.n::text,'sha256'),'hex'),'requirement'::text,
  c.person_id,p.display_name,c.context,(q.x->>'id')::uuid,(q.x->>'version_id')::uuid,(q.x->>'accepted')::bool,
  case when (q.x->>'accepted')::bool then 'valid' when a.id is not null then 'outdated' else 'missing' end,
  a.id,a.document_version_id,a.accepted_at,a.document_version_id=(q.x->>'version_id')::uuid
 from private.document_active_contexts(p_org,p_center,null) c join core.people p on p.org_id=p_org and p.id=c.person_id and p.state='active'
 cross join lateral jsonb_array_elements(private.document_management_requirements(p_org,p_center,p_actor,p_account,c.person_id,c.context)) with ordinality q(x,n)
 left join lateral (
  select a.* from core.document_acceptances a join core.document_versions v on v.org_id=a.org_id and v.id=a.document_version_id
  left join private.digital_document_acceptances d on d.org_id=a.org_id and d.acceptance_id=a.id
  where a.org_id=p_org and private.p07_same_person(p_org,a.person_id,c.person_id) and v.document_id=(q.x->>'id')::uuid and a.context->>'gate'=c.context->>'gate'
   and (not (c.context?'purchase_preview_id' and exists(select 1 from core.document_versions rv join private.digital_document_contents dc on dc.org_id=rv.org_id and dc.file_id=rv.file_id where rv.org_id=p_org and rv.id=(q.x->>'version_id')::uuid)) or a.context=c.context and a.document_version_id=(q.x->>'version_id')::uuid)
   and (not (q.x->>'accepted')::bool or d.rendered_document_id is null or private.rendered_document_valid(d.rendered_document_id))
  order by (a.document_version_id=(q.x->>'version_id')::uuid) desc,a.accepted_at desc,a.id desc limit 1
 ) a on true
 order by c.created_at,c.row_key,c.person_id,q.n
$function$;
revoke all on function private.document_requirement_rows(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.document_requirement_rows(uuid,uuid,uuid,uuid) to service_role;

create or replace function private.document_current_facts(p_org uuid,p_center uuid,p_actor uuid,p_account uuid)
returns jsonb language sql stable security invoker set search_path='' as $function$
 select coalesce(jsonb_agg(to_jsonb(f) order by n),'[]'::jsonb) from
 rows from (private.document_requirement_rows($1,$2,$3,$4)) with ordinality x(key,kind,person_id,display_name,context,document_id,required_version_id,accepted,status,evidence_id,evidence_version_id,evidence_at,evidence_matches_version,n)
 cross join lateral (select x.key,x.kind,x.person_id,x.display_name,x.context,x.document_id,x.required_version_id,x.accepted,x.status,x.evidence_id,x.evidence_version_id,x.evidence_at,x.evidence_matches_version) f
$function$;

CREATE OR REPLACE FUNCTION private.document_management_directory(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare facts private.document_directory_fact[]; d core.documents; data jsonb; summary jsonb;
 view_name text:=r->>'view'; org_scope boolean:=coalesce(r->>'scope','center')='organization';can_history boolean:=true;
 org_reader boolean; bounds private.offset_page_cursor; stamp timestamptz:=statement_timestamp();
begin
 perform private.document_directory_access(r,p_org,p_center,p_actor);
 if view_name not in ('documents','versions','acceptances') then perform private.fail('VALIDATION_FAILED');end if;
 if view_name<>'documents' and r->>'document_id' is null then perform private.fail('VALIDATION_FAILED');end if;
 org_reader:=private.is_org_reader(p_org,p_actor);
 select coalesce(array_agg(f),'{}') into facts from private.document_requirement_rows(p_org,p_center,p_actor,p_account) f;
 if r->>'document_id' is not null then
  select x.* into d from core.documents x where x.org_id=p_org and x.id=(r->>'document_id')::uuid
   and ((org_scope and x.scope_center_id is null) or (not org_scope and (x.scope_center_id=p_center or x.scope_center_id is null and exists(select 1 from unnest(facts) f where f.document_id=x.id))))
   and exists(select 1 from core.document_versions z where z.org_id=p_org and z.document_id=x.id and
    (x.scope_center_id is not null or org_reader or exists(select 1 from unnest(facts) f where f.required_version_id=z.id)));
  if d.id is null then perform private.fail('NOT_FOUND');end if;
  can_history:=d.scope_center_id is not null or org_reader;
  if view_name='versions' and not can_history then perform private.fail('FORBIDDEN');end if;
 end if;
 bounds:=private.offset_page_bounds(r->'page',encode(extensions.digest(jsonb_build_object('actor',p_actor,'account',p_account,'request',r-'page'-'request_id')::text,'sha256'),'hex'));
 with docs as materialized (
  select 'document/'||x.id key,'document'::text kind,x.id document_id,null::uuid file_id,x.name,x.created_at,null::timestamptz expires_at,
   case when x.state<>'active' then 'inactive' else 'published' end state,case when x.scope_center_id is null then 'organization' else 'center' end scope,
   x.scope_center_id is null and not org_reader read_only,v.version_row latest
  from core.documents x join lateral (
   select z version_row from core.document_versions z where z.org_id=p_org and z.document_id=x.id and
    (x.scope_center_id is not null or org_reader or exists(select 1 from unnest(facts) f where f.required_version_id=z.id))
   order by z.effective_at desc,z.created_at desc,z.id desc limit 1
  ) v on true
  where x.org_id=p_org and (d.id is null or x.id=d.id) and
   (org_scope and x.scope_center_id is null or not org_scope and (x.scope_center_id=p_center or x.scope_center_id is null and exists(select 1 from unnest(facts) f where f.document_id=x.id)))
   and (view_name<>'documents' or r->>'query' is null or x.name ilike '%'||(r->>'query')||'%')
  union all
  select 'file/'||f.id,'unpublished_file',null,f.id,p.name,f.created_at,f.expires_at,
   case when f.state='pending_upload' and f.expires_at<=stamp then 'expired_upload' when f.state='ready' then 'ready_unpublished' else f.state end,
   case when org_scope then 'organization' else 'center' end,p.account_id<>p_account,null::core.document_versions
  from core.files f join private.p05_files p on p.file_id=f.id
  where d.id is null and f.org_id=p_org and f.purpose='document' and f.center_id is not distinct from case when org_scope then null else p_center end
   and not exists(select 1 from core.document_versions v where v.org_id=p_org and v.file_id=f.id)
   and (view_name<>'documents' or r->>'query' is null or p.name ilike '%'||(r->>'query')||'%')
 ), scoped_facts as materialized (
  select f.* from unnest(facts) f join docs z on z.document_id=f.document_id
  where (r->>'version_id' is null or f.required_version_id=(r->>'version_id')::uuid)
   and (view_name<>'acceptances' or r->>'query' is null or f.display_name ilike '%'||(r->>'query')||'%')
 ), membership as materialized (
  select document_id,person_id,bool_and(accepted) accepted from scoped_facts group by document_id,person_id
 ), counts as (
  select document_id,count(*) members,count(*) filter(where not accepted) pending from membership group by document_id
 ), history as materialized (
  select a.id,v.document_id,a.document_version_id version_id,v.version_label,p.id person_id,p.display_name,
   a.accepted_at,a.context,e.rendered_document_id,e.acceptance_id evidence_id
  from core.document_acceptances a join core.document_versions v on v.org_id=a.org_id and v.id=a.document_version_id
  join docs z on z.document_id=v.document_id and not z.read_only
  join core.people p on p.org_id=a.org_id and p.id=private.p07_person_root(p_org,a.person_id)
  left join private.digital_document_acceptances e on e.org_id=a.org_id and e.acceptance_id=a.id
  where a.org_id=p_org and private.document_acceptance_center(a)=p_center and (r->>'version_id' is null or a.document_version_id=(r->>'version_id')::uuid)
   and (view_name<>'acceptances' or r->>'query' is null or p.display_name ilike '%'||(r->>'query')||'%')
 ), history_counts as (select document_id,count(*) n from history group by document_id), versions as materialized (
  select v.* from core.document_versions v where view_name='versions' and v.org_id=p_org and v.document_id=d.id
   and (r->>'version_id' is null or v.id=(r->>'version_id')::uuid)
 ), requirements as (
  select q.document_version_id,jsonb_agg(jsonb_build_object('gate',q.operation,'scope',q.scope,'renewed_acceptance',q.renewed_acceptance) order by q.id) value
  from versions v join core.document_requirements q on q.org_id=p_org and q.document_version_id=v.id group by q.document_version_id
 ), listed as materialized (
  select null::timestamptz at_time,to_jsonb(z.created_at)#>>'{}' sort_key,z.key tie_key,item
  from docs z left join counts c using(document_id) left join history_counts h using(document_id)
  cross join lateral (select z.key,z.kind,z.document_id,z.file_id,z.name,z.created_at,z.expires_at,z.state,z.scope,z.read_only,
   case when (z.latest).id is not null then private.document_version_metadata(z.latest)||case when z.read_only then '{"requirements":null}'::jsonb else '{}'::jsonb end end latest_version,
   case when z.file_id is not null then 0 when not z.read_only then (select count(*) from core.document_versions v where v.org_id=p_org and v.document_id=z.document_id) end version_count,
   coalesce(c.members,0) required_members,coalesce(c.pending,0) pending_members,case when not z.read_only then coalesce(h.n,0) end acceptance_records) item
  where view_name='documents' and (coalesce(r->>'acceptance_filter','all')='all' or c.pending>0)
  union all
  select v.created_at,v.id::text,'',item from versions v left join requirements q on q.document_version_id=v.id
  cross join lateral (select v.id version_id,v.version,v.version_label,v.created_at published_at,v.effective_at,coalesce(q.value,'[]') requirements) item
  union all
  select null,f.key,'',f from scoped_facts f where view_name='acceptances' and (coalesce(r->>'acceptance_filter','all')='all' or not f.accepted)
  union all
  select null,'acceptance/'||h.id,'',item from history h
  cross join lateral (select 'acceptance/'||h.id key,'history'::text kind,h.id acceptance_id,h.document_id,h.version_id,h.version_label,h.person_id,h.display_name,h.accepted_at,h.context,
   case when h.rendered_document_id is not null and not private.rendered_document_valid(h.rendered_document_id) then 'invalidated' else 'recorded' end evidence_state,
   case when h.rendered_document_id is not null then 'server_document' when h.evidence_id is not null then 'legacy_client' else 'file' end evidence_kind) item
  where view_name='acceptances' and coalesce(r->>'acceptance_filter','all')='all'
 ), selected as (
  select * from listed x order by x.at_time,x.sort_key,x.tie_key limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from listed)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item) order by x.at_time,x.sort_key,x.tie_key),'[]') from selected x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)),''::bytea order by x.at_time,x.sort_key,x.tie_key),''::bytea)),'hex') from listed x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item) order by x.at_time,x.sort_key,x.tie_key),'[]')::text) from listed x) end,stamp),jsonb_build_object(
  'published_documents',(select count(*) from docs where kind='document' and state='published'),
  'unpublished_files',(select count(*) from docs where kind='unpublished_file' and state in ('pending_upload','ready_unpublished')),
  'pending_members',(select count(*) from (select person_id from membership group by person_id having not bool_and(accepted)) pending),
  'total_members',(select count(distinct person_id) from membership),
  'last_publication',(select max((latest).created_at) from docs),'acceptance_records',(select count(*) from history))
 into data,summary from size;
 return data||jsonb_build_object('view',view_name,'summary',summary,'history_available',can_history);
end
$function$;

commit;
