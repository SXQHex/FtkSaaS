begin;

-- The list reader calls this only after the native member summary authorizes rights.
create function private.member_list_rights_display(
 p_org uuid,p_center uuid,p_person uuid,p_as_of timestamptz,p_timed boolean
) returns jsonb
language sql stable security invoker set search_path='' as $$
 with scoped as materialized (
  select s.id,s.valid_from,s.valid_until,s.end_date,s.state,p.kind,
   private.sale_active_at(s,p_as_of) as current_right
  from core.sales s
  join core.product_versions p on (p.org_id,p.id)=(s.org_id,s.product_version_id)
  where s.org_id=p_org and s.center_id=p_center
   and s.person_id=any((select private.p07_person_members(p_org,p_person))::uuid[])
   and s.valid_from<=p_as_of and (p.kind='credits' or (p_timed and p.kind='timed'))
   and exists(select from core.entitlement_accounts a where a.org_id=p_org and a.sale_id=s.id)
 ), current_rights as (
  select count(*) as sale_count,count(*) filter(where kind='timed') as timed_count,
   min(end_date) filter(where kind='timed') as timed_end
  from scoped where current_right
 ), last_started as (
  select s.* from scoped s cross join current_rights c where c.sale_count=0
  order by s.valid_from desc,s.id desc limit 1
 ), expired as (
  select s.* from last_started s where s.state in ('active','expired') and s.valid_until<=p_as_of
   and not exists(
    select from core.freezes f where f.org_id=p_org and f.sale_id=s.id and f.state<>'cancelled'
     and f.starts_at<=p_as_of and coalesce(f.actual_end,f.planned_end)>p_as_of
   )
 ), credit_sales as (
  select id from scoped where current_right and kind='credits'
  union all
  select id from expired where kind='credits'
 ), totals as (
  -- Match the native credit-adjustment total. Reservations and consumption change the remainder.
  select sum(case when m.kind='adjust_subtract' then -m.quantity else m.quantity end) as total
  from credit_sales s join core.entitlement_movements m on m.org_id=p_org and m.sale_id=s.id
  where m.kind in ('grant','adjust_add','adjust_subtract')
 )
 select jsonb_strip_nulls(jsonb_build_object(
  'total_credits',case when t.total>0 then t.total::text end,
  'timed_package',case
   when c.timed_count>0 and c.timed_end is not null
    then jsonb_build_object('status','active','ends_on',c.timed_end)
   when e.kind='timed' and e.end_date is not null
    then jsonb_build_object('status','expired','ends_on',e.end_date)
   end))
 from current_rights c cross join totals t left join expired e on true
$$;

revoke all on function private.member_list_rights_display(uuid,uuid,uuid,timestamptz,boolean)
 from public,anon,authenticated;
grant execute on function private.member_list_rights_display(uuid,uuid,uuid,timestamptz,boolean)
 to service_role;

do $migration$
declare
 body text:=pg_get_functiondef('private.people_list_read(jsonb,uuid,uuid,uuid,boolean,boolean)'::regprocedure);
 declaration constant text:=$old$ include_member_summary boolean:=coalesce((r->>'include_member_summary')::boolean,false);$old$;
 guard constant text:=$old$ if include_member_summary and center is null then perform private.fail('VALIDATION_FAILED');end if;$old$;
 projection constant text:=$old$  select coalesce(jsonb_agg(x||jsonb_build_object('member_summary',
   private.member_page_summary(org,center,person,(x->>'id')::uuid)) order by n),'[]'::jsonb)
  into items from jsonb_array_elements(items) with ordinality t(x,n);$old$;
begin
 if cardinality(string_to_array(body,declaration))<>2
  or cardinality(string_to_array(body,guard))<>2
  or cardinality(string_to_array(body,projection))<>2 then
  raise exception 'Unexpected people list rights definition';
 end if;
 body:=replace(body,declaration,declaration||$new$
 include_rights_display boolean:=coalesce((r->>'include_member_rights_display')::boolean,false);$new$);
 body:=replace(body,guard,guard||$new$
 if include_rights_display and not include_member_summary then perform private.fail('VALIDATION_FAILED');end if;$new$);
 execute replace(body,projection,$new$  select coalesce(jsonb_agg(x||jsonb_build_object('member_summary',
   case when include_rights_display and s.summary#>>'{rights,status}'='available' then
    jsonb_set(s.summary,'{rights}',s.summary->'rights'||private.member_list_rights_display(
     org,center,(x->>'id')::uuid,(s.summary->>'as_of')::timestamptz,s.summary->'rights'?'available_timed_packages'))
   else s.summary end) order by n),'[]'::jsonb)
  into items from jsonb_array_elements(items) with ordinality t(x,n)
  cross join lateral (
   select private.member_page_summary(org,center,person,(x->>'id')::uuid) as summary offset 0
  ) s;$new$);
end$migration$;

commit;
