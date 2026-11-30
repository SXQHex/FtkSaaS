begin;

create index settlement_allocation_by_record on private.settlement_allocations(org_id,record_id,id);
create index settlement_accrual_by_allocation on private.settlement_movements(org_id,source_allocation_id,created_at desc,id desc)
 where kind='accrual' and source_allocation_id is not null;
create index earning_allocation_corrections on core.earning_allocations(org_id,previous_id) where previous_id is not null;

create function private.earning_chain_totals(target_org uuid,centers uuid[],people uuid[],from_time timestamptz,to_time timestamptz,selected_ids uuid[])
returns table(earning_id uuid,center_id uuid,person_id uuid,currency text,direction text,net_minor bigint)
language sql stable security invoker set search_path='' as $$
 with recursive roots as materialized (
  select e.id,e.center_id,e.person_id,e.currency,e.direction,e.amount_minor
  from core.earnings e where e.org_id=target_org and
   (e.center_id=any(centers) or (centers is null and selected_ids is not null))
   and ((selected_ids is null and e.previous_id is null) or e.id=any(selected_ids))
   and (people is null or e.person_id=any(people))
   and (from_time is null or e.created_at>=from_time) and (to_time is null or e.created_at<to_time)
 ), chain(root_id,center_id,id,amount) as (
  select r.id,r.center_id,r.id,case when r.direction='add' then r.amount_minor else -r.amount_minor end from roots r
  union all
  select c.root_id,c.center_id,e.id,case when e.direction='add' then e.amount_minor else -e.amount_minor end
  from chain c join core.earnings e on e.org_id=target_org and e.center_id=c.center_id and e.previous_id=c.id
 ), amounts as (
  select c.root_id,sum(c.amount)::bigint as net from chain c group by c.root_id
 )
 select r.id,r.center_id,r.person_id,r.currency,r.direction,a.net from roots r join amounts a on a.root_id=r.id
$$;
revoke all on function private.earning_chain_totals(uuid,uuid[],uuid[],timestamptz,timestamptz,uuid[]) from public,anon,authenticated;
grant execute on function private.earning_chain_totals(uuid,uuid[],uuid[],timestamptz,timestamptz,uuid[]) to service_role;

