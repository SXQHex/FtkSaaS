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
 advances as(select * from private.instructor_advances(p_org,p_center,(select members from family))),
 currencies as(select currency from advances union select currency from earned union select currency from paid union select currency from balances)
 select coalesce(jsonb_agg(jsonb_build_object('currency',c.currency,'earned_minor',coalesce(e.amount,0)::text,'paid_minor',coalesce(p.amount,0)::text,
 'remaining_minor',coalesce(b.remaining,0)::text,'overpaid_minor',coalesce(b.overpaid,0)::text,'advance_minor',coalesce(av.advance,0)::text) order by c.currency),'[]')
 from currencies c left join earned e using(currency) left join paid p using(currency) left join balances b using(currency) left join advances av using(currency)
$function$;
