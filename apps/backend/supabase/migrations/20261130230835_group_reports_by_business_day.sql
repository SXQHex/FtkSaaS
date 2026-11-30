begin;

create function private.report_daily_occupancy(p_org uuid,centers uuid[],lo timestamptz,hi timestamptz,session_state text)
returns table(center_id uuid,business_day date,registered numeric,nominal numeric)
language sql stable security invoker set search_path='' as $$
 select s.center_id,(s.starts_at at time zone z.timezone)::date,
        sum(coalesce(b.active_count+b.completed_count,0)),sum(s.nominal::numeric)
 from core.sessions s join core.centers z on z.org_id=s.org_id and z.id=s.center_id
 left join private.session_booking_counts b on b.org_id=s.org_id and b.session_id=s.id
 where s.org_id=$1 and s.center_id=any($2) and s.starts_at>=$3 and s.starts_at<$4
  and s.state in ('planned','occurred') and ($5 is null or s.state=$5)
 group by s.center_id,(s.starts_at at time zone z.timezone)::date
$$;
revoke all on function private.report_daily_occupancy(uuid,uuid[],timestamptz,timestamptz,text) from public,anon,authenticated;
grant execute on function private.report_daily_occupancy(uuid,uuid[],timestamptz,timestamptz,text) to service_role;

