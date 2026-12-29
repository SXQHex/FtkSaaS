CREATE OR REPLACE FUNCTION private.finance_directory(r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
 with period_flows as materialized (
  select s.id,s.person_id,s.created_at,s.created_at occurred_at,s.version,'sale'::text kind,s.net_minor amount,
   s.currency,s.id sale_id,null::text method,null::timestamptz due_at,'sales'::text entity_type
  from core.sales s where s.org_id=org and s.center_id=center and s.created_at>=lo and s.created_at<hi
  union all
  select c.id,c.person_id,c.created_at,c.occurred_at,c.version,c.kind,c.amount_minor,c.currency,null,
   (case when c.payment_reclassified then c.payment else coalesce(c.payment,p.payment) end)->>'method',null,'cash_movements'
  from core.cash_movements c left join core.cash_movements p on p.org_id=c.org_id and p.id=c.previous_id
  where c.org_id=org and c.center_id=center and c.occurred_at>=lo and c.occurred_at<hi
 ), debt_rows as materialized (
  select d.id,d.person_id,d.created_at,d.version,d.remaining_minor,d.currency,d.sale_id,d.due_at
  from private.debt_balance_facts d where d.org_id=org and d.center_id=center
 ), credit_rows as materialized (
  select m.person_id,m.currency,max(m.created_at) created_at,sum(m.amount) amount
  from private.student_credit_components m where m.org_id=org and m.center_id=center group by m.person_id,m.currency
 ), identities as materialized (
  select k.person_id,case when p.merged_into_id is null then p.id else private.p07_person_root(org,p.id) end canonical
  from (select person_id from period_flows union select person_id from debt_rows union select person_id from credit_rows) k
  join core.people p on p.org_id=org and p.id=k.person_id
 ), candidates as (
  select actor id
  union all
  select case when p.merged_into_id is null then p.id else private.p07_person_root(org,p.id) end
  from (select distinct c.person_id from private.person_center_relationships c where c.org_id=org and c.center_id=center) c
  join core.people p on p.org_id=org and p.id=c.person_id
 ), visible as materialized (
  select v.id from (select distinct canonical id from identities) v where v.id in (select id from candidates)
   and (not is_starter or private.member_summary_enabled(org,array['finance_get_v1'],jsonb_build_object('org_id',org,'center_id',center,'person_id',v.id)))
 ), authorized as materialized (
  select i.person_id,i.canonical from identities i join visible v on v.id=i.canonical
 ), scoped as materialized (
  select x.*,a.canonical from period_flows x join authorized a using(person_id)
  union all
  select d.id,d.person_id,d.created_at,d.created_at,d.version,'debt',d.remaining_minor,d.currency,d.sale_id,null,d.due_at,'debts',a.canonical
  from debt_rows d join authorized a using(person_id)
  union all
  select p.id,p.id,max(m.created_at),max(m.created_at),p.version,'credit',sum(m.amount),m.currency,null,null,null,'people',p.id
  from credit_rows m join authorized a using(person_id) join core.people p on p.org_id=org and p.id=a.canonical
  group by p.id,p.version,m.currency
 ), totals as (
  -- Period flows and current balances cover the authorized center irrespective of the list filters.
  select currency,
   coalesce(sum(amount) filter(where kind='sale'),0)::text sales_minor,
   coalesce(sum(private.signed_cash_movement(kind,amount))
    filter(where kind in ('collection','correction_in','correction_out')),0)::text collections_minor,
   coalesce(sum(amount) filter(where kind='refund'),0)::text refunds_minor,
   coalesce(sum(amount) filter(where kind='debt'),0)::text debt_minor,coalesce(sum(amount) filter(where kind='credit'),0)::text credit_minor,
   count(distinct canonical) filter(where kind='debt' and amount>0) debt_people,
   count(distinct canonical) filter(where kind='credit' and amount>0) credit_people
  from scoped group by currency
 ), matching as materialized (
  select row(x.id,x.entity_type,x.canonical,x.created_at,x.occurred_at,x.version,x.kind,x.amount,x.currency,
   x.sale_id,x.method,x.due_at,p.published_name)::private.finance_directory_item item
  from scoped x left join core.sales s on s.org_id=org and s.id=x.sale_id
  left join core.product_versions p on p.org_id=s.org_id and p.id=s.product_version_id
  where ((view_name='movements' and x.kind not in ('debt','credit'))
   or (view_name='debts' and x.kind='debt' and x.amount>0) or (view_name='credits' and x.kind='credit' and x.amount>0))
   and (r->>'kind' is null or x.kind=r->>'kind' or (r->>'kind'='refund_and_correction' and x.kind in ('refund','correction_in','correction_out'))) and (r->>'method' is null or x.method=r->>'method')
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
   ||case when (x.item).kind='collection' then jsonb_build_object('cancelled',exists(
     select 1 from private.collection_cancellations z where (z.org_id,z.center_id,z.collection_id)=(org,center,(x.item).id)))
    when c.previous_id is not null then jsonb_build_object('collection_id',c.previous_id) else '{}'::jsonb end
   order by (x.item).created_at,(x.item).id,(x.item).currency,(x.item).kind),'[]')
   from selected x join core.people p on p.org_id=org and p.id=(x.item).person_id
   left join core.cash_movements c on (x.item).kind in ('correction_in','correction_out')
    and (c.org_id,c.center_id,c.id)=(org,center,(x.item).id)),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(item)||coalesce(signature,''::bytea)),
    ''::bytea order by (item).created_at,(item).id,(item).currency,(item).kind),''::bytea)),'hex') from listed) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select case when bounds.fingerprint=md5(jsonb_agg(item order by pos)::text) then bounds.fingerprint
     else md5(coalesce(jsonb_agg(item||extra order by pos),'[]')::text) end
    from (select private.finance_directory_view(x.item,case when x.allowed then p.display_name end) item,
     row_number() over(order by (x.item).created_at,(x.item).id,(x.item).currency,(x.item).kind) pos,
     case when (x.item).kind='collection' then jsonb_build_object('cancelled',exists(
      select from private.collection_cancellations z where (z.org_id,z.center_id,z.collection_id)=(org,center,(x.item).id)))
      when c.previous_id is not null then jsonb_build_object('collection_id',c.previous_id) else '{}'::jsonb end extra
     from listed x join core.people p on p.org_id=org and p.id=(x.item).person_id
     left join core.cash_movements c on (x.item).kind in ('correction_in','correction_out')
      and (c.org_id,c.center_id,c.id)=(org,center,(x.item).id)) legacy_rows) end,at)
  ||jsonb_build_object('view',view_name,'totals',(select coalesce(jsonb_agg(to_jsonb(t) order by t.currency),'[]') from totals t))
 into result from size;
 return result;
end$function$;
