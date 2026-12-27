begin;
-- Keep all edits to already deployed functions conditional on the reviewed source.
create function pg_temp.edit_studio_availability(fn regprocedure, prior text, replacement text)
returns void language plpgsql set search_path='' as $$
declare src text:=pg_get_functiondef(fn);
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %: %',fn,left(prior,70);end if;
 execute replace(src,prior,replacement);
end$$;

alter table core.availability_exceptions
 drop constraint availability_exceptions_resource_kind_check,
 drop constraint availability_exceptions_state_check,
 add constraint availability_exceptions_resource_kind_check check(resource_kind in ('person','room') or resource_kind='center' and resource_id=center_id),
 add constraint availability_exceptions_state_check check(state in ('active','cancelled') or resource_kind='person' and state in ('pending','rejected'));

create function private.assert_studio_open(o uuid,c uuid,lo timestamptz,hi timestamptz)
returns void language plpgsql stable security invoker set search_path='' as $$
begin
 if exists(select from core.availability_exceptions a where a.org_id=o and a.center_id=c and a.resource_kind='center'
  and a.resource_id=c and a.state='active' and a.starts_at<hi and a.ends_at>lo) then perform private.fail('RESOURCE_CONFLICT');end if;
end$$;

create function private.own_instructor_resource(o uuid,c uuid,who uuid,resource jsonb)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(resource->>'kind'='person' and (resource->>'id')::uuid=who and c is not null
  and private.has_role(o,who,'instructor',c),false)
$$;


