begin;

alter table core.waitlist_entries add column resolved_at timestamptz;
alter table core.seat_offers add column resolved_at timestamptz;
alter table private.p01_jobs add column offer_eligibility_observed text;

create index p01_offer_jobs_by_session on private.p01_jobs(org_id,target_id,job_id)
 where operation='seat_offer_issue_v1';

-- Capture the actual terminal transition after its locks have been acquired.
-- Existing terminal rows retain an unknown resolution time.
create function private.capture_waitlist_resolution() returns trigger
language plpgsql security invoker set search_path='' as $function$
begin
 if new.state in ('converted','left','closed','accepted','rejected','expired','withdrawn') then
  new.resolved_at:=clock_timestamp();
 end if;
 return new;
end
$function$;

create trigger waitlist_resolution before update of state on core.waitlist_entries
 for each row when (new.state is distinct from old.state) execute function private.capture_waitlist_resolution();
create trigger seat_offer_resolution before update of state on core.seat_offers
 for each row when (new.state is distinct from old.state) execute function private.capture_waitlist_resolution();

CREATE OR REPLACE FUNCTION private.booking_sale_summary(org uuid, center uuid, actor uuid, target uuid, source_sale uuid, include_ledger boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.sales;p core.product_versions;a core.entitlement_accounts;summary jsonb;
 stamp timestamptz:=statement_timestamp();request jsonb;empty jsonb:=jsonb_build_object('as_of',stamp);
begin
 request:=jsonb_build_object('org_id',org,'center_id',center,'person_id',target);
 if not (private.p07_same_person(org,actor,target) or private.is_org_reader(org,actor)
  or (private.is_manager(org,actor,center) and private.person_operational_access(org,actor,center,target))) then return empty||'{"status":"restricted"}'::jsonb;end if;
 if not private.member_summary_enabled(org,array['entitlements_get_v1'],request) then return empty||'{"status":"not_enabled"}'::jsonb;end if;
 if source_sale is null then return empty||'{"status":"unassigned"}'::jsonb;end if;
 select x.* into s from core.sales x where x.org_id=org and x.id=source_sale and private.p07_same_person(org,x.person_id,target);
 if s.id is null then perform private.fail('INTEGRITY_VIOLATION');end if;
 if not private.center_accessible(org,s.center_id) or not (private.p07_same_person(org,actor,s.person_id) or private.is_org_reader(org,actor)
  or (private.is_manager(org,actor,s.center_id) and private.person_operational_access(org,actor,s.center_id,s.person_id))) then return empty||'{"status":"restricted"}'::jsonb;end if;
 select x.* into p from core.product_versions x where x.org_id=org and x.id=s.product_version_id;
 select x.* into a from core.entitlement_accounts x where x.org_id=org and x.sale_id=s.id;
 if p.id is null or a.id is null then perform private.fail('INTEGRITY_VIOLATION');end if;
 if p.kind='timed' then
  begin perform private.require_feature(org,'F16');exception when sqlstate 'P0001' then
   if sqlerrm='PLAN_FEATURE_UNAVAILABLE' then return empty||'{"status":"not_enabled"}'::jsonb;end if;raise;
  end;
 end if;
 if not private.member_summary_enabled(org,array['entitlements_get_v1'],request||jsonb_build_object('center_id',s.center_id)) then return empty||'{"status":"not_enabled"}'::jsonb;end if;
 summary:=empty||jsonb_build_object('status','available','product_version_id',p.id,'product_name',p.published_name,
  'kind',p.kind,'available_credits',case when p.kind='credits' then
   case when s.state<>'active' or a.state<>'active' then '0' else greatest(0,private.credit_available(org,s.id))::text end end);
 if not include_ledger then return summary;end if;
 return summary||jsonb_build_object('source_sale_id',s.id,'booking_mode',p.booking_mode,'sale_state',s.state,'state',a.state,
  'start_date',s.start_date,'end_date',s.end_date,'timezone',s.timezone,'sale_version',s.version,
  'reserved',coalesce((select sum(x.quantity) from core.entitlement_allocations x where x.org_id=org and x.sale_id=s.id and x.state='reserved'),0)::text,
  'consumed',coalesce((select sum(private.credit_effect(x)*-1) from core.entitlement_movements x where x.org_id=org and x.sale_id=s.id and x.kind in ('consume','reverse')),0)::text);
end$function$;

CREATE OR REPLACE FUNCTION private.reservation_source_summary(org uuid, center uuid, actor uuid, reservation uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare v core.reservations;
begin
 select x.* into v from core.reservations x where x.org_id=org and x.center_id=center and x.id=reservation;
 if v.id is null then perform private.fail('NOT_FOUND');end if;
 return private.booking_sale_summary(org,center,actor,v.person_id,v.source_sale_id,true);
end
$function$;

-- Read the same reservation checks for an existing waiting request. Capacity
-- is checked separately by the offer worker under the session lock.
do $migration$
declare
 d text:=pg_get_functiondef('private.process_session_reservation'::regproc);
 session_read text:=' select * into s from core.sessions x where x.org_id=org and x.center_id=center and x.id=(r->>''session_id'')::uuid';
begin
 if cardinality(string_to_array(d,' if check_only then
  -- A waitlist request'))<>2 or cardinality(string_to_array(d,' else
  capacity_delta :='))<>2 then
  raise exception 'Unexpected reservation qualification definition';
 end if;
 d:=replace(d,' if check_only then
  -- A waitlist request',' if operation=''waitlist_join_v1'' then
  -- A waitlist request');
 d:=replace(d,' else
  capacity_delta :=',' elsif not check_only then
  capacity_delta :=');
 if cardinality(string_to_array(d,session_read||' for update;'))<>2 then
  raise exception 'Unexpected session lock definition';
 end if;
 -- Admission already holds the session. Directory and worker discovery reads
 -- must never wait for a reservation writer before the worker claims its job.
 execute replace(d,session_read||' for update;',
  ' if check_only then'||chr(10)||session_read||';'||chr(10)||' else'||chr(10)||session_read||
  ' for update;'||chr(10)||' end if;');
end
$migration$;

create function private.waitlist_reservation_assessment(w core.waitlist_entries,s core.sessions) returns jsonb
language plpgsql security invoker set search_path='' as $function$
begin
 perform private.p01_wait_window(w.org_id,s);
 if not private.p01_wait_eligible(w.org_id,s,w.person_id) then
  return jsonb_build_object('block_reason','OFFER_UNAVAILABLE');
 end if;
 return private.process_session_reservation('reservation_create_v1',jsonb_build_object(
  'session_id',s.id,'person_id',w.person_id,'mode','flexible','booking_category',w.booking_category),
  w.org_id,w.center_id,w.person_id,false,null,null,null,null,true);
exception when sqlstate 'P0001' then
 if sqlerrm in ('OFFER_UNAVAILABLE','POLICY_NOT_CONFIGURED','FORBIDDEN','PLAN_FEATURE_UNAVAILABLE',
  'OPEN_OPERATIONS_EXIST','ASSISTANT_PARTICIPANT_CONFLICT','RESERVATION_EXISTS','CLASS_ACCESS_DENIED',
  'DEBT_BOOKING_BLOCKED','ENTITLEMENT_UNAVAILABLE','CREDIT_LIMIT_EXCEEDED','DOCUMENT_REQUIRED',
  'RESOURCE_CONFLICT','NOT_FOUND','INVALID_STATE_TRANSITION') then
  return jsonb_build_object('block_reason',sqlerrm);
 end if;
 raise;
end
$function$;

create function private.waitlist_offer_assessments(s core.sessions) returns jsonb
language sql security invoker set search_path='' as $function$
 select coalesce(jsonb_object_agg(w.id::text,coalesce(private.waitlist_reservation_assessment(w,s)->>'block_reason','ready')),'{}'::jsonb)
 from core.waitlist_entries w where w.org_id=s.org_id and w.session_id=s.id and w.state='waiting'
$function$;

create function private.waitlist_booking_summary(w core.waitlist_entries,s core.sessions,actor uuid) returns jsonb
language plpgsql security invoker set search_path='' as $function$
declare
 assessment jsonb:=private.waitlist_reservation_assessment(w,s);
 source jsonb:=case when assessment ? 'block_reason' then w.reservation_source_at_join else assessment end;
 sale_id uuid:=(source->>'sale_id')::uuid;
 result jsonb;
 blocker text:=assessment->>'block_reason';
begin
 -- An erased or missing historical sale is an unknown source, never an ID leak.
 if sale_id is not null and not exists(select 1 from core.sales sale where sale.org_id=w.org_id
  and sale.id=sale_id and private.p07_same_person(w.org_id,sale.person_id,w.person_id)) then sale_id:=null;end if;
 result:=private.booking_sale_summary(w.org_id,w.center_id,actor,w.person_id,sale_id,false);
 if result->>'status'='unassigned' and source->>'kind'='negative_credit' then
  result:=result||jsonb_build_object('status','negative_credit');
 end if;
 if w.state='waiting' and (select p.minutes is null from private.wait_offer_minutes(w.org_id,w.center_id,statement_timestamp()) p) then
  blocker:='POLICY_NOT_CONFIGURED';
 end if;
 if result->>'status' in ('restricted','not_enabled') and blocker is not null then
  blocker:='OFFER_UNAVAILABLE';
 end if;
 return result||jsonb_build_object('offer_block_reason',blocker);
end
$function$;

create or replace function private.session_waitlist_directory(r jsonb,org uuid,center uuid,actor uuid,account uuid) returns jsonb
language plpgsql security invoker set search_path='' as $function$
#variable_conflict use_column
declare
 selector jsonb:=r#>'{selector,key}';
 session_row core.sessions;
 requested_session uuid:=(selector->>'session_id')::uuid;
 view_name text:=selector->>'view';
 status_filter text:=coalesce(selector->>'status','all');
 sort_order text:=case when view_name='results' then 'created_at_desc' else 'created_at_asc' end;
 lim integer:=coalesce((r#>>'{page,limit}')::integer,50);
 fingerprint text;
 cursor_value jsonb;
 last_at timestamptz;
 last_id uuid;
 items jsonb;
 token text;
 stamp timestamptz:=statement_timestamp();
begin
 if center is null or not private.center_accessible(org,center) then perform private.fail('NOT_FOUND');end if;
 if not (private.is_manager(org,actor,center) or private.staff_grant(org,actor,center,'reservation.write')) then
  perform private.fail('FORBIDDEN');
 end if;
 perform private.require_feature(org,'F12');
 select s.* into session_row from core.sessions s where s.org_id=org and s.center_id=center
  and s.id=requested_session and private.session_readable(org,actor,s.id);
 if not found then perform private.fail('NOT_FOUND');end if;
 if not private.member_summary_enabled(org,array['reservation_list_v1','session_get_v1'],
  jsonb_build_object('org_id',org,'center_id',center,'session_id',requested_session)) then
  perform private.fail('PLAN_FEATURE_UNAVAILABLE');
 end if;
 if r#>>'{selector,operation}' is distinct from r->>'operation' or view_name not in ('entries','offers','results')
  or lim<1 or lim>200 or coalesce(r#>>'{page,sort}',sort_order)<>sort_order
  or not status_filter=any(case view_name when 'entries' then array['all','waiting','offered','converted','left','closed']
   when 'offers' then array['all','active','accepted','rejected','expired','withdrawn']
   else array['all','accepted','rejected','expired','withdrawn','left','closed'] end) then
  perform private.fail('VALIDATION_FAILED');
 end if;
 fingerprint:=encode(extensions.digest(jsonb_build_object('actor',actor,'account',account,
  'request',r-'request_id'-'page','sort',sort_order)::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin
   cursor_value:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cursor_value->>'scope' is distinct from fingerprint then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cursor_value->>'at')::timestamptz;
   last_id:=(cursor_value->>'id')::uuid;
   if last_at is null or not isfinite(last_at) or last_id is null then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 with candidates as (
  select w.id,w.joined_at at_time,w.state,w.id entry_id,null::uuid offer_id
   from core.waitlist_entries w where view_name='entries' and w.org_id=org and w.center_id=center and w.session_id=requested_session
  union all
  select o.id,case when view_name='results' then coalesce(o.resolved_at,o.created_at) else o.created_at end,o.state,o.entry_id,o.id
   from core.seat_offers o where o.org_id=org and o.center_id=center and o.session_id=requested_session
    and (view_name='offers' or (view_name='results' and o.state in ('accepted','rejected','expired','withdrawn')))
  union all
  select w.id,coalesce(w.resolved_at,w.joined_at),w.state,w.id,null::uuid
   from core.waitlist_entries w where view_name='results' and w.org_id=org and w.center_id=center and w.session_id=requested_session
    and w.state in ('left','closed') and not exists(
     select 1 from core.seat_offers o where o.org_id=org and o.center_id=center and o.session_id=requested_session and o.entry_id=w.id)
 ), visible as (
  select c.*,w,private.directory_person_name(org,center,actor,w.person_id) display_name,
   jsonb_build_object('type',case when c.offer_id is null then 'waitlist_entries' else 'seat_offers' end,'id',c.id) entity
  from candidates c join core.waitlist_entries w on w.org_id=org and w.center_id=center
   and w.session_id=requested_session and w.id=c.entry_id
  where (status_filter='all' or c.state=status_filter)
   and (last_id is null or (c.at_time=last_at and c.id>last_id)
    or case when view_name='results' then c.at_time<last_at else c.at_time>last_at end)
 ), selected as materialized (
  select * from visible v where v.display_name is not null
   and (r->'entity' is null or r->'entity'='null'::jsonb or r->'entity'=v.entity)
  order by case when view_name='results' then v.at_time end desc,
   case when view_name<>'results' then v.at_time end,v.id limit lim+1
 ), rows_with_details as (
  select v.at_time,v.id,jsonb_build_object('operation','waitlist_join_v1','entity',v.entity,'exists',true,'state',v.state,
   'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','waitlist_entries','id',(v.w).id),'version',(v.w).version))
    ||case when o.id is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('entity',v.entity,'version',o.version)) end,
   'as_of',stamp,'current',null,'waitlist_display_name',v.display_name,
   'waitlist_detail',(to_jsonb(v.w)-'org_id'-'reservation_source_at_join'-'resolved_at')||jsonb_build_object(
    'subscriber_number',private.subscriber_number(org,(v.w).person_id),'offers',case when o.id is null then '[]'::jsonb else
     jsonb_build_array((to_jsonb(o)-'org_id'-'center_id'-'resolved_at')||jsonb_build_object('subscriber_number',private.subscriber_number(org,o.person_id))) end),
   '_at',v.at_time)
   ||case when view_name='entries' and v.state in ('waiting','offered') then
    jsonb_build_object('waitlist_booking',private.waitlist_booking_summary(v.w,session_row,actor)) else '{}'::jsonb end
   ||case when v.state not in ('waiting','offered','active') then
    jsonb_build_object('waitlist_resolved_at',case when o.id is null then (v.w).resolved_at else o.resolved_at end) else '{}'::jsonb end item
  from selected v left join core.seat_offers o on o.org_id=org and o.center_id=center and o.session_id=requested_session and o.id=v.offer_id
 )
 select coalesce(jsonb_agg(d.item order by case when view_name='results' then d.at_time end desc,
  case when view_name<>'results' then d.at_time end,d.id),'[]') into items from rows_with_details d;
 if jsonb_array_length(items)>lim then
  items:=items-lim;
  cursor_value:=items->(lim-1);
  token:=encode(convert_to(jsonb_build_object('scope',fingerprint,'at',cursor_value->>'_at','id',cursor_value#>>'{entity,id}')::text,'utf8'),'hex');
 end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]') into items from jsonb_array_elements(items) with ordinality a(x,n);
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',stamp);
end
$function$;

-- Keep the member and exact-person responses compatible.
do $migration$
declare routine regprocedure;d text;
begin
 foreach routine in array array['private.member_waitlist_directory'::regproc::regprocedure,'private.p01_wait_page'::regproc::regprocedure]
 loop
  d:=pg_get_functiondef(routine);
  execute replace(replace(d,'''reservation_source_at_join''','''reservation_source_at_join''-''resolved_at'''),
   'to_jsonb(o)-''org_id''-''center_id''','to_jsonb(o)-''org_id''-''center_id''-''resolved_at''');
 end loop;
 d:=pg_get_functiondef('private.p02_session_dispatch'::regproc);
 if cardinality(string_to_array(d,'to_jsonb(w)-''reservation_source_at_join'''))<>2 then
  raise exception 'Unexpected session cancellation waitlist scope definition';
 end if;
 execute replace(d,'to_jsonb(w)-''reservation_source_at_join''',
  'to_jsonb(w)-''reservation_source_at_join''-''resolved_at''');
end
$migration$;

-- A change in eligibility can wake a previously completed no-offer job,
-- even when the waiting entry and session occupancy have not changed.
do $migration$
declare
 d text:=pg_get_functiondef('private.p01_jobs_claim'::regproc);
 old_key text:='||'':''||private.capacity_discovery_key(p_org,q.target,h.male,h.female)) fingerprint';
 new_key text:=$key$||':'||private.capacity_discovery_key(p_org,q.target,h.male,h.female)||':'||assessment.fingerprint)
    fingerprint,assessment.fingerprint eligibility$key$;
 old_capacity_filter text:=$key$  where h.total<q.nominal$key$;
 new_capacity_filter text:=$key$  cross join lateral (
   select md5(private.waitlist_offer_assessments(s)::text) fingerprint
   from core.sessions s where s.org_id=p_org and s.id=q.target and h.total<q.nominal
  ) assessment
  where h.total<q.nominal$key$;
 old_selection text:=$key$) select c.target,c.fingerprint from candidates c where not exists(select 1 from core.outbox_jobs j where j.org_id=p_org and j.dedupe_key='issue:'||c.target::text||':'||c.fingerprint) order by c.starts_at,c.target limit 50 loop$key$;
 new_selection text:=$key$) select c.target,c.fingerprint,previous.id previous_job from candidates c
  left join lateral (
   select j.id,split_part(j.dedupe_key,':',3) fingerprint,prior.offer_eligibility_observed
   from private.p01_jobs prior join core.outbox_jobs j on j.id=prior.job_id and j.org_id=prior.org_id
   where prior.org_id=p_org and prior.target_id=c.target and prior.operation='seat_offer_issue_v1'
   order by j.created_at desc,j.id desc limit 1
  ) previous on true
  where c.fingerprint is distinct from previous.fingerprint
   or (previous.offer_eligibility_observed is not null and c.eligibility is distinct from previous.offer_eligibility_observed)
  order by c.starts_at,c.target limit 50 loop$key$;
 old_dedupe text:=$key$'issue:'||item.target::text||':'||item.fingerprint$key$;
begin
 if cardinality(string_to_array(d,old_key))<>2 or cardinality(string_to_array(d,old_selection))<>2
  or cardinality(string_to_array(d,old_dedupe))<>2 or cardinality(string_to_array(d,old_capacity_filter))<>2 then
  raise exception 'Unexpected offer job fingerprint definition';
 end if;
 -- Deduplicate the current observation. A known fingerprint can return after
 -- an intervening eligibility change, even if the earlier job issued nothing.
 d:=replace(replace(replace(d,old_key,new_key),old_selection,new_selection),old_capacity_filter,new_capacity_filter);
 execute replace(d,old_dedupe,old_dedupe||$key$||':'||coalesce(item.previous_job::text,'initial')$key$);
 d:=pg_get_functiondef('private.p01_worker_execute'::regproc);
 if cardinality(string_to_array(d,'if not private.p01_wait_eligible(org,s,w.person_id) then continue; end if;'))<>2
  or cardinality(string_to_array(d,'   if minutes is not null then'))<>2
  or cardinality(string_to_array(d,'declare org uuid:='))<>2 then
  raise exception 'Unexpected offer worker qualification definition';
 end if;
 d:=replace(d,'declare org uuid:=','declare offer_assessments jsonb;org uuid:=');
 d:=replace(d,'   if minutes is not null then',$worker$   if minutes is not null then
   offer_assessments:=private.waitlist_offer_assessments(s);
   update private.p01_jobs set offer_eligibility_observed=md5(offer_assessments::text)
    where job_id=job.id and org_id=org;
$worker$);
 execute replace(d,'if not private.p01_wait_eligible(org,s,w.person_id) then continue; end if;',
  'if (offer_assessments->>w.id::text) is distinct from ''ready'' then continue; end if;');
end
$migration$;

revoke all on function private.capture_waitlist_resolution(),
 private.booking_sale_summary(uuid,uuid,uuid,uuid,uuid,boolean),
 private.waitlist_reservation_assessment(core.waitlist_entries,core.sessions),
 private.waitlist_offer_assessments(core.sessions),
 private.waitlist_booking_summary(core.waitlist_entries,core.sessions,uuid) from public,anon,authenticated;
grant execute on function private.capture_waitlist_resolution(),
 private.booking_sale_summary(uuid,uuid,uuid,uuid,uuid,boolean),
 private.waitlist_reservation_assessment(core.waitlist_entries,core.sessions),
 private.waitlist_offer_assessments(core.sessions),
 private.waitlist_booking_summary(core.waitlist_entries,core.sessions,uuid) to service_role;

commit;