CREATE OR REPLACE FUNCTION private.report_discovery_facts(r jsonb, p_org uuid, centers uuid[])
 RETURNS SETOF private.report_page_row
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare kind text:=r->>'report';lo timestamptz:=(r#>>'{filters,interval,starts_at}')::timestamptz;hi timestamptz:=(r#>>'{filters,interval,ends_at}')::timestamptz;
 members uuid[];
 grouping text:=coalesce(r#>>'{filters,breakdown}',case when r->>'report'='sales' then 'week' else 'person' end);
begin
 if kind='collection_breakdown' then
  return query select (b.fact).* from private.report_collection_breakdown(r,p_org,centers,false) b;
  return;
 end if;
 if r?'group_by' and r->>'group_by'<>'person' or coalesce(r->>'report_order','group_key_asc') not in ('group_key_asc','group_key_desc') then perform private.fail('VALIDATION_FAILED');end if;
 if kind='instructor_balances' and r#>>'{filters,state}' is not null then perform private.fail('VALIDATION_FAILED');end if;
 if kind<>'sales' and r#>>'{filters,breakdown}' is not null then perform private.fail('VALIDATION_FAILED');end if;
 if kind='sales' then
  if grouping not in ('week','product','person') then perform private.fail('VALIDATION_FAILED');end if;
  if coalesce(jsonb_array_length(r#>'{filters,person_ids}'),0)>0 then
   select coalesce(array_agg(distinct m.id),'{}'::uuid[]) into members
   from jsonb_array_elements_text(r#>'{filters,person_ids}') requested
   cross join lateral unnest(private.p07_person_members(p_org,requested.value::uuid)) m(id);
  end if;
  return query
  with partial as (
   select s.center_id,s.currency,
     case when grouping='week' then (s.created_at at time zone z.timezone)::date end business_day,
     case grouping when 'product' then s.product_version_id when 'person' then s.person_id end entity_id,
     count(*) n,sum(s.net_minor) amount
   from core.sales s join core.centers z on z.org_id=s.org_id and z.id=s.center_id
   where s.org_id=p_org and s.center_id=any(centers) and s.created_at>=lo and s.created_at<hi
    and (r#>>'{filters,state}' is null or s.state=r#>>'{filters,state}')
    and (r#>>'{filters,currency}' is null or s.currency=r#>>'{filters,currency}')
    and (members is null or s.person_id=any(members))
   group by s.center_id,s.currency,business_day,entity_id
  ), groups as (
   select p.center_id,p.currency,
    case grouping when 'week' then date_trunc('week',p.business_day::timestamp)::date::text
     when 'product' then p.entity_id::text else private.p07_person_root(p_org,p.entity_id)::text end bucket,
    sum(p.n)::bigint n,sum(p.amount) amount
   from partial p group by p.center_id,p.currency,bucket
  )
  select (row('gross_sales:'||bucket,g.center_id,case when grouping='person' then bucket::uuid end,currency,n,amount::text,
   null,null,null,null,case when grouping='week' then bucket end,case when grouping='product' then bucket::uuid end,
   case when grouping='product' then (select published_name from core.product_versions where org_id=p_org and id=bucket::uuid) end,
   case when grouping='person' then (select display_name from core.people where org_id=p_org and id=bucket::uuid) end,
   null,null)::private.report_page_row).* from groups g;
 elsif kind='session_metrics' then
  return query
  with sessions as (
   select s.*,coalesce(c.name,d.name) name,coalesce(b.active_count+b.completed_count,0) registered
   from core.sessions s left join private.session_booking_counts b on b.org_id=s.org_id and b.session_id=s.id
   left join core.classes c on c.org_id=s.org_id and c.id=s.class_id left join core.disciplines d on d.org_id=s.org_id and d.id=s.discipline_id
   where s.org_id=p_org and s.center_id=any(centers) and s.starts_at>=lo and s.starts_at<hi and s.state<>'cancelled'
   and (r#>>'{filters,state}' is null or s.state=r#>>'{filters,state}')
   and (coalesce(jsonb_array_length(r#>'{filters,person_ids}'),0)=0 or exists(select 1 from core.session_assignments a cross join jsonb_array_elements_text(r#>'{filters,person_ids}') p where a.org_id=p_org and a.session_id=s.id and a.state='active' and private.p07_same_person(p_org,a.person_id,p.value::uuid)))
  ),facts as (
   select s.id,s.center_id,s.name,'occupancy'::text metric,s.registered::bigint n,s.nominal::bigint basis from sessions s
   union all select s.id,s.center_id,s.name,'closed_attendance',case when s.attendance_state='closed' then 1 else 0 end,1 from sessions s
  )
  select (row(metric,center_id,null,null,n,null,null,basis,
   case when basis>0 then floor(n*10000::numeric/basis)::bigint end,
   null,null,null,null,null,id,name)::private.report_page_row).* from facts;
 elsif kind='instructor_balances' then
  return query
  with persons as (
   select distinct e.center_id,private.p07_person_root(p_org,e.person_id) person_id from core.earnings e where e.org_id=p_org and e.center_id=any(centers)
   union select distinct p.center_id,private.p07_person_root(p_org,p.person_id) from core.instructor_payments p where p.org_id=p_org and p.center_id=any(centers)
  ),totals as (
   select p.center_id,p.person_id,x from persons p cross join lateral jsonb_array_elements(private.instructor_finance_totals(jsonb_build_object('person_id',p.person_id,'interval',r#>'{filters,interval}'),p_org,p.center_id)) x
   where coalesce(jsonb_array_length(r#>'{filters,person_ids}'),0)=0 or exists(select 1 from jsonb_array_elements_text(r#>'{filters,person_ids}') f where private.p07_same_person(p_org,p.person_id,f.value::uuid))
  ),facts as (
   select t.*,m.metric,m.value from totals t cross join lateral (values ('earning_accrual',x->>'earned_minor'),('instructor_paid',x->>'paid_minor'),('instructor_remaining',x->>'remaining_minor'),('instructor_overpaid',x->>'overpaid_minor')) m(metric,value)
  )
  select (row(metric,f.center_id,f.person_id,x->>'currency',1,value,null,null,null,null,null,null,null,p.display_name,null,null)::private.report_page_row).*
  from facts f join core.people p on p.org_id=p_org and p.id=f.person_id
  where r#>>'{filters,currency}' is null or x->>'currency'=r#>>'{filters,currency}';
  return query
  select (row('closed_sessions',g.center_id,g.person_id,null,g.n,null,
   null,null,null,null,null,null,null,p.display_name,null,null)::private.report_page_row).*
  from (select e.center_id,private.p07_person_root(p_org,e.person_id) person_id,count(distinct e.session_id) n from core.earnings e join core.sessions s on s.org_id=e.org_id and s.id=e.session_id
   where e.org_id=p_org and e.center_id=any(centers) and e.previous_id is null and s.attendance_state='closed' and e.created_at>=lo and e.created_at<hi
   and (coalesce(jsonb_array_length(r#>'{filters,person_ids}'),0)=0 or exists(select 1 from jsonb_array_elements_text(r#>'{filters,person_ids}') f where private.p07_same_person(p_org,e.person_id,f.value::uuid)))
   and (r#>>'{filters,currency}' is null or e.currency=r#>>'{filters,currency}') group by e.center_id,private.p07_person_root(p_org,e.person_id)) g
  join core.people p on p.org_id=p_org and p.id=g.person_id;
 else perform private.fail('VALIDATION_FAILED');end if;
end$function$;

do $migration$
declare
 source text:=pg_get_functiondef('private.report_page_facts'::regproc);
 prior text;
begin
 prior:=$prior$ if report_kind='earnings' then$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected report_page_facts definition';
 end if;
 source:=replace(source,prior,$updated$ if report_kind='occupancy' then
  if persons is null and r#>>'{filters,currency}' is null then
   return query
   select (row('occupancy',d.center_id,null,null,sum(d.registered)::bigint,null,null,sum(d.nominal)::bigint,
    case when sum(d.nominal)>0 then floor(sum(d.registered)*10000/sum(d.nominal))::bigint end,
    null,null,null,null,null,null,null)::private.report_page_row).*
   from private.report_daily_occupancy(org,centers,s,e,r#>>'{filters,state}') d group by d.center_id;
  end if;
  return;
 end if;
 if report_kind='earnings' then$updated$);
 prior:=$prior$ union all select 'occupancy',ses.center_id,null,null,(select count(*) from core.reservations v where v.org_id=org and v.session_id=ses.id and v.state in ('active','completed')),null,null,ses.nominal,ses.state from core.sessions ses where report_kind='occupancy' and ses.org_id=org and ses.state in ('planned','occurred') and ses.starts_at>=s and ses.starts_at<e
$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected report_page_facts definition';
 end if;
 source:=replace(source,prior,$updated$$updated$);
 execute source;
end $migration$;

commit;