select pg_temp.edit_studio_availability('private.assert_availability(uuid,uuid,text,uuid,timestamp with time zone,timestamp with time zone)',
$before$if not exists(select 1 from (select * from core.availability_rules$before$,
$after$-- An instructor may accept work outside suggested hours. Active leave above is binding.
 if kind='person' then return;end if;
 if not exists(select 1 from (select * from core.availability_rules$after$);

select pg_temp.edit_studio_availability('private.p06_available_seconds(uuid,uuid,text,uuid,timestamp with time zone,timestamp with time zone)',
$before$rules as(select private.availability_day_window(d.d,r.local_start,r.local_end,d.timezone) span from days d join$before$,
$after$rules as(select case when r.id is not null then private.availability_day_window(d.d,r.local_start,r.local_end,d.timezone)
  when kind='person' then tstzrange(d.d::timestamp at time zone d.timezone,(d.d+1)::timestamp at time zone d.timezone,'[)') end span
 from days d left join$after$);

select pg_temp.edit_studio_availability('private.process_session_reservation(text,jsonb,uuid,uuid,uuid,boolean,uuid,uuid,uuid[],integer,boolean)',
$before$for resource in
  select b.resource_kind as kind,b.resource_id as id from core.resource_bookings b
   where b.org_id=org and b.session_id=s.id and b.state='active'
  union select 'person',a.person_id from core.session_assignments a
   where a.org_id=org and a.session_id=s.id and a.state='active'
 loop
  perform private.assert_availability(org,center,resource.kind,resource.id,s.starts_at,s.ends_at);
 end loop;$before$,
$after$perform private.assert_studio_open(org,center,s.starts_at,s.ends_at);
 perform private.assert_availability(org,center,'room',b.resource_id,s.starts_at,s.ends_at)
 from core.resource_bookings b where b.org_id=org and b.session_id=s.id and b.state='active' and b.resource_kind='room';$after$);

select pg_temp.edit_studio_availability('private.p04_trial_session(uuid,uuid,uuid,uuid,uuid,uuid)',
$before$for a in select b.resource_kind kind,b.resource_id id from core.resource_bookings b where b.org_id=org and b.session_id=s.id and b.state='active'
 union select 'person',x.person_id from core.session_assignments x where x.org_id=org and x.session_id=s.id and x.state='active' loop
  perform private.assert_availability(org,center,a.kind,a.id,s.starts_at,s.ends_at);
 end loop;$before$,
$after$perform private.assert_studio_open(org,center,s.starts_at,s.ends_at);
 perform private.assert_availability(org,center,'room',b.resource_id,s.starts_at,s.ends_at)
 from core.resource_bookings b where b.org_id=org and b.session_id=s.id and b.state='active' and b.resource_kind='room';$after$);

select pg_temp.edit_studio_availability('private.schedule_validate(uuid,uuid,jsonb)',
$before$if not private.center_work_calendar_contains$before$,
$after$perform private.assert_studio_open(org,center,at_time,end_time);
   if not private.center_work_calendar_contains$after$);

select pg_temp.edit_studio_availability('private.schedule_validate(uuid,uuid,jsonb)',
$before$perform private.assert_availability(org,center,e->>'kind',(e->>'id')::uuid,at_time,end_time);$before$,
$after$if not (d?'_room_only' and e->>'kind'='person') then
     perform private.assert_availability(org,center,e->>'kind',(e->>'id')::uuid,at_time,end_time);
    end if;
    if e->>'kind'='person' and exists(select from core.availability_rules a where a.org_id=org and a.center_id=center
     and a.resource_kind='person' and a.resource_id=(e->>'id')::uuid and a.state='active')
     and private.p06_available_seconds(org,center,'person',(e->>'id')::uuid,at_time,end_time)<extract(epoch from end_time-at_time)
    then d:=jsonb_set(d,'{outside_weekly_hours}',coalesce(d->'outside_weekly_hours','[]')||jsonb_build_array(e->'id'));end if;$after$);

select pg_temp.edit_studio_availability('private.schedule_preview_rows(jsonb)',
$before$||case when n ? 'expected_version'$before$,
$after$||case when n?'outside_weekly_hours' then jsonb_build_object('outside_weekly_hours',n->'outside_weekly_hours') else '{}'::jsonb end
 ||case when n ? 'expected_version'$after$);

select pg_temp.edit_studio_availability('private.send_instructor_offer(uuid,uuid,uuid,jsonb,jsonb,uuid,uuid,uuid)',
$before$discipline:=coalesce(discipline,s.discipline_id);$before$,
$after$perform private.assert_studio_open(o,c,s.starts_at,s.ends_at);
  perform private.assert_availability(o,c,'person',who,s.starts_at,s.ends_at);
  if exists(select from core.resource_bookings b where b.org_id=o and b.resource_kind='person' and b.resource_id=who and b.state='active'
    and b.session_id is distinct from s.id and b.starts_at<s.ends_at and b.ends_at>s.starts_at)
   or exists(select from core.session_assignments duty join core.sessions q on q.org_id=o and q.id=duty.session_id
    where duty.org_id=o and duty.person_id=who and duty.state='active' and q.state<>'cancelled' and q.id<>s.id and q.starts_at<s.ends_at and q.ends_at>s.starts_at)
    then perform private.fail('RESOURCE_CONFLICT');end if;
  discipline:=coalesce(discipline,s.discipline_id);$after$);

select pg_temp.edit_studio_availability('private.decide_instructor_offer(uuid,uuid,uuid,uuid,jsonb)',
$before$perform private.assert_availability(o,c,$before$,
$after$perform private.assert_studio_open(o,c,s.starts_at,s.ends_at);
  perform private.assert_availability(o,c,$after$);

select pg_temp.edit_studio_availability('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
$before$'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','sessions','id',s.id),'version',s.version)))
    into out from core.sessions s where s.org_id=org and s.center_id=center and s.id=(r#>>'{selector,key,session_id}')::uuid;$before$,
$after$'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','sessions','id',s.id),'version',s.version)),
    'outside_weekly_hours',private.p06_available_seconds(org,center,'person',(r#>>'{selector,key,person_id}')::uuid,s.starts_at,s.ends_at)<extract(epoch from s.ends_at-s.starts_at))
    into out from core.sessions s where s.org_id=org and s.center_id=center and s.id=(r#>>'{selector,key,session_id}')::uuid;$after$);

select pg_temp.edit_studio_availability('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
$before$elsif p_operation='account_link_remove_v1' then null;$before$,
$after$elsif (p_operation='availability_save_v1' or p_operation='availability_exception_save_v1' and r->>'action'='request')
  and private.own_instructor_resource(org,center,person,r->'resource') then null;
 elsif p_operation='account_link_remove_v1' then null;$after$);

select pg_temp.edit_studio_availability('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
$before$if not cm then perform private.fail('FORBIDDEN');end if;
  perform private.require_feature(org,'F02');
 elsif perm_code='management.inspect' then$before$,
$after$if not cm and not private.own_instructor_resource(org,center,person,r#>'{selector,key,resource}') then perform private.fail('FORBIDDEN');end if;
  perform private.require_feature(org,'F02');
 elsif perm_code='management.inspect' then$after$);

select pg_temp.edit_studio_availability('private.availability_lifecycle(text,jsonb,uuid,uuid,uuid)',
$before$if center is null or not private.is_manager(org,actor,center) then$before$,
$after$if center is null or not private.is_manager(org,actor,center) and not
  (op='availability_save_v1' and private.own_instructor_resource(org,center,actor,r->'resource')) then$after$);

select pg_temp.edit_studio_availability('private.availability_lifecycle(text,jsonb,uuid,uuid,uuid)',
$before$perform private.assert_resource(org,center,r#>>'{resource,kind}',(r#>>'{resource,id}')::uuid);$before$,
$after$if op='availability_exception_save_v1' and r#>>'{resource,kind}'='center' then
  if (r#>>'{resource,id}')::uuid is distinct from center then perform private.fail('NOT_FOUND');end if;
 else perform private.assert_resource(org,center,r#>>'{resource,kind}',(r#>>'{resource,id}')::uuid);end if;$after$);

select pg_temp.edit_studio_availability('private.management_read_resources(uuid,uuid,text,jsonb)',
$before$perform private.assert_resource(p_org,p_center,resource->>'kind',(resource->>'id')::uuid);$before$,
$after$if p_op='availability_exception_save_v1' and resource->>'kind'='center' then
   if (resource->>'id')::uuid is distinct from p_center then perform private.fail('NOT_FOUND');end if;
  else perform private.assert_resource(p_org,p_center,resource->>'kind',(resource->>'id')::uuid);end if;$after$);

select pg_temp.edit_studio_availability('private.starter_resource_page(jsonb,uuid,uuid,uuid,uuid)',
$before$if center is null or not private.is_manager(org,person,center) then$before$,
$after$if center is null or not private.is_manager(org,person,center) and not
  (op='availability_exception_save_v1' and private.own_instructor_resource(org,center,person,k->'resource')) then$after$);

select pg_temp.edit_studio_availability('private.starter_resource_page(jsonb,uuid,uuid,uuid,uuid)',
$before$select c.version into center_version from core.centers c where c.org_id=org and c.id=center;$before$,
$after$select c.version into center_version from core.centers c where c.org_id=org and c.id=center;
 if k?'impact_interval' then
  if k?'resources' or r->>'entity' is not null then perform private.fail('VALIDATION_FAILED');end if;
  return private.studio_impact(org,center,person,k->'resource',k->'impact_interval',r->'page',center_version);
 end if;$after$);

select pg_temp.edit_studio_availability('private.starter_resource_page(jsonb,uuid,uuid,uuid,uuid)',
$before$return jsonb_build_object('items',items,'next_cursor',token,'as_of',asof);$before$,
$after$return jsonb_build_object('items',items,'next_cursor',token,'as_of',asof,'center_version',center_version);$after$);

-- Time ranges use half-open intervals. A pending offer alone never authorizes cancellation.
create function private.studio_affected(o uuid,c uuid,res jsonb,lo timestamptz,hi timestamptz)
returns table(session_id uuid,starts_at timestamptz,ends_at timestamptz,version bigint,confirmed boolean,pending_offers bigint,reservations bigint)
language sql stable security invoker set search_path='' as $$
 with pending as (
  select (e->>'session_id')::uuid sid,count(*) n
  from private.instructor_offers z cross join lateral jsonb_array_elements(z.sessions) e
  where z.org_id=o and z.center_id=c and z.state='pending'
   and (res->>'kind'<>'person' or z.person_id=(res->>'id')::uuid)
   and (e->>'starts_at')::timestamptz<hi and (e->>'ends_at')::timestamptz>lo group by 1
 ), scoped as (
  select s.id,s.starts_at,s.ends_at,s.version,
   (res->>'kind'='center' or exists(select from core.resource_bookings b where b.org_id=o and b.session_id=s.id
    and b.resource_kind=res->>'kind' and b.resource_id=(res->>'id')::uuid and b.state='active')
    or res->>'kind'='person' and exists(select from core.session_assignments a where a.org_id=o and a.session_id=s.id
      and a.state='active' and a.person_id=(res->>'id')::uuid)) assigned
  from core.sessions s where s.org_id=o and s.center_id=c and s.state='planned' and s.attendance_state='open'
   and s.actual_started_at is null and s.starts_at<hi and s.ends_at>lo
 )
 select s.id,s.starts_at,s.ends_at,s.version,s.assigned,coalesce(p.n,0),coalesce(b.active_count,0)::bigint
 from scoped s left join pending p on p.sid=s.id left join private.session_booking_counts b on b.org_id=o and b.session_id=s.id
 where s.assigned or res->>'kind'='person' and p.sid is not null
$$;

create function private.studio_impact(o uuid,c uuid,actor uuid,res jsonb,period jsonb,page jsonb,ver bigint)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare lo timestamptz:=(period->>'starts_at')::timestamptz;hi timestamptz:=(period->>'ends_at')::timestamptz;
 bounds private.offset_page_cursor; data jsonb;proof text; scope_key text; n bigint; booked bigint; pending bigint; rows_json jsonb;
begin
 if lo is null or hi is null or hi<=lo then perform private.fail('VALIDATION_FAILED');end if;
 scope_key:=md5(jsonb_build_array(o,c,actor,res->>'kind',(res->>'id')::uuid,lo,hi,ver)::text);
 bounds:=private.offset_page_bounds(page,scope_key);
 with facts as materialized (select * from private.studio_affected(o,c,res,lo,hi)),
 selected as (select * from facts order by starts_at,session_id limit bounds.page_limit offset bounds.page_offset)
 select count(*),coalesce(sum(reservations),0),coalesce(sum(pending_offers),0),
  md5(scope_key||coalesce(string_agg(md5(f::text),'' order by starts_at,session_id),'')),
  (select coalesce(jsonb_agg(to_jsonb(x) order by starts_at,session_id),'[]') from selected x)
 into n,booked,pending,proof,rows_json from facts f;
 data:=private.offset_page_result('[]',bounds,n,'v2:'||encode(sha256(proof::bytea),'hex'),null,statement_timestamp());
 return data||jsonb_build_object('availability_impact',jsonb_build_object('sessions',rows_json,'total',n,
  'reservations',booked,'pending_offers',pending,'center_version',ver,'proof',proof));
end$$;

create function private.studio_cancel_session(org uuid,s core.sessions,operation uuid,reason text,ids uuid[],idx int,notify_members boolean)
returns int language plpgsql security invoker set search_path='' as $$
#variable_conflict use_column
declare recipient record;v core.reservations;ver bigint;
begin
 if notify_members then
  for recipient in select person_id from core.reservations where org_id=org and session_id=s.id and state='active' union select person_id from core.waitlist_entries where org_id=org and session_id=s.id and state in ('waiting','offered') union select person_id from core.seat_offers where org_id=org and session_id=s.id and state='active' loop
   perform private.p02_notice(org,recipient.person_id,s.id,'session_cancelled_by_center',operation,
     coalesce(ids,private.ops_uuid_bank(2)),case when ids is null then 1 else idx end);
   idx:=idx+2;
  end loop;
 end if;
  for v in select * from core.reservations where org_id=org and session_id=s.id and state='active' order by id for update loop
   perform private.lesson_right(org,v.id,false,operation,
     coalesce(ids,private.ops_uuid_bank(4)),case when ids is null then 1 else idx end,true);
   idx:=idx+4;
   update core.reservations set state='cancelled',cancellation_reason=reason,version=version+1 where org_id=org and id=v.id;
  end loop;
  update core.sessions set state='cancelled',version=version+1 where org_id=org and id=s.id returning version into ver;
  update core.resource_bookings set state='inactive',version=version+1 where org_id=org and session_id=s.id and state='active';
  update core.seat_offers set state='withdrawn',version=version+1 where org_id=org and session_id=s.id and state='active';
  update core.waitlist_entries set state='closed',version=version+1 where org_id=org and session_id=s.id and state in ('waiting','offered');

 update core.trial_offers set state='withdrawn',version=version+1 where org_id=org and session_id=s.id and state='active';
 return idx;
end$$;

select pg_temp.edit_studio_availability('private.p02_session_dispatch(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)',
$before$  for recipient in select person_id from core.reservations where org_id=org and session_id=s.id and state='active' union select person_id from core.waitlist_entries where org_id=org and session_id=s.id and state in ('waiting','offered') union select person_id from core.seat_offers where org_id=org and session_id=s.id and state='active' loop
   perform private.p02_notice(org,recipient.person_id,s.id,'session_cancelled_by_center',operation,ids,idx);idx:=idx+2;
  end loop;
  for v in select * from core.reservations where org_id=org and session_id=s.id and state='active' order by id for update loop
   perform private.lesson_right(org,v.id,false,operation,ids,idx,true);idx:=idx+4;
   update core.reservations set state='cancelled',cancellation_reason=reason,version=version+1 where org_id=org and id=v.id;
  end loop;
  update core.sessions set state='cancelled',version=version+1 where org_id=org and id=s.id returning version into ver;
  update core.resource_bookings set state='inactive',version=version+1 where org_id=org and session_id=s.id and state='active';
  update core.seat_offers set state='withdrawn',version=version+1 where org_id=org and session_id=s.id and state='active';
  update core.waitlist_entries set state='closed',version=version+1 where org_id=org and session_id=s.id and state in ('waiting','offered');
$before$,
$after$  idx:=private.studio_cancel_session(org,s,operation,reason,ids,idx,coalesce((request_data->>'notify_members')::boolean,true));
$after$);

select pg_temp.edit_studio_availability('private.execute_schedule_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,uuid,uuid,uuid)',
$before$ when 'availability_exception_save_v1' then
 if r->>'action'='cancel' then
  terms:=private.availability_lifecycle(p_operation,r,org,center,person);record_id:=(terms->>'primary_id')::uuid;version_n:=(terms->>'version')::bigint;subject:=terms->>'subject';audit_delta:=terms->'audit';
 else
  perform private.assert_resource(org,center,r#>>'{resource,kind}',(r#>>'{resource,id}')::uuid);
  if (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz or length(btrim(r->>'reason'))=0 then perform private.fail('VALIDATION_FAILED');end if;
  -- This command appends an exception and versions the selected center configuration aggregate.
  update core.centers set version=version+1 where org_id=org and id=center and version=(r->>'expected_version')::bigint returning version into version_n;
  if not found then perform private.fail('VERSION_CONFLICT');end if;
  insert into core.availability_exceptions(id,org_id,center_id,resource_kind,resource_id,starts_at,ends_at,reason)
   values(record_id,org,center,r#>>'{resource,kind}',(r#>>'{resource,id}')::uuid,(r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz,r->>'reason');subject:='availability_exceptions';
 end if;

$before$,
$after$ when 'availability_exception_save_v1' then
  if r->>'action'='cancel' then
   terms:=private.availability_lifecycle(p_operation,r,org,center,person);record_id:=(terms->>'primary_id')::uuid;
   version_n:=(terms->>'version')::bigint;subject:=terms->>'subject';audit_delta:=terms->'audit';
  else
   terms:=private.studio_exception(org,center,person,r,record_id,operation_id);
   record_id:=(terms->>'primary_id')::uuid;version_n:=(terms->>'version')::bigint;
   subject:='availability_exceptions';audit_delta:=terms-'primary_id'-'version';
  end if;
$after$);

create function private.studio_exception(o uuid,c uuid,actor uuid,r jsonb,id_in uuid,operation uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare res jsonb:=r->'resource';kind text:=res->>'kind';rid uuid:=(res->>'id')::uuid;
 act text:=coalesce(r->>'action','save');lo timestamptz:=(r#>>'{interval,starts_at}')::timestamptz;
 hi timestamptz:=(r#>>'{interval,ends_at}')::timestamptz;ver bigint;item core.availability_exceptions;
 new_state text:=case act when 'request' then 'pending' when 'reject' then 'rejected' else 'active' end;
 cancel_sessions boolean:=coalesce(r->>'session_action'='cancel',false);cur core.sessions;affected uuid[];proof text;
begin
 if act='request' then
  if not private.own_instructor_resource(o,c,actor,res) then perform private.fail('FORBIDDEN');end if;
 elsif not private.is_manager(o,actor,c) then perform private.fail('FORBIDDEN');end if;
 if kind='center' then
  if rid is distinct from c then perform private.fail('NOT_FOUND');end if;
 else perform private.assert_resource(o,c,kind,rid);end if;
 if act not in ('save','request','approve','reject') or length(btrim(coalesce(r->>'reason','')))=0
  or (cancel_sessions and new_state<>'active') or (r?'notify_members' and not cancel_sessions) then perform private.fail('VALIDATION_FAILED');end if;
 select z.version into ver from core.centers z where z.org_id=o and z.id=c for update;
 if ver is null or ver is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 if act in ('approve','reject') then
  select * into item from core.availability_exceptions a where a.org_id=o and a.center_id=c and a.resource_kind=kind
   and a.resource_id=rid and a.id=(r->>'exception_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if item.state<>'pending' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  id_in:=item.id;lo:=item.starts_at;hi:=item.ends_at;
 end if;
 if lo is null or hi is null or lo>=hi then perform private.fail('VALIDATION_FAILED');end if;
 if cancel_sessions or r?'impact_proof' then
  select array_agg(s.id order by s.id) into affected from (
   select q.id from core.sessions q join private.studio_affected(o,c,res,lo,hi) x on x.session_id=q.id and x.confirmed
    where q.org_id=o and q.center_id=c order by q.id for update of q
  ) s;
  proof:=private.studio_impact(o,c,actor,res,jsonb_build_object('starts_at',lo,'ends_at',hi),'{"limit":1}',ver)#>>'{availability_impact,proof}';
  if proof is distinct from r->>'impact_proof' then perform private.fail('PREVIEW_STALE');end if;
 end if;
 if kind='person' then perform 1 from core.people p where p.org_id=o and p.id=rid for update;end if;
 update core.centers z set version=z.version+1 where z.org_id=o and z.id=c returning z.version into ver;
 if act in ('approve','reject') then
  update core.availability_exceptions a set state=new_state,version=a.version+1 where a.org_id=o and a.id=id_in;
 else
  insert into core.availability_exceptions(id,org_id,center_id,resource_kind,resource_id,starts_at,ends_at,reason,state)
  values(id_in,o,c,kind,rid,lo,hi,r->>'reason',new_state);
 end if;
 if cancel_sessions then
  for cur in select * from core.sessions q where q.org_id=o and q.center_id=c and q.id=any(affected) order by q.id loop
   perform private.starter_request_guard('session_cancel_preview_v1',jsonb_build_object('center_id',c,'session_id',cur.id),o);
   -- Generate IDs per recipient and reservation without sizing a holiday-wide bank.
   perform private.studio_cancel_session(o,cur,operation,'Tatil ve İzinler',null,1,coalesce((r->>'notify_members')::boolean,true));
  end loop;
 end if;
 return jsonb_build_object('primary_id',id_in,'version',ver,'state',new_state,'session_action',coalesce(r->>'session_action','keep'),
  'cancelled_sessions',case when cancel_sessions then coalesce(cardinality(affected),0) else 0 end);
end$$;

revoke all on function private.assert_studio_open(uuid,uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function private.assert_studio_open(uuid,uuid,timestamptz,timestamptz) to service_role;

revoke all on function private.own_instructor_resource(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.own_instructor_resource(uuid,uuid,uuid,jsonb) to service_role;

revoke all on function private.studio_affected(uuid,uuid,jsonb,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function private.studio_affected(uuid,uuid,jsonb,timestamptz,timestamptz) to service_role;

revoke all on function private.studio_impact(uuid,uuid,uuid,jsonb,jsonb,jsonb,bigint) from public,anon,authenticated;
grant execute on function private.studio_impact(uuid,uuid,uuid,jsonb,jsonb,jsonb,bigint) to service_role;

revoke all on function private.studio_cancel_session(uuid,core.sessions,uuid,text,uuid[],int,boolean) from public,anon,authenticated;
grant execute on function private.studio_cancel_session(uuid,core.sessions,uuid,text,uuid[],int,boolean) to service_role;

revoke all on function private.studio_exception(uuid,uuid,uuid,jsonb,uuid,uuid) from public,anon,authenticated;
grant execute on function private.studio_exception(uuid,uuid,uuid,jsonb,uuid,uuid) to service_role;

notify pgrst, 'reload schema';
commit;
