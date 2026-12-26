begin;
-- Keep all edits to already deployed functions conditional on the reviewed source.
create function pg_temp.edit_weekly_agreement_signal(fn regprocedure, prior text, replacement text)
returns void language plpgsql set search_path='' as $$
declare src text:=pg_get_functiondef(fn);
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %: %',fn,left(prior,70);end if;
 execute replace(src,prior,replacement);
end$$;

-- Both paths use the same rates, package overrides, rounding, fees and minimum.
-- Only the confirmed-reservation estimate can skip the attendance lookup.
do $install$
declare src text:=pg_get_functiondef('private.lesson_finance_calculation(uuid,jsonb,jsonb)'::regprocedure);
begin
 if strpos(src,'select * into entry from core.attendance_entries')=0 or strpos(src,'or not charge then continue;end if;')=0 then
  raise exception 'Unexpected attendance calculation';end if;
 src:=replace(src,'lesson_finance_calculation(org uuid, snapshot jsonb, corrections jsonb DEFAULT ''[]''::jsonb)','lesson_calculation_impl(org uuid, snapshot jsonb, corrections jsonb, estimate boolean)');
 if strpos(src,'lesson_calculation_impl')=0 then raise exception 'Unexpected calculator signature';end if;
 src:=replace(src,'select * into entry from core.attendance_entries','if estimate then
   if (p->>''trial'')::bool then continue;end if;
  else
  select * into entry from core.attendance_entries');
 execute replace(src,'or not charge then continue;end if;','or not charge then continue;end if;
  end if;');
end$install$;
create or replace function private.lesson_finance_calculation(org uuid,snapshot jsonb,corrections jsonb default '[]'::jsonb)
returns jsonb language sql stable set search_path='' as $$
 select private.lesson_calculation_impl($1,$2,$3,false)
$$;

create function private.studio_estimate(org uuid,terms jsonb,participants jsonb)
returns numeric language plpgsql stable set search_path='' as $$
begin
 return (private.lesson_calculation_impl(org,jsonb_build_object('terms',terms,'participants',participants,'performed',true),'[]',true)->>'total_minor')::numeric;
exception when sqlstate 'P0001' then
 if sqlerrm in ('POLICY_NOT_CONFIGURED','CURRENCY_MISMATCH') then return null;end if;
 raise;
end$$;
revoke all on function private.lesson_calculation_impl(uuid,jsonb,jsonb,boolean),private.studio_estimate(uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function private.lesson_calculation_impl(uuid,jsonb,jsonb,boolean),private.studio_estimate(uuid,jsonb,jsonb) to service_role;

select pg_temp.edit_weekly_agreement_signal('private.earnings_management(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[])',
$before$  return jsonb_build_object('data',jsonb_build_object('items',items,'next_cursor',token),'primary_id',null,'subject','instructor_agreements');$before$,
$after$  if (r->>'include_acceptance')::boolean then
   with page as (select value,ordinality from jsonb_array_elements(items) with ordinality),
   evidence as (
    select e.agreement_id,bool_or(case when e.rendered_document_id is null then true else private.rendered_document_valid(e.rendered_document_id) end) accepted
    from page p join private.digital_agreement_acceptances e on e.org_id=org and e.agreement_id=(p.value->>'id')::uuid
    where private.p07_same_person(org,e.person_id,(p.value->>'person_id')::uuid) group by e.agreement_id)
   select coalesce(jsonb_agg(p.value||jsonb_build_object('document_status',case when e.accepted then 'accepted' when e.agreement_id is null then 'pending' else 'invalidated' end) order by p.ordinality),'[]')
   into items from page p left join evidence e on e.agreement_id=(p.value->>'id')::uuid;
  end if;
  if r?'week_start' then
   with page as (select value,ordinality,(value->>'id')::uuid ag from jsonb_array_elements(items) with ordinality),
   duties as materialized (
    select p.ag,s.id session_id from page p
    join core.session_assignments q on q.org_id=org and q.center_id=center and q.agreement_id=p.ag and q.person_id=(p.value->>'person_id')::uuid and q.duty='instructor' and q.state='active'
    join private.instructor_offers z on z.org_id=org and z.center_id=center and z.id=q.offer_id and z.state='accepted' and z.agreement_id=p.ag and z.person_id=q.person_id
    join core.sessions s on s.org_id=org and s.center_id=center and s.id=q.session_id and s.state='planned' and s.attendance_state='open'
    join core.centers ct on ct.org_id=org and ct.id=center
    where s.starts_at>=((r->>'week_start')::date::timestamp at time zone ct.timezone)
     and s.starts_at<(((r->>'week_start')::date+7)::timestamp at time zone ct.timezone)
     and s.starts_at>= (p.value#>>'{valid,starts_at}')::timestamptz and s.starts_at<coalesce((p.value#>>'{valid,ends_at}')::timestamptz,'infinity')
     and s.discipline_id=(p.value->>'discipline_id')::uuid and s.format=p.value->>'format'
     and z.sessions @> jsonb_build_array(jsonb_build_object('session_id',s.id))
   ), booked as (
    select v.session_id,jsonb_agg(jsonb_build_object('reservation_id',v.id,'sale_id',case when v.source_sale_id is null and df.id is not null then null else a.sale_id end,'product_id',case when v.source_sale_id is null and df.id is not null then null else p.product_id end,'kind',coalesce(p.kind,'credits'),
 'trial',v.trial_offer_id is not null and coalesce((o.terms_snapshot->>'price_minor')::bigint=0,true),'quantity',coalesce(a.quantity,df.quantity,1),'unit_minor',case when v.source_sale_id is null and df.id is not null then v.negative_basis_minor::numeric else case when p.kind='credits' then sl.net_minor::numeric/nullif(p.credits,0) else null end end::text,
 'currency',case when v.source_sale_id is null and df.id is not null then v.negative_basis_currency else sl.currency end,'negative',v.source_sale_id is null and df.id is not null)) as participants
 from (select distinct session_id from duties) ids_in_week join core.reservations v on v.session_id=ids_in_week.session_id
 left join lateral(select x.* from core.entitlement_allocations x where x.org_id=org and x.reservation_id=v.id order by x.created_at desc,x.id desc limit 1) a on true
 left join lateral(select x.* from core.credit_deficits x where x.org_id=org and x.reservation_id=v.id order by x.created_at desc,x.id desc limit 1) df on true
 left join core.sales sl on sl.org_id=org and sl.id=a.sale_id left join core.product_versions p on p.org_id=org and p.id=sl.product_version_id
 left join core.trial_offers o on o.org_id=v.org_id and o.id=v.trial_offer_id
 where v.org_id=org and v.state='active' group by v.session_id
   ), amounts as materialized (
    select q.ag,coalesce(jsonb_array_length(b.participants),0) n,private.studio_estimate(org,p.value->'terms',coalesce(b.participants,'[]')) amount
    from duties q join page p using(ag) left join booked b using(session_id)
   ), totals as (
    select ag,count(*) sessions,sum(n) reservations,count(*)-count(amount) unknowns,sum(amount) amount from amounts group by ag
   )
   select coalesce(jsonb_agg(p.value||jsonb_build_object('weekly_estimate',jsonb_build_object(
    'currency',p.value#>>'{terms,currency}','session_count',coalesce(t.sessions,0),'reservation_count',coalesce(t.reservations,0),
    'unknown_sessions',coalesce(t.unknowns,0),'total_minor',case when coalesce(t.unknowns,0)=0 then coalesce(t.amount,0)::text end)) order by p.ordinality),'[]')
   into items from page p left join totals t using(ag);
  end if;
  return jsonb_build_object('data',jsonb_build_object('items',items,'next_cursor',token),'primary_id',null,'subject','instructor_agreements');$after$);

notify pgrst, 'reload schema';
commit;
