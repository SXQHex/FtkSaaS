begin;
-- Keep all edits to already deployed functions conditional on the reviewed source.
create function pg_temp.edit_report_detail(fn regprocedure, prior text, replacement text)
returns void language plpgsql set search_path='' as $$
declare src text:=pg_get_functiondef(fn);
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %: %',fn,left(prior,70);end if;
 execute replace(src,prior,replacement);
end$$;
-- Detail is opt-in. The same scope gate runs at read, enqueue, build, retry, listing and download.
create function private.report_detail_columns(detail text) returns jsonb
language sql immutable security invoker set search_path='' as $$
 select case detail
  when 'attendance' then '["group_key","center_id","session_id","session_name","discipline_id","class_id","count","basis_count","ratio_bps"]'::jsonb
  when 'instructors' then '["group_key","center_id","person_id","display_name","currency","session_count","count","amount_minor"]'::jsonb
  when 'sales_occupancy' then '["group_key","center_id","period_start","currency","count","amount_minor","basis_count","ratio_bps"]'::jsonb
  when 'weekly_sales' then '["group_key","center_id","period_start","currency","count","amount_minor"]'::jsonb
  when 'debtors' then '["center_id","person_id","display_name","subscriber_number","currency","amount_minor","due_at","last_payment_at","credits","timed_count"]'::jsonb
 end
$$;

select pg_temp.edit_report_detail('private.p06_report_scope(jsonb,uuid,uuid,uuid,boolean)',
 $old$ financial boolean := kind in$old$,
 $new$ detail text:=r#>>'{filters,detail}';
 financial boolean := coalesce(detail='instructors',false) or kind in$new$);
