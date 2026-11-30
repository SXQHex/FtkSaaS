begin;

create function private.session_occupancy(org uuid, sid uuid, at_time timestamptz,
 out total bigint, out reservations bigint, out offers bigint, out trials bigint,
 out male bigint, out female bigint)
returns record language sql stable security invoker set search_path='' as $$
 select count(*),
        count(*) filter (where source='reservation'),
        count(*) filter (where source='seat'),
        count(*) filter (where source='trial'),
        count(*) filter (where booking_category='male'),
        count(*) filter (where booking_category='female')
 from (
  select r.booking_category, 'reservation' as source from core.reservations r
  where r.org_id=org and r.session_id=sid and r.state='active'
  union all
  select o.booking_category, 'seat' from core.seat_offers o
  where o.org_id=org and o.session_id=sid and o.state='active' and o.expires_at>at_time
  union all
  select t.booking_category, 'trial' from core.trial_offers t
  where t.org_id=org and t.session_id=sid and t.state='active' and t.expires_at>at_time
 ) holds;
$$;

revoke all on function private.session_occupancy(uuid,uuid,timestamptz) from public,anon,authenticated;
grant execute on function private.session_occupancy(uuid,uuid,timestamptz) to service_role;

create or replace function private.capacity_counts(org uuid,sid uuid,category text,at_time timestamptz,
 out total bigint,out matching bigint) returns record language sql stable set search_path='' as $$
 select h.total, case category when 'male' then h.male when 'female' then h.female else 0 end
 from private.session_occupancy(org,sid,at_time) h;
$$;

create or replace function private.capacity_holds(org uuid,sid uuid,category text default null)
returns bigint language sql stable security invoker set search_path='' as $$
 select case when category is null then h.total when category='male' then h.male
             when category='female' then h.female else 0 end
 from private.session_occupancy(org,sid,clock_timestamp()) h;
$$;

create or replace function private.capacity_view(org uuid,sid uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
  'total',s.nominal,'categories',s.category_capacities,'held',h.total,
  'remaining',greatest(0,s.nominal-h.total),
  'category_held',case when s.category_capacities is not null then jsonb_build_object('male',h.male,'female',h.female) end,
  'category_remaining',case when s.category_capacities is not null then jsonb_build_object(
    'male',greatest(0,(s.category_capacities->>'male')::bigint-h.male),
    'female',greatest(0,(s.category_capacities->>'female')::bigint-h.female)) end,
  'room_capacity',(select case when bool_or(z.capacity is null) then null else min(z.capacity) end
    from core.resource_bookings b join core.rooms z on z.org_id=b.org_id and z.center_id=b.center_id and z.id=b.resource_id
    where b.org_id=org and b.session_id=s.id and b.resource_kind='room' and b.state='active'))
 from core.sessions s cross join lateral private.session_occupancy(s.org_id,s.id,clock_timestamp()) h
 where s.org_id=org and s.id=sid;
$$;

create function private.capacity_discovery_key(org uuid,sid uuid,male_held bigint,female_held bigint)
returns text language sql stable security invoker set search_path='' as $$
 select md5(jsonb_build_object('rooms',coalesce((
  select jsonb_agg(jsonb_build_array(z.id,z.capacity) order by z.id)
  from core.resource_bookings b join core.rooms z on z.org_id=b.org_id and z.center_id=b.center_id and z.id=b.resource_id
  where b.org_id=org and b.session_id=sid and b.resource_kind='room' and b.state='active'
 ),'[]'::jsonb),'male',male_held,'female',female_held)::text);
$$;

revoke all on function private.capacity_discovery_key(uuid,uuid,bigint,bigint) from public,anon,authenticated;
grant execute on function private.capacity_discovery_key(uuid,uuid,bigint,bigint) to service_role;

create or replace function private.capacity_discovery_key(org uuid,sid uuid)
returns text language sql stable set search_path='' as $$
 select private.capacity_discovery_key(org,sid,h.male,h.female)
 from private.session_occupancy(org,sid,clock_timestamp()) h;
$$;


-- Preserve the surrounding dispatcher and reject an unexpected previous implementation.
create function pg_temp.replace_session_block(target regprocedure, first_line text, following_line text,
 expected_hash text, replacement text) returns void language plpgsql as $patch$
declare
 definition text := pg_get_functiondef(target);
 first_pos integer := strpos(definition,first_line);
 following_pos integer := strpos(definition,following_line);
begin
 if first_pos=0 or following_pos<=first_pos or
    md5(substr(definition,first_pos,following_pos-first_pos))<>expected_hash then
  raise exception 'Unexpected session implementation in %', target;
 end if;
 execute overlay(definition placing replacement from first_pos for following_pos-first_pos);
end $patch$;

select pg_temp.replace_session_block(
 'private.capacity_check_locked_session(core.sessions,text,boolean)'::regprocedure,
 ' select h.total,h.matching into occupied,category_used', ' if room_limit is not null',
 '6214eb358958e938813593a0b5d38c72',
$new$ select h.total,case category when 'male' then h.male when 'female' then h.female else 0 end
 into occupied,category_used from private.session_occupancy(s.org_id,s.id,clock_timestamp()) h;
$new$);

