begin;

create function private.directory_person_name_allowed(org uuid,center uuid,actor uuid,pid uuid)
returns boolean language plpgsql stable security invoker set search_path='' as $$
begin
 if not (private.p07_same_person(org,actor,pid) or private.is_org_reader(org,actor)
  or private.person_operational_access(org,actor,center,pid) or private.person_assigned_access(org,actor,center,pid))
  or not private.member_summary_enabled(org,array['person_get_v1'],jsonb_build_object('org_id',org,'center_id',center,'person_id',pid))
 then return false; end if;
 return true;
end$$;

create or replace function private.directory_person_name(org uuid,center uuid,actor uuid,pid uuid)
returns text language plpgsql stable security invoker set search_path='' as $$
begin
 if not private.directory_person_name_allowed(org,center,actor,pid) then return null; end if;
 return (select p.display_name from core.people p where p.org_id=org and p.id=private.p07_person_root(org,pid));
end$$;

create type private.finance_directory_item as (
 id uuid,entity_type text,person_id uuid,created_at timestamptz,occurred_at timestamptz,version bigint,
 kind text,amount_minor numeric,currency text,source_sale_id uuid,method text,due_at timestamptz,product_name text
);
create function private.finance_directory_view(item private.finance_directory_item,display_name text)
returns jsonb language sql stable security invoker set search_path='' as $$
 select (to_jsonb(item)-'entity_type')||jsonb_build_object('entity',jsonb_build_object('type',item.entity_type,'id',item.id),
  'display_name',display_name,'amount_minor',item.amount_minor::text)
$$;