CREATE OR REPLACE FUNCTION private.p03_earning_net(org uuid, earning uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
select coalesce((select n.net_minor from private.earning_chain_totals($1,null,null,null,null,array[$2]) n),0)
$function$;

CREATE OR REPLACE FUNCTION private.instructor_finance_totals(r jsonb, p_org uuid, p_center uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with family as materialized (select case when r->>'person_id' is not null then private.p07_person_members(p_org,(r->>'person_id')::uuid) end as members), earned as (
 select e.currency,sum(case when e.direction='add' then e.amount_minor else -e.amount_minor end)::numeric amount
 from core.earnings e cross join family f where e.org_id=p_org and e.center_id=p_center
 and (f.members is null or e.person_id=any(f.members))
 and (not r?'interval' or e.created_at>=(r#>>'{interval,starts_at}')::timestamptz and e.created_at<(r#>>'{interval,ends_at}')::timestamptz) group by e.currency
 ),paid as (
 select p.currency,sum(case when p.direction='increase' then p.amount_minor else -p.amount_minor end)::numeric amount
 from core.instructor_payments p cross join family f where p.org_id=p_org and p.center_id=p_center
 and (f.members is null or p.person_id=any(f.members))
 and (not r?'interval' or p.occurred_at>=(r#>>'{interval,starts_at}')::timestamptz and p.occurred_at<(r#>>'{interval,ends_at}')::timestamptz) group by p.currency
 ),roots as (
 select n.currency,n.net_minor::numeric net,coalesce(sum(a.amount_minor),0)::numeric allocated
 from family f cross join lateral private.earning_chain_totals(p_org,array[p_center],f.members,(r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz,null) n
 left join core.earning_allocations a on a.org_id=p_org and a.center_id=n.center_id and a.earning_id=n.earning_id
 where not (r?'interval') or (r#>>'{interval,starts_at}' is not null and r#>>'{interval,ends_at}' is not null)
 group by n.earning_id,n.currency,n.net_minor
 ),balances as(select currency,sum(greatest(0,net-allocated)) remaining,sum(greatest(0,allocated-net)) overpaid from roots group by currency),
 currencies as(select currency from earned union select currency from paid union select currency from balances)
 select coalesce(jsonb_agg(jsonb_build_object('currency',c.currency,'earned_minor',coalesce(e.amount,0)::text,'paid_minor',coalesce(p.amount,0)::text,
 'remaining_minor',coalesce(b.remaining,0)::text,'overpaid_minor',coalesce(b.overpaid,0)::text) order by c.currency),'[]')
 from currencies c left join earned e using(currency) left join paid p using(currency) left join balances b using(currency)
$function$;

do $migration$
declare
 source text:=pg_get_functiondef('private.instructor_self_account'::regproc);
 prior text;
begin
 prior:=$prior$select e.currency,private.p03_earning_net(org,e.id)::numeric net,
   coalesce((select sum(a.amount_minor)::numeric from core.earning_allocations a where a.org_id=org and a.earning_id=e.id),0) allocated
   from core.earnings e where e.org_id=org and e.center_id=center and e.person_id=any(members) and e.previous_id is null
    and (lo is null or e.created_at>=lo) and (hi is null or e.created_at<hi)
 $prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected instructor_self_account definition';
 end if;
 source:=replace(source,prior,$updated$select n.currency,n.net_minor::numeric net,coalesce(sum(a.amount_minor),0)::numeric allocated
 from private.earning_chain_totals(org,array[center],members,lo,hi,null) n
 left join core.earning_allocations a on a.org_id=org and a.center_id=n.center_id and a.earning_id=n.earning_id
 group by n.earning_id,n.currency,n.net_minor
 $updated$);
 execute source;
end $migration$;

create function private.earning_view(e core.earnings,subscriber text,paid numeric,net bigint,payment_rows jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('id',e.id,'person_id',e.person_id,'subscriber_number',subscriber,'center_id',e.center_id,'session_id',e.session_id,'event_assignment_id',e.event_assignment_id,
  'amount_minor',e.amount_minor::text,'currency',e.currency,'paid_minor',paid::text,'remaining_minor',case when e.previous_id is null then greatest(0,net-paid) else 0 end::text,
 'overpaid_minor',case when e.previous_id is null then greatest(0,paid-net) else 0 end::text,'payments',payment_rows,'basis',e.basis,
  'direction',e.direction,'previous_id',e.previous_id,'closure_id',e.closure_id,'created_at',e.created_at,'version',e.version)
$$;
revoke all on function private.earning_view(core.earnings,text,numeric,bigint,jsonb) from public,anon,authenticated;
grant execute on function private.earning_view(core.earnings,text,numeric,bigint,jsonb) to service_role;

CREATE OR REPLACE FUNCTION private.earning_view(e core.earnings)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
select private.earning_view(e,private.subscriber_number(e.org_id,e.person_id),coalesce(sum(x.amount_minor),0),
 case when e.previous_id is null then private.p03_earning_net(e.org_id,e.id) else 0 end,
 case when count(*)=0 then '[]'::jsonb else private.p03_payment_views(e.org_id,e.id) end)
 from core.earning_allocations x where x.org_id=e.org_id and x.center_id=e.center_id and x.earning_id=e.id
$function$;

do $migration$
declare
 source text:=pg_get_functiondef('private.instructor_finance_directory'::regproc);
 prior text;
begin
 prior:=$prior$), names as materialized (
  select i.person_id,p.display_name$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected instructor_finance_directory definition';
 end if;
 source:=replace(source,prior,$updated$), root_amounts as materialized (
  select n.earning_id,n.net_minor from private.earning_chain_totals(p_org,array[p_center],members,
   (r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz,null) n
  where r->>'view'='earnings'
 ), paid_amounts as (
  select a.earning_id,sum(a.amount_minor) paid from earning_rows e
  join core.earning_allocations a on a.org_id=p_org and a.center_id=p_center and a.earning_id=e.id
  group by a.earning_id
 ), names as materialized (
  select i.person_id,p.display_name,case when r->>'view'='earnings' then private.subscriber_number(p_org,i.person_id) end as subscriber$updated$);
 prior:=$prior$from earning_rows e join names p using(person_id)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected instructor_finance_directory definition';
 end if;
 source:=replace(source,prior,$updated$from earning_rows e join names p using(person_id)
  left join root_amounts n on n.earning_id=e.id left join paid_amounts a on a.earning_id=e.id$updated$);
 prior:=$prior$private.earning_view(e::core.earnings) earning$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected instructor_finance_directory definition';
 end if;
 source:=replace(source,prior,$updated$private.earning_view(e::core.earnings,p.subscriber,coalesce(a.paid,0),coalesce(n.net_minor,0),
    case when a.earning_id is null then '[]'::jsonb else private.p03_payment_views(p_org,e.id) end) earning$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.report_page_facts'::regproc);
 prior text;
begin
 prior:=$prior$ union all select 'earning_accrual',a.center_id,a.person_id,a.currency,1,greatest(0,private.p03_earning_net(org,a.id)),null,null,a.direction from core.earnings a where report_kind='earnings' and a.org_id=org and a.previous_id is null and a.created_at>=s and a.created_at<e
$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected report_page_facts definition';
 end if;
 source:=replace(source,prior,$updated$$updated$);
 prior:=$prior$ return query
 with facts as($prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected report_page_facts definition';
 end if;
 source:=replace(source,prior,$updated$ if report_kind='earnings' then
  return query
  select (row('earning_accrual',n.center_id,n.person_id,n.currency,count(*),
   sum(greatest(0,n.net_minor))::text,null,null,null,private.subscriber_number(org,n.person_id),
   null,null,null,null,null,null)::private.report_page_row).*
  from private.earning_chain_totals(org,centers,persons,s,e,null) n
  where s is not null and e is not null
   and (r#>>'{filters,state}' is null or n.direction=r#>>'{filters,state}')
   and (r#>>'{filters,currency}' is null or n.currency=r#>>'{filters,currency}')
  group by n.center_id,n.person_id,n.currency;
  return;
 end if;
 return query
 with facts as($updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p03_finance'::regproc);
 prior text;
begin
 prior:=$prior$earned_ids uuid[]; earning_to_pay uuid;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance definition';
 end if;
 source:=replace(source,prior,$updated$earned_ids uuid[];$updated$);
 prior:=$prior$from core.earning_allocations x where x.org_id=org and x.earning_id=a.earning_id and x.amount_minor>0$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance definition';
 end if;
 source:=replace(source,prior,$updated$from core.earning_allocations x where x.org_id=org and x.center_id=center and x.earning_id=a.earning_id and x.amount_minor>0$updated$);
 prior:=$prior$   foreach earning_to_pay in array earned_ids loop
    part:=least(remaining,greatest(0,private.p03_earning_net(org,earning_to_pay)-(select coalesce(sum(x.amount_minor),0) from core.earning_allocations x where x.org_id=org and x.earning_id=earning_to_pay)));
    if part<=0 then continue;end if;
    insert into core.earning_allocations(id,org_id,center_id,payment_id,earning_id,amount_minor) values(private.new_id(ids,idx),org,center,pid,earning_to_pay,part);idx:=idx+1;remaining:=remaining-part;
   end loop;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance definition';
 end if;
 source:=replace(source,prior,$updated$   for a in
    select n.earning_id,greatest(0,n.net_minor-coalesce(sum(x.amount_minor),0)) available
    from private.earning_chain_totals(org,array[center],null,null,null,earned_ids) n
    join unnest(earned_ids) with ordinality picked(id,position) on picked.id=n.earning_id
    left join core.earning_allocations x on x.org_id=org and x.center_id=n.center_id and x.earning_id=n.earning_id
    group by n.earning_id,n.net_minor,picked.position order by picked.position
   loop
    exit when remaining=0;
    part:=least(remaining,a.available);
    if part<=0 then continue; end if;
    insert into core.earning_allocations(id,org_id,center_id,payment_id,earning_id,amount_minor)
     values(private.new_id(ids,idx),org,center,pid,a.earning_id,part);
    idx:=idx+1;remaining:=remaining-part;
   end loop;$updated$);
 execute source;
end $migration$;

commit;
