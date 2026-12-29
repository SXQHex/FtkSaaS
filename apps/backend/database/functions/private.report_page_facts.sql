CREATE OR REPLACE FUNCTION private.report_page_facts(r jsonb, org uuid, centers uuid[])
 RETURNS SETOF private.report_page_row
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare report_kind text:=r->>'report';s timestamptz:=(r#>>'{filters,interval,starts_at}')::timestamptz;e timestamptz:=(r#>>'{filters,interval,ends_at}')::timestamptz;persons uuid[];grouping text:=coalesce(r->>'group_by','person');
 ordering text:=coalesce(r->>'report_order','group_key_asc');
begin
 if report_kind in ('sales','session_metrics','collection_breakdown','instructor_balances') then
  return query select * from private.report_discovery_facts(r,org,centers);
  return;
 end if;
 if grouping not in ('person','center','total') or ordering not in ('group_key_asc','group_key_desc')
  or (grouping<>'person' and report_kind not in ('collections_debts','lesson_attendance')) then
  perform private.fail('VALIDATION_FAILED');
 end if;
 select array_agg(value::uuid) into persons from jsonb_array_elements_text(coalesce(r#>'{filters,person_ids}','[]'));
 if report_kind='occupancy' then
  if persons is null and r#>>'{filters,currency}' is null then
   return query
   select (row('occupancy',d.center_id,null,null,sum(d.registered)::bigint,null,null,sum(d.nominal)::bigint,
    case when sum(d.nominal)>0 then floor(sum(d.registered)*10000/sum(d.nominal))::bigint end,
    null,null,null,null,null,null,null)::private.report_page_row).*
   from private.report_daily_occupancy(org,centers,s,e,r#>>'{filters,state}') d group by d.center_id;
  end if;
  return;
 end if;
 if report_kind='earnings' then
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
 with facts as(
 select 'collections'::text metric,c.center_id,c.person_id,c.currency,1::bigint count_n,greatest(0,private.p03_cash_net(org,c.id))::numeric amount,null::bigint credits,null::numeric basis,c.kind source_state from core.cash_movements c where report_kind='collections_debts' and c.org_id=org and c.previous_id is null and c.kind='collection' and c.occurred_at>=s and c.occurred_at<e
 union all select 'refunds',c.center_id,c.person_id,c.currency,1,c.amount_minor,null,null,c.kind from core.cash_movements c where report_kind='collections_debts' and c.org_id=org and c.kind='refund' and c.occurred_at>=s and c.occurred_at<e
 union all select 'outstanding_debt',d.center_id,d.person_id,d.currency,1,private.debt_remaining(org,d.id),null,null,d.state from core.debts d where report_kind='collections_debts' and d.org_id=org and d.due_at>=s and d.due_at<e
 union all select 'attendance:'||coalesce(a.result,'unrecorded'),v.center_id,v.person_id,null,1,null,null,null,coalesce(a.result,'unrecorded') from core.reservations v join core.sessions ses on ses.org_id=v.org_id and ses.id=v.session_id left join core.attendance_entries a on a.org_id=v.org_id and a.reservation_id=v.id where report_kind='lesson_attendance' and v.org_id=org and v.state in ('active','completed') and ses.starts_at>=s and ses.starts_at<e
 union all select case when exists(select 1 from core.sales n where n.org_id=org and n.previous_sale_id=v.id and n.state='active') then 'renewed' else 'expiring_unrenewed' end,v.center_id,v.person_id,null,1,null,greatest(0,private.credit_available(org,v.id)),null,v.state from core.sales v where report_kind='renewal' and v.org_id=org and v.state in ('active','ended') and v.valid_until>=s and v.valid_until<e
 union all select 'resource:'||b.resource_kind||':'||b.resource_id::text,b.center_id,case when b.resource_kind='person' then b.resource_id end,null,extract(epoch from upper(span)-lower(span))::bigint,null,null,null,'active' from (select b.center_id,b.resource_kind,b.resource_id,range_agg(tstzrange(greatest(s,b.starts_at),least(e,b.ends_at),'[)')) spans from core.resource_bookings b where report_kind='resource_usage' and b.org_id=org and b.state='active' and b.starts_at<e and b.ends_at>s group by b.center_id,b.resource_kind,b.resource_id) b cross join lateral unnest(b.spans) span
 union all select 'resource:'||a.resource_kind||':'||a.resource_id::text,a.center_id,case when a.resource_kind='person' then a.resource_id end,null,0,null,null,null,'active' from (select distinct resource_kind,resource_id,center_id from (select * from core.availability_rules where state='active') where report_kind='resource_usage' and org_id=org) a
 union all select 'crm_conversion',l.center_id,null,null,case when l.state='converted' then 1 else 0 end,null,null,1,l.state from core.leads l where report_kind='crm_conversion' and l.org_id=org and l.created_at>=s and l.created_at<e
 union all select 'outgoing_to:'||m.creditor_center_id::text,m.debtor_center_id,sa.person_id,m.currency,1,m.open_minor,null,null,m.kind from private.settlement_movements m left join core.sales sa on sa.org_id=m.org_id and sa.id=m.source_sale_id where report_kind='cross_center_usage' and m.org_id=org and m.kind='accrual' and m.created_at>=s and m.created_at<e union all select 'incoming_from:'||m.debtor_center_id::text,m.creditor_center_id,sa.person_id,m.currency,1,m.open_minor,null,null,m.kind from private.settlement_movements m left join core.sales sa on sa.org_id=m.org_id and sa.id=m.source_sale_id where report_kind='cross_center_usage' and m.org_id=org and m.kind='accrual' and m.created_at>=s and m.created_at<e
 ), grouped as(
 select metric,center_id,person_id,currency,sum(count_n)::bigint n,sum(amount) amount,sum(credits)::bigint credits,
 case when report_kind='resource_usage' then private.p06_available_seconds(org,center_id,split_part(metric,':',2),split_part(metric,':',3)::uuid,s,e) else sum(basis) end basis
 from facts where center_id=any(centers) and (r#>>'{filters,state}' is null or source_state=r#>>'{filters,state}') and (persons is null or person_id=any(persons)) and (r#>>'{filters,currency}' is null or currency=r#>>'{filters,currency}') group by metric,center_id,person_id,currency),
 effective as (
  select metric,center_id,person_id,currency,n,amount,credits,basis
  from grouped where grouping='person'
  union all
  select metric,case when grouping='center' then center_id end,null,currency,sum(n)::bigint,sum(amount),sum(credits)::bigint,null
  from grouped where grouping<>'person' group by metric,case when grouping='center' then center_id end,currency
 )
 select (row(metric,center_id,person_id,currency,n,amount::text,credits,basis::bigint,
  case when basis>0 then floor(n*10000/basis)::bigint end,
  private.subscriber_number(org,person_id),null,null,null,null,null,null)::private.report_page_row).*
 from effective;
end$function$;