create or replace function private.finance_directory(r jsonb,org uuid,center uuid,actor uuid,account uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
#variable_conflict use_column
declare
 view_name text:=r->>'view'; search_text text:=r->>'query';
 lo timestamptz:=(r#>>'{interval,starts_at}')::timestamptz; hi timestamptz:=(r#>>'{interval,ends_at}')::timestamptz;
 at timestamptz:=clock_timestamp(); is_starter boolean:=private.current_plan_name(org)='starter';
 org_reader boolean:=private.is_org_reader(org,actor); bounds private.offset_page_cursor; result jsonb;
begin
 if center is null or not (org_reader or private.is_manager(org,actor,center)) then perform private.fail('FORBIDDEN'); end if;
 if view_name is null or view_name not in ('movements','debts','credits') or lo is null or hi is null
  or not isfinite(lo) or not isfinite(hi) or lo>=hi or hi-lo>interval '366 days' then perform private.fail('VALIDATION_FAILED'); end if;
 bounds:=private.offset_page_bounds(r->'page',md5(jsonb_build_object('actor',actor,'account',account,'request',r-'request_id'-'page')::text));
 with candidates as materialized (
  select distinct private.p07_person_root(org,c.person_id) id from private.person_center_relationships c where c.org_id=org and c.center_id=center
  union select actor
 ), visible as materialized (
  select c.id from candidates c where not is_starter or private.member_summary_enabled(org,array['finance_get_v1'],
   jsonb_build_object('org_id',org,'center_id',center,'person_id',c.id))
 ), raw as materialized (
  select s.id,s.person_id,s.created_at,s.created_at occurred_at,s.version,'sale'::text kind,s.net_minor amount,
   s.currency,s.id sale_id,null::text method,null::timestamptz due_at,'sales'::text entity_type
  from core.sales s where s.org_id=org and s.center_id=center and s.created_at>=lo and s.created_at<hi
  union all
  select c.id,c.person_id,c.created_at,c.occurred_at,c.version,c.kind,c.amount_minor,c.currency,null,
   coalesce(c.payment,p.payment)->>'method',null,'cash_movements'
  from core.cash_movements c left join core.cash_movements p on p.org_id=c.org_id and p.id=c.previous_id
  where c.org_id=org and c.center_id=center and c.occurred_at>=lo and c.occurred_at<hi
  union all
  select d.id,d.person_id,d.created_at,d.created_at,d.version,'debt',private.debt_remaining(org,d.id),d.currency,d.sale_id,null,d.due_at,'debts'
  from core.debts d where d.org_id=org and d.center_id=center
  union all
  select p.id,p.id,max(m.created_at),max(m.created_at),p.version,'credit',sum(private.student_credit_effect(org,m.id)),
   m.currency,null,null,null,'people'
  from core.student_credit_movements m join core.people p on p.org_id=m.org_id and p.id=private.p07_person_root(org,m.person_id)
  where m.org_id=org and m.center_id=center group by p.id,p.version,m.currency
 ), identities as materialized (
  select p.person_id,private.p07_person_root(org,p.person_id) canonical from (select distinct person_id from raw) p
 ), scoped as materialized (
  select x.*,i.canonical from raw x join identities i using(person_id) join visible v on v.id=i.canonical
 ), totals as (
  -- Period flows and current balances cover the authorized center irrespective of the list filters.
  select currency,
   coalesce(sum(amount) filter(where kind='sale' and occurred_at>=lo and occurred_at<hi),0)::text sales_minor,
   coalesce(sum(case when kind='correction_out' then -amount else amount end)
    filter(where kind in ('collection','correction_in','correction_out') and occurred_at>=lo and occurred_at<hi),0)::text collections_minor,
   coalesce(sum(amount) filter(where kind='refund' and occurred_at>=lo and occurred_at<hi),0)::text refunds_minor,
   coalesce(sum(amount) filter(where kind='debt'),0)::text debt_minor,coalesce(sum(amount) filter(where kind='credit'),0)::text credit_minor,
   count(distinct canonical) filter(where kind='debt' and amount>0) debt_people,
   count(distinct canonical) filter(where kind='credit' and amount>0) credit_people
  from scoped group by currency
 ), matching as materialized (
  select row(x.id,x.entity_type,x.canonical,x.created_at,x.occurred_at,x.version,x.kind,x.amount,x.currency,
   x.sale_id,x.method,x.due_at,p.published_name)::private.finance_directory_item item
  from scoped x left join core.sales s on s.org_id=org and s.id=x.sale_id
  left join core.product_versions p on p.org_id=s.org_id and p.id=s.product_version_id
  where ((view_name='movements' and x.kind not in ('debt','credit') and x.occurred_at>=lo and x.occurred_at<hi)
   or (view_name='debts' and x.kind='debt' and x.amount>0) or (view_name='credits' and x.kind='credit' and x.amount>0))
   and (r->>'kind' is null or x.kind=r->>'kind') and (r->>'method' is null or x.method=r->>'method')
 ), name_access as materialized (
  -- Non-Starter organization readers have the same name grant for every candidate.
  -- A center manager or Starter reader keeps the per-person mask.
  select m.id,case when org_reader and not is_starter then
    (select private.member_summary_enabled(org,array['person_get_v1'],jsonb_build_object('org_id',org,'center_id',center)))
   else private.directory_person_name_allowed(org,center,actor,m.id) end allowed
  from (select distinct (item).person_id id from matching) m
 ), name_keys as materialized (
  select a.id,a.allowed,case when a.allowed then sha256(pg_catalog.textsend(p.display_name)) end signature
  from name_access a join core.people p on p.org_id=org and p.id=a.id
  where search_text is null or strpos(lower(coalesce(case when a.allowed then p.display_name end,'')),lower(search_text))>0
 ), listed as materialized (
  select m.item,k.allowed,k.signature from matching m join name_keys k on k.id=(m.item).person_id
 ), selected as (
  select * from listed order by (item).created_at,(item).id,(item).currency,(item).kind
  limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from listed)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(private.finance_directory_view(x.item,case when x.allowed then p.display_name end)
   order by (x.item).created_at,(x.item).id,(x.item).currency,(x.item).kind),'[]')
   from selected x join core.people p on p.org_id=org and p.id=(x.item).person_id),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(item)||coalesce(signature,''::bytea)),
    ''::bytea order by (item).created_at,(item).id,(item).currency,(item).kind),''::bytea)),'hex') from listed) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(private.finance_directory_view(x.item,case when x.allowed then p.display_name end)
    order by (x.item).created_at,(x.item).id,(x.item).currency,(x.item).kind),'[]')::text)
    from listed x join core.people p on p.org_id=org and p.id=(x.item).person_id) end,at)
  ||jsonb_build_object('view',view_name,'totals',(select coalesce(jsonb_agg(to_jsonb(t) order by t.currency),'[]') from totals t))
 into result from size;
 return result;
end$$;

revoke all on function private.finance_directory_view(private.finance_directory_item,text),
 private.directory_person_name_allowed(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.finance_directory_view(private.finance_directory_item,text),
 private.directory_person_name_allowed(uuid,uuid,uuid,uuid) to service_role;

commit;
