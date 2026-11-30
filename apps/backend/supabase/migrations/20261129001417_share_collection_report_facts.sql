begin;

-- Compute collection detail rows and currency totals from the same filtered roots.
create function private.report_collection_breakdown(
 r jsonb, p_org uuid, centers uuid[], include_totals boolean
) returns table(fact private.report_page_row, is_total boolean)
language plpgsql stable security invoker set search_path='' as $$
declare
 starts_at timestamptz := (r#>>'{filters,interval,starts_at}')::timestamptz;
 ends_at timestamptz := (r#>>'{filters,interval,ends_at}')::timestamptz;
 grouping text := coalesce(r#>>'{filters,breakdown}','person');
begin
 if (r?'group_by' and r->>'group_by'<>'person')
  or coalesce(r->>'report_order','group_key_asc') not in ('group_key_asc','group_key_desc')
  or grouping not in ('person','product') then
  perform private.fail('VALIDATION_FAILED');
 end if;

 return query
 with movements as materialized (
  select c.id,c.center_id,c.person_id,c.currency,private.p03_cash_net(p_org,c.id)::numeric net
  from core.cash_movements c
  where c.org_id=p_org and c.center_id=any(centers)
   and c.previous_id is null and c.kind='collection'
   and c.occurred_at>=starts_at and c.occurred_at<ends_at
   and (r#>>'{filters,state}' is null or c.kind=r#>>'{filters,state}')
   and (r#>>'{filters,currency}' is null or c.currency=r#>>'{filters,currency}')
   and (coalesce(jsonb_array_length(r#>'{filters,person_ids}'),0)=0 or exists (
    select 1 from jsonb_array_elements_text(r#>'{filters,person_ids}') p
    where private.p07_same_person(p_org,c.person_id,p.value::uuid)
   ))
 ), allocations as (
  select c.id,c.center_id,c.person_id,c.currency,s.product_version_id,sum(a.amount_minor)::numeric amount
  from movements c
  join core.cash_movements m on m.org_id=p_org and (m.id=c.id or m.previous_id=c.id)
  join core.debt_allocations a on a.org_id=p_org and a.cash_movement_id=m.id
  join core.debts d on d.org_id=p_org and d.id=a.debt_id
  left join core.sales s on s.org_id=p_org and s.id=d.sale_id
  where grouping='product'
  group by c.id,c.center_id,c.person_id,c.currency,s.product_version_id
 ), allocated_amounts as (
  select id,sum(amount) amount from allocations group by id
 ), facts as (
  select c.id,c.center_id,c.person_id,c.currency,null::uuid product_version_id,c.net amount
  from movements c where grouping='person'
  union all
  select a.id,a.center_id,a.person_id,a.currency,a.product_version_id,a.amount from allocations a
  union all
  select c.id,c.center_id,c.person_id,c.currency,null,greatest(0,c.net-coalesce(a.amount,0))
  from movements c left join allocated_amounts a on a.id=c.id
  where grouping='product'
 ), grouped as (
  select center_id,currency,case when grouping='person' then private.p07_person_root(p_org,person_id) end person_id,
   product_version_id,count(distinct id) n,sum(amount) amount
  from facts where amount<>0
  group by center_id,currency,case when grouping='person' then private.p07_person_root(p_org,person_id) end,product_version_id
 ), totals as (
  select currency,count(*) n,sum(net) amount
  from movements where include_totals group by currency
 )
 select row('collections',g.center_id,g.person_id,g.currency,g.n,g.amount::text,
  null,null,null,null,null,g.product_version_id,v.published_name,p.display_name,null,null)::private.report_page_row,false
 from grouped g
 left join core.people p on p.org_id=p_org and p.id=g.person_id
 left join core.product_versions v on v.org_id=p_org and v.id=g.product_version_id
 union all
 select row('collections',null,null,t.currency,t.n,t.amount::text,
  null,null,null,null,null,null,null,null,null,null)::private.report_page_row,true
 from totals t;
end$$;

create or replace function private.report_discovery_facts(r jsonb,p_org uuid,centers uuid[]) returns setof private.report_page_row
language plpgsql stable security invoker set search_path='' as $$
declare kind text:=r->>'report';lo timestamptz:=(r#>>'{filters,interval,starts_at}')::timestamptz;hi timestamptz:=(r#>>'{filters,interval,ends_at}')::timestamptz;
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
  return query
  with facts as (
   select s.center_id,s.person_id,s.product_version_id,s.currency,s.net_minor,
   case when grouping='week' then date_trunc('week',s.created_at at time zone z.timezone)::date::text
    when grouping='product' then s.product_version_id::text else private.p07_person_root(p_org,s.person_id)::text end bucket
   from core.sales s join core.centers z on z.org_id=s.org_id and z.id=s.center_id
   where s.org_id=p_org and s.center_id=any(centers) and s.created_at>=lo and s.created_at<hi
   and (r#>>'{filters,state}' is null or s.state=r#>>'{filters,state}')
   and (r#>>'{filters,currency}' is null or s.currency=r#>>'{filters,currency}')
   and (coalesce(jsonb_array_length(r#>'{filters,person_ids}'),0)=0 or exists(select 1 from jsonb_array_elements_text(r#>'{filters,person_ids}') p where private.p07_same_person(p_org,s.person_id,p.value::uuid)))
  ),groups as(select center_id,currency,bucket,count(*) n,sum(net_minor)::numeric amount from facts group by center_id,currency,bucket)
  select (row('gross_sales:'||bucket,g.center_id,case when grouping='person' then bucket::uuid end,currency,n,amount::text,
   null,null,null,null,case when grouping='week' then bucket end,case when grouping='product' then bucket::uuid end,
   case when grouping='product' then (select published_name from core.product_versions where org_id=p_org and id=bucket::uuid) end,
   case when grouping='person' then (select display_name from core.people where org_id=p_org and id=bucket::uuid) end,
   null,null)::private.report_page_row).* from groups g;
 elsif kind='session_metrics' then
  return query
  with sessions as (
   select s.*,coalesce(c.name,d.name) name,(select count(*) from core.reservations v where v.org_id=p_org and v.session_id=s.id and v.state in ('active','completed')) registered
   from core.sessions s left join core.classes c on c.org_id=s.org_id and c.id=s.class_id left join core.disciplines d on d.org_id=s.org_id and d.id=s.discipline_id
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
end$$;

-- Total records are separate from detail rows, their page offsets and their cursor fingerprint.
create function private.report_rows_ordered(r jsonb,org uuid,centers uuid[],include_totals boolean)
returns table(fact private.report_page_row,row_no bigint,is_total boolean)
language sql stable security invoker set search_path='' as $$
 with facts as (
  select f fact,false is_total from private.report_page_facts(r,org,centers) f
  where not (include_totals and r->>'report' is not distinct from 'collection_breakdown')
  union all
  select b.fact,b.is_total from private.report_collection_breakdown(r,org,centers,true) b
  where include_totals and r->>'report'='collection_breakdown'
 )
 select f.fact,row_number() over (
  partition by f.is_total
  order by case when coalesce(r->>'report_order','group_key_asc')='group_key_asc' then (f.fact).metric end,
   case when r->>'report_order'='group_key_desc' then (f.fact).metric end desc,
   (f.fact).center_id::text,(f.fact).person_id::text,(f.fact).currency,(f.fact).session_id::text,
   (f.fact).product_version_id::text,(f.fact).period_start
 ),f.is_total
 from facts f
$$;

create or replace function private.report_rows_ordered(r jsonb,org uuid,centers uuid[])
returns table(fact private.report_page_row,row_no bigint)
language sql stable security invoker set search_path='' as $$
 select x.fact,x.row_no from private.report_rows_ordered(r,org,centers,false) x
$$;

create or replace function private.report_read_page(r jsonb,org uuid,centers uuid[],account uuid,as_of timestamptz) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
 kind text:=r->>'report';
 bounds private.offset_page_cursor:=private.offset_page_bounds(r->'page',
  md5(jsonb_build_object('actor',account,'request',r-'page'-'request_id')::text));
 result jsonb;
begin
 with facts as materialized (
  select * from private.report_rows_ordered(r,org,centers,true)
 ), ordered as (
  select fact,row_no from facts where not is_total
 ), size as (select count(*) n from ordered),
 selected as (
  select * from ordered order by row_no limit bounds.page_limit offset bounds.page_offset
 ), totals as (
  select (x.fact).metric metric,(x.fact).currency currency,sum((x.fact).n)::bigint n,
   sum((x.fact).amount_minor::numeric)::text amount,
   case when kind='session_metrics' then sum((x.fact).basis_count)::bigint end basis
  from ordered x where kind is distinct from 'collection_breakdown'
  group by (x.fact).metric,(x.fact).currency
  union all
  select (x.fact).metric,(x.fact).currency,(x.fact).n,(x.fact).amount_minor,null::bigint
  from facts x where x.is_total
 )
 select jsonb_build_object(
  'rows',private.work_report_columns_page(private.offset_page_result(
   (select coalesce(jsonb_agg(private.report_row_view(kind,x.fact) order by x.row_no),'[]') from selected x),
   bounds,size.n,
   case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
    (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.fact)),
     ''::bytea order by x.row_no),''::bytea)),'hex') from ordered x)
   end,
   case when bounds.legacy and bounds.page_offset<=size.n then
    (select md5(coalesce(jsonb_agg(private.report_row_view(kind,x.fact) order by x.row_no),'[]')::text) from ordered x)
   end,as_of),r->'columns'),
  'totals',(select coalesce(jsonb_agg(
   jsonb_build_object('group_key',t.metric,'currency',t.currency,'count',t.n,'amount_minor',t.amount)
   || case when kind='session_metrics' then jsonb_build_object('basis_count',t.basis,
         'ratio_bps',case when t.basis>0 then floor(t.n*10000::numeric/t.basis)::bigint end)
       else '{}'::jsonb end
   order by t.metric,t.currency),'[]') from totals t)
 ) into result from size;
 return result;
end$$;

CREATE OR REPLACE FUNCTION private.p06_report(op text, r jsonb, org uuid, center uuid, actor uuid, account uuid, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare centers uuid[];source private.p06_jobs;page_result jsonb;totals jsonb;data jsonb;j core.report_jobs;f core.files;cfg private.p06_configuration;jid uuid:=private.new_id(ids,2);asof timestamptz:=clock_timestamp();
begin
 if op='report_export_start_v1' and r ? 'retry_job_id' then
  source:=private.p06_report_retry_source((r->>'retry_job_id')::uuid,org,center,actor,account);
  perform 1 from core.report_jobs where id=source.job_id for update;
  if exists(select 1 from private.p06_jobs where report_retry_of=source.job_id) then perform private.fail('VERSION_CONFLICT');end if;
  center:=source.center_id;
  r:=source.request||jsonb_build_object('request_id',r->'request_id','operation_key',r->'operation_key');
 end if;
 if op in ('report_get_v1','report_export_start_v1') then centers:=private.p06_report_scope(r,org,center,actor,op='report_export_start_v1');end if;
 if op='report_get_v1' then
  if coalesce((r->>'include_crm_funnel')::bool,false) and r->>'report'<>'crm_conversion' then perform private.fail('VALIDATION_FAILED');end if;
  page_result:=private.report_read_page(r,org,centers,account,asof);
  data:=jsonb_build_object('columns',coalesce(r->'columns','["group_key","center_id","person_id","currency","count","amount_minor","credits","basis_count","ratio_bps","subscriber_number"]'::jsonb),
   'report_kind',r->'report','as_of',asof,'filters',r->'filters')||page_result;
  jid:=org;
  if coalesce((r->>'include_crm_funnel')::bool,false) then
   data:=data||jsonb_build_object('crm_funnel',private.crm_report_funnel(r,org,centers));
  end if;
  if r->>'report'='instructor_balances' then
   totals:=coalesce((select jsonb_agg(x) from jsonb_array_elements(page_result->'totals') x where x->>'group_key'<>'closed_sessions'),'[]')||jsonb_build_array(jsonb_build_object('group_key','closed_sessions','currency',null,'amount_minor',null,'count',
    (select count(distinct e.session_id) from core.earnings e join core.sessions s on s.org_id=e.org_id and s.id=e.session_id
     where e.org_id=org and e.center_id=any(centers) and e.previous_id is null and s.attendance_state='closed'
     and e.created_at>=(r#>>'{filters,interval,starts_at}')::timestamptz and e.created_at<(r#>>'{filters,interval,ends_at}')::timestamptz
     and (r#>>'{filters,currency}' is null or e.currency=r#>>'{filters,currency}')
     and (coalesce(jsonb_array_length(r#>'{filters,person_ids}'),0)=0 or exists(select 1 from jsonb_array_elements_text(r#>'{filters,person_ids}') p where private.p07_same_person(org,e.person_id,p.value::uuid))))));
   data:=jsonb_set(data,'{totals}',totals);
  end if;
 elsif op='report_export_start_v1' then
  return private.p06_enqueue_report(r,org,center,actor,account,jid,centers,source.job_id);
 elsif op='report_file_get_v1' then
  select * into j from core.report_jobs where org_id=org and id=(r->>'job_id')::uuid and requester_account_id=account;
  if j.id is null then perform private.fail('NOT_FOUND');end if;
  select * into f from core.files where org_id=org and id=j.file_id and purpose='export';
  if j.state<>'succeeded' or f.id is null then perform private.fail('OPERATION_IN_PROGRESS');end if;
  if j.expires_at<=clock_timestamp() or f.expires_at<=clock_timestamp() then perform private.fail('OPERATION_RESULT_EXPIRED');end if;
  if aux->>'phase'='p06_download' then select jsonb_build_object('_internal_download',jsonb_build_object('body',encode(body,'base64'),'mime','text/csv','filename','report-'||j.id::text||'.csv')) into data from private.p06_export_files where file_id=f.id and job_id=j.id;return data;end if;
  data:=jsonb_build_object('file_id',f.id,'download_path','/functions/v1/backend-v1/report_file_get_v1?download=csv','expires_at',f.expires_at);jid:=j.id;
 else perform private.fail('NOT_FOUND');end if;
 return jsonb_build_object('data',data,'primary_id',jid,'subject',case when op='report_get_v1' then 'organizations' else 'report_jobs' end);
end$function$;

revoke all on function private.report_collection_breakdown(jsonb,uuid,uuid[],boolean),
 private.report_rows_ordered(jsonb,uuid,uuid[],boolean) from public,anon,authenticated;
grant execute on function private.report_collection_breakdown(jsonb,uuid,uuid[],boolean),
 private.report_rows_ordered(jsonb,uuid,uuid[],boolean) to service_role;

commit;