select pg_temp.edit_report_detail('private.p06_report_scope(jsonb,uuid,uuid,uuid,boolean)',
 $old$ organization_reader:=private.is_org_reader(org,actor);$old$,
 $new$ if detail is not null then
  if kind is distinct from (case detail when 'attendance' then 'session_metrics' when 'instructors' then 'session_metrics'
    when 'weekly_sales' then 'sales' when 'sales_occupancy' then 'sales' when 'debtors' then 'collections_debts' end)
   or r#>>'{filters,state}' is not null
   or (r#>>'{filters,breakdown}' is not null and (detail not in ('weekly_sales','sales_occupancy') or r#>>'{filters,breakdown}'<>'week'))
   or (detail='sales_occupancy' and coalesce(jsonb_array_length(r#>'{filters,person_ids}'),0)>0)
   or coalesce(r->>'group_by','person')<>'person'
   or exists(select from jsonb_array_elements_text(r->'columns') k
     where not (private.report_detail_columns(detail)?k or k='group_key' or (detail='debtors' and k='count')))
  then perform private.fail('VALIDATION_FAILED');end if;
  if (detail in ('weekly_sales','sales_occupancy') and not plan_features @> array['F29'])
   or (detail='instructors' and not plan_features @> array['F20']) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 elsif exists(select from jsonb_array_elements_text(r->'columns') k
   where k in ('discipline_id','class_id','due_at','last_payment_at','timed_count','session_count')) then
  perform private.fail('VALIDATION_FAILED');
 end if;
 organization_reader:=private.is_org_reader(org,actor);$new$);
select pg_temp.edit_report_detail('private.p06_report_scope(jsonb,uuid,uuid,uuid,boolean)',
 $old$if not private.p06_granted(org,actor,scoped_center,'report.read')$old$,
 $new$if detail='debtors' or not private.p06_granted(org,actor,scoped_center,'report.read')$new$);
-- One fact per reservation. A closure repeats the same participant list for every instructor.
-- Only the latest revision and one copy of the price snapshot can contribute.
create function private.report_lesson_details(r jsonb, org uuid, centers uuid[], actor uuid)
returns setof jsonb language sql stable security invoker set search_path='' as $$
 with sessions as (
  select s.id,s.center_id,s.class_id,s.discipline_id,coalesce(c.name,d.name) title,
   cl.earnings_snapshot snapshot
  from core.sessions s
  left join core.classes c on c.org_id=s.org_id and c.id=s.class_id
  join core.disciplines d on d.org_id=s.org_id and d.id=s.discipline_id
  left join lateral (
   select h.earnings_snapshot from core.attendance_closures h
   where h.org_id=s.org_id and h.session_id=s.id order by h.revision desc limit 1
  ) cl on true
  where s.org_id=org and s.center_id=any(centers) and s.attendance_state='closed' and s.state<>'cancelled'
   and s.starts_at>=(r#>>'{filters,interval,starts_at}')::timestamptz
   and s.starts_at<(r#>>'{filters,interval,ends_at}')::timestamptz
 ), scoped as (
  select s.*,t.teachers from sessions s
  cross join lateral (
   select array_agg(distinct private.p07_person_root(org,(x->>'person_id')::uuid)) teachers
   from jsonb_array_elements(s.snapshot) x where x->>'performed'='true'
  ) t
  where coalesce(jsonb_array_length(r#>'{filters,person_ids}'),0)=0 or exists(
   select from jsonb_array_elements_text(r#>'{filters,person_ids}') p
   where case when r#>>'{filters,detail}'='instructors' then private.p07_person_root(org,p.value::uuid)=any(t.teachers)
    else exists(select from core.session_assignments a where a.org_id=org and a.session_id=s.id
      and a.state='active' and private.p07_same_person(org,a.person_id,p.value::uuid)) end
  )
 ), facts as (
  select s.id,s.center_id,s.class_id,s.discipline_id,s.title,s.teachers,v.id reservation_id,a.result,
   coalesce(p.currency,v.negative_basis_currency,sl.currency) currency,
   case when p.trial then 0 when p.unit_minor>=0 and p.quantity>0 then round(p.unit_minor*p.quantity) end price
  from scoped s
  left join core.reservations v on v.org_id=org and v.session_id=s.id and v.state in ('active','completed')
  left join core.attendance_entries a on a.org_id=org and a.reservation_id=v.id
  left join core.sales sl on sl.org_id=org and sl.id=v.source_sale_id
  left join lateral jsonb_to_recordset(s.snapshot#>'{0,participants}')
   p(reservation_id uuid,unit_minor numeric,quantity numeric,trial boolean,currency text) on p.reservation_id=v.id
  where r#>>'{filters,currency}' is null or coalesce(p.currency,v.negative_basis_currency,sl.currency)=r#>>'{filters,currency}'
 ), attendance as (
  select id,center_id,class_id,discipline_id,title,count(*) filter(where result='attended') n,count(reservation_id) basis
  from facts where r#>>'{filters,detail}'='attendance' group by id,center_id,class_id,discipline_id,title
 ), attributed as (
  select id,center_id,currency,price,
   case when cardinality(teachers)=1 and price is not null and currency is not null then teachers[1] end pid
  from facts where r#>>'{filters,detail}'='instructors' and result='attended'
 ), grouped as (
  select center_id,currency,pid,count(distinct id) sessions,count(*) n,sum(price)::text amount,
   case when price is null or currency is null then 'unpriced' when pid is null then 'unallocated' else 'instructor_revenue' end metric
  from attributed group by center_id,currency,pid,metric
 )
 select jsonb_build_object('group_key','attendance','center_id',center_id,'session_id',id,'session_name',title,
  'discipline_id',discipline_id,'class_id',class_id,'count',n,'basis_count',basis,'ratio_bps',floor(n*10000::numeric/nullif(basis,0)))
 from attendance
 union all
 select jsonb_build_object('group_key',metric,'center_id',center_id,'person_id',pid,
  'display_name',case when pid is not null then private.directory_person_name(org,center_id,actor,pid) end,
  'currency',currency,'count',n,'session_count',sessions,'amount_minor',case when metric<>'unpriced' then amount end)
 from grouped
$$;

create function private.report_detail_rows(r jsonb, org uuid, centers uuid[], actor uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 detail text:=r#>>'{filters,detail}';
 lo timestamptz:=(r#>>'{filters,interval,starts_at}')::timestamptz;
 hi timestamptz:=(r#>>'{filters,interval,ends_at}')::timestamptz;
 cur text:=r#>>'{filters,currency}';
 members uuid[];
 items jsonb;
begin
 if coalesce(jsonb_array_length(r#>'{filters,person_ids}'),0)>0 then
  select array_agg(distinct m.id) into members from jsonb_array_elements_text(r#>'{filters,person_ids}') requested
  cross join lateral unnest(private.p07_person_members(org,requested.value::uuid)) m(id);
  members:=coalesce(members,'{}'::uuid[]);
 end if;
 if detail in ('attendance','instructors') then
  select jsonb_agg(x) into items from private.report_lesson_details(r,org,centers,actor) x;
 elsif detail in ('weekly_sales','sales_occupancy') then
  with events as (
   select e.center_id,e.currency,date_trunc('week',e.created_at at time zone z.timezone)::date week_start,
    count(*) n,sum(case when e.package_sale_id is not null or exists(
     select from core.entitlement_allocations a where a.org_id=org and a.event_registration_id=e.id
    ) then 0 else e.amount_minor end) amount
   from core.event_registrations e join core.centers z on z.org_id=e.org_id and z.id=e.center_id
   join core.events b on b.org_id=e.org_id and b.id=e.event_id and b.state<>'cancelled'
   where e.org_id=org and e.center_id=any(centers) and e.created_at>=lo and e.created_at<hi
    and e.state in ('active','completed') and (cur is null or e.currency=cur) and (members is null or e.person_id=any(members))
   group by e.center_id,e.currency,week_start
  ), occupancy as (
   -- Capacity is physical. Report it once per center/week even when there are multiple currencies.
   select s.center_id,date_trunc('week',s.starts_at at time zone z.timezone)::date week_start,
    sum(coalesce(b.active_count+b.completed_count,0)) n,sum(s.nominal) basis
   from core.sessions s join core.centers z on z.org_id=s.org_id and z.id=s.center_id
   left join private.session_booking_counts b on b.org_id=s.org_id and b.session_id=s.id
   where detail='sales_occupancy' and s.org_id=org and s.center_id=any(centers)
    and s.starts_at>=lo and s.starts_at<hi and s.state<>'cancelled'
   group by s.center_id,week_start
  ), facts as (
   select 'package_sales' metric,f.center_id,f.currency,f.period_start,f.n,f.amount_minor,null::numeric basis
   from private.report_discovery_facts(r,org,centers) f
   union all select 'event_registrations',center_id,currency,week_start::text,n,amount::text,null from events
   union all select 'occupancy',center_id,null,week_start::text,n,null,basis from occupancy
  )
  select jsonb_agg(jsonb_build_object('group_key',metric,'center_id',center_id,'currency',currency,
    'period_start',period_start,'count',n,'amount_minor',amount_minor,'basis_count',basis,'ratio_bps',floor(n*10000::numeric/nullif(basis,0)))) into items from facts;
 elsif detail='debtors' then
  -- Roll up outstanding debts before looking up payments and currently usable entitlements.
  with balances as (
   select d.center_id,d.currency,private.p07_person_root(org,d.person_id) pid,
    min(d.due_at) due_at,count(*) n,sum(d.remaining_minor) amount
   from private.debt_balance_facts d
   where d.org_id=org and d.center_id=any(centers) and d.due_at>=lo and d.due_at<hi and d.remaining_minor>0
    and (cur is null or d.currency=cur) and (members is null or d.person_id=any(members))
   group by d.center_id,d.currency,pid
  )
  select jsonb_agg(jsonb_build_object('group_key','debtors','center_id',b.center_id,'person_id',b.pid,
   'display_name',private.directory_person_name(org,b.center_id,actor,b.pid),'subscriber_number',private.subscriber_number(org,b.pid),
   'currency',b.currency,'count',b.n,'amount_minor',b.amount::text,'due_at',b.due_at,'last_payment_at',cash.latest,
   'credits',rights.credits,'timed_count',rights.timed)) into items
  from balances b
  cross join lateral (
   select max(c.occurred_at) latest from core.cash_movements c
   where c.org_id=org and c.center_id=b.center_id and c.currency=b.currency and c.kind='collection' and c.previous_id is null
    and c.person_id=any(private.p07_person_members(org,b.pid)) and private.p03_cash_net(org,c.id)>0
  ) cash
  cross join lateral (
   select coalesce(sum(greatest(0,private.credit_available(org,s.id))) filter(where p.kind='credits'),0) credits,
    count(*) filter(where p.kind='timed') timed
   from core.sales s join core.product_versions p on p.org_id=s.org_id and p.id=s.product_version_id
   where s.org_id=org and s.center_id=b.center_id and s.currency=b.currency
    and s.person_id=any(private.p07_person_members(org,b.pid)) and private.sale_active_at(s,statement_timestamp())
  ) rights;
 else perform private.fail('VALIDATION_FAILED');end if;
 return (select coalesce(jsonb_agg(x order by
  case when r->>'report_order'='group_key_desc' then x->>'group_key' end desc,
  x->>'group_key',x->>'center_id',case when detail='debtors' then (x->>'amount_minor')::numeric end desc,x->>'period_start',x->>'currency',x->>'person_id',x->>'session_id'),'[]')
  from jsonb_array_elements(items) x);
end$$;
create function private.report_detail_page(r jsonb, org uuid, centers uuid[], actor uuid, account uuid, asof timestamptz)
returns jsonb language sql stable security invoker set search_path='' as $$
 with data as materialized (select private.report_detail_rows(r,org,centers,actor) items),
 totals as (
  select x->>'group_key' metric,x->>'currency' currency,sum((x->>'count')::bigint) n,
   sum((x->>'basis_count')::bigint) basis,sum((x->>'amount_minor')::numeric)::text amount
  from data cross join lateral jsonb_array_elements(items) x group by metric,currency
 )
 select jsonb_build_object('rows',private.work_report_columns_page(private.p06_page(items,r->'page',
   md5(jsonb_build_object('actor',account,'request',r-'page'-'request_id')::text),asof),r->'columns'),
  'totals',(select coalesce(jsonb_agg(jsonb_build_object('group_key',metric,'currency',currency,
    'count',n,'basis_count',basis,'ratio_bps',floor(n*10000/nullif(basis,0)),'amount_minor',amount)
    order by metric,currency),'[]') from totals))
 from data
$$;

select pg_temp.edit_report_detail('private.p06_report(text,jsonb,uuid,uuid,uuid,uuid,uuid[],jsonb)',
 $old$ if op='report_get_v1' then$old$,
 $new$ if op='report_get_v1' and r#>>'{filters,detail}' is not null and not r?'columns' then
  r:=r||jsonb_build_object('columns',private.report_detail_columns(r#>>'{filters,detail}'));
 end if;
 if op='report_get_v1' then$new$);
select pg_temp.edit_report_detail('private.p06_report(text,jsonb,uuid,uuid,uuid,uuid,uuid[],jsonb)',
 $old$page_result:=private.report_read_page(r,org,centers,account,asof);$old$,
 $new$page_result:=case when r#>>'{filters,detail}' is not null then private.report_detail_page(r,org,centers,actor,account,asof)
   else private.report_read_page(r,org,centers,account,asof) end;$new$);

-- New requests enqueue directly. Retries enter the same function via p06_report.
select pg_temp.edit_report_detail('private.p06_enqueue_report(jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],uuid)',
 $old$ insert into core.report_jobs$old$,
 $new$ if r#>>'{filters,detail}' is not null and not r?'columns' then
  r:=r||jsonb_build_object('columns',private.report_detail_columns(r#>>'{filters,detail}'));
 end if;
 insert into core.report_jobs$new$);

select pg_temp.edit_report_detail('private.p06_worker_execute(text,jsonb,uuid[])',
 $old$rows:=private.p06_report_rows(c.request,org,centers);$old$,
 $new$rows:=case when c.request#>>'{filters,detail}' is not null then private.report_detail_rows(c.request,org,centers,c.person_id)
    else private.p06_report_rows(c.request,org,centers) end;$new$);
select pg_temp.edit_report_detail('private.work_report_csv(jsonb,jsonb,bigint)',
 $old$'session_id','session_name'$old$,
 $new$'session_id','session_name','discipline_id','class_id','due_at','last_payment_at','timed_count','session_count'$new$);

-- Expose only the deletion timestamp to job readers. Purge manifests remain private.
alter table private.p06_jobs add column report_purged_at timestamptz;
update private.p06_jobs j set report_purged_at=p.purged_at
from private.p06_export_purges p join core.report_jobs q on q.id=p.job_id and q.file_id=p.file_id
where j.org_id=q.org_id and j.job_id=p.job_id and j.account_id=p.account_id and j.operation='report_build_v1';

select pg_temp.edit_report_detail('private.p06_export_purge(uuid,text,uuid)',
 $old$return (info->>'removed_bytes')::bigint;$old$,
 $new$update private.p06_jobs j set report_purged_at=p.purged_at from private.p06_export_purges p
 where p.file_id=fid and p.job_id=j.job_id and p.account_id=j.account_id and j.operation='report_build_v1';
 return (info->>'removed_bytes')::bigint;$new$);

select pg_temp.edit_report_detail('private.tracking_job_result(private.p06_jobs,text,uuid)',
 $old$return jsonb_strip_nulls(jsonb_build_object('retry_mode',retry_mode,'import_result',summary));$old$,
 $new$if c.operation='report_build_v1' then
  return (select jsonb_build_object('retry_mode',retry_mode,'report_file',jsonb_build_object(
   'report_kind',j.report_kind,'detail',j.filters->'detail','interval',j.filters->'interval','currency',j.filters->'currency',
   'ready_at',f.created_at,'expires_at',least(j.expires_at,f.expires_at),'deleted_at',c.report_purged_at,
   'filename',case when f.id is not null then 'report-'||j.id::text||'.csv' end,
   'exported_rows',case when queue_state='succeeded' then c.progress_count end,
   'skipped_rows',case when queue_state='succeeded' then c.total_count-c.progress_count end))
   from core.report_jobs j left join core.files f on f.org_id=j.org_id and f.id=j.file_id and f.purpose='export'
   where j.org_id=c.org_id and j.id=c.job_id and j.requester_account_id=c.account_id);
 end if;
 return jsonb_strip_nulls(jsonb_build_object('retry_mode',retry_mode,'import_result',summary));$new$);

revoke all on function private.report_detail_columns(text),private.report_lesson_details(jsonb,uuid,uuid[],uuid),
 private.report_detail_rows(jsonb,uuid,uuid[],uuid),private.report_detail_page(jsonb,uuid,uuid[],uuid,uuid,timestamptz)
 from public,anon,authenticated;
grant execute on function private.report_detail_columns(text),private.report_lesson_details(jsonb,uuid,uuid[],uuid),
 private.report_detail_rows(jsonb,uuid,uuid[],uuid),private.report_detail_page(jsonb,uuid,uuid[],uuid,uuid,timestamptz)
 to service_role;
notify pgrst,'reload schema';
commit;