select pg_temp.replace_session_block(
 'private.p01_jobs_claim(uuid,uuid[],integer)'::regprocedure,
 ' for item in with candidates as (', ' ) select c.target,c.fingerprint from candidates c',
 'f40c3d239f1c0279e437b53e730efdd5',
$new$ for item in with candidates as (
  select q.target,q.starts_at,
   md5(q.queue_key||':'||q.session_version::text||':'||q.window_id::text||':'||q.duration_id::text
    ||':'||h.reservations::text||':'||h.offers::text||':'||h.trials::text
    ||':'||private.capacity_discovery_key(p_org,q.target,h.male,h.female)) fingerprint
  from (
   select s.id target,s.starts_at,s.nominal,s.version session_version,p.id window_id,duration.policy_id duration_id,
    string_agg(w.id::text||':'||w.version::text,',' order by w.joined_at,w.id) queue_key
   from core.sessions s join core.waitlist_entries w on w.org_id=s.org_id and w.session_id=s.id and w.state='waiting'
   cross join lateral private.policy_at(p_org,s.center_id,'reservation_window',clock_timestamp()) p
   join lateral private.wait_offer_minutes(p_org,s.center_id,statement_timestamp()) duration on duration.minutes is not null
   where s.org_id=p_org and s.state='planned' and p.value->>'kind'='window' and private.center_accessible(p_org,s.center_id)
    and clock_timestamp()>=s.starts_at-make_interval(mins=>(p.value->>'opens_minutes_before')::int)
    and clock_timestamp()<least(s.starts_at,s.starts_at-make_interval(mins=>(p.value->>'closes_minutes_before')::int))
   group by s.id,p.id,duration.policy_id
  ) q
  cross join lateral private.session_occupancy(p_org,q.target,clock_timestamp()) h
  where h.total<q.nominal

$new$);

select pg_temp.replace_session_block(
 'private.p01_worker_execute(text,jsonb,uuid[])'::regprocedure,
 '   select (select count(*) from core.reservations where org_id=org and session_id=s.id', '   for w in select * from core.waitlist_entries',
 'f4fb5116edfe0051c3702c18b28ee15a',
$new$   select h.total into places from private.session_occupancy(org,s.id,clock_timestamp()) h;
$new$);

select pg_temp.replace_session_block(
 'private.lesson_dispatch(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure,
 '  if op=''attendance_mark_v1'' and r?''entries'' then', '  elsif op=''attendance_close_v1'' then',
 'b6ed169ea2b3bc3953b2119de072b913',
$new$  if op in ('attendance_mark_v1','attendance_block_v1') then
   declare
    batch boolean := op='attendance_mark_v1' and r?'entries';
    rows_to_mark jsonb;
    marked integer := 0;
    resources_checked boolean := false;
    blocked boolean;
    draft_result text;
   begin
    if batch and s.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
    perform private.attendance_window_assert(s);
    if s.attendance_state<>'open' or s.state<>'planned' then perform private.fail('ATTENDANCE_CLOSED');end if;
    rows_to_mark:=case when batch then r->'entries' else jsonb_build_array(r) end;
    for row_data in select value from jsonb_array_elements(rows_to_mark) order by (value->>'reservation_id')::uuid loop
     select * into v from core.reservations q
      where q.org_id=s.org_id and q.center_id=s.center_id and q.session_id=s.id
       and q.id=(row_data->>'reservation_id')::uuid and q.state='active' for update;
     if not found then perform private.fail('NOT_FOUND');end if;
     if v.version<>(row_data->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
     facts:=private.lesson_eligibility(org,v.id);
     blocked:=op='attendance_block_v1' or (batch and row_data->>'result'='blocked');
     if blocked then
      if (facts->>'eligible')::bool or facts->>'reason'<>row_data->>'reason' then perform private.fail('FORBIDDEN');end if;
      draft_result:='blocked';
     else
      if exists(select 1 from core.attendance_entries a where a.org_id=org and a.reservation_id=v.id and a.result='blocked')
       or not (facts->>'eligible')::bool then perform private.fail('FORBIDDEN');end if;
      if not resources_checked then
       for e in select jsonb_build_object('kind',b.resource_kind,'id',b.resource_id) from core.resource_bookings b
        where b.org_id=org and b.session_id=s.id and b.state='active' loop
        perform private.assert_availability(org,center,e->>'kind',(e->>'id')::uuid,s.starts_at,s.ends_at);
       end loop;
       resources_checked:=true;
      end if;
      draft_result:=row_data->>'result';
     end if;
     terms:=private.lesson_terms(org,v.id);
     consumes:=private.lesson_consumes(org,v.id,draft_result,terms);
     insert into core.attendance_entries(id,org_id,center_id,reservation_id,result,blocked_reason,consumes_on_close,policy_snapshot)
      values(private.new_id(ids,idx+marked),org,center,v.id,draft_result,case when blocked then row_data->>'reason' end,consumes,terms)
      on conflict(org_id,reservation_id) do update set result=excluded.result,blocked_reason=excluded.blocked_reason,
       consumes_on_close=excluded.consumes_on_close,policy_snapshot=excluded.policy_snapshot,version=core.attendance_entries.version+1;
     update core.reservations set eligibility_snapshot=facts,version=version+1 where org_id=org and id=v.id returning version into ver;
     if batch then effects:=effects||jsonb_build_array(jsonb_build_object('type','reservations','id',v.id));end if;
     marked:=marked+1;
    end loop;
    update core.sessions q set version=q.version+marked where q.org_id=org and q.id=s.id returning q.version into s.version;
    if batch then
     return jsonb_build_object('primary_id',s.id,'subject','sessions','audit',jsonb_build_object('entries',r->'entries'),
      'data',jsonb_build_object('operation_id',operation,'primary_id',s.id,'version',s.version,'replayed',false,'related',effects));
    end if;
    primary_id:=v.id;subject:='reservations';
   end;

$new$);

drop function pg_temp.replace_session_block(regprocedure,text,text,text,text);

commit;
