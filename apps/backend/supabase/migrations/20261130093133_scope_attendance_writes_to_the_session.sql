begin;

-- Draft eligibility reads the same allowance that bookings and releases change.
create function private.lesson_deficit_lock_key(org uuid,center uuid,target uuid,discipline uuid)
returns bigint language sql stable security invoker set search_path='' as $$
 select hashtextextended('reservation.negative.'||org||'.'||center||'.'||private.p07_person_root(org,target)||'.'||discipline,0)
$$;

create or replace function private.lock_lesson_deficit(org uuid,center uuid,target uuid,discipline uuid)
returns void language sql volatile security invoker set search_path='' as $$
 select pg_advisory_xact_lock(private.lesson_deficit_lock_key(org,center,target,discipline))
$$;

-- The caller holds the session. Different sessions can share packages and allowances.
create function private.lock_attendance_closure_rights(s core.sessions)
returns void language plpgsql security invoker set search_path='' as $$
declare allowance bigint;
begin
 -- Match reserve_right's sale order, including when two rosters list people in opposite orders.
 perform ac.sale_id
 from (select distinct a.sale_id from core.reservations v
  join core.entitlement_allocations a on a.org_id=v.org_id and a.reservation_id=v.id
  where v.org_id=s.org_id and v.session_id=s.id and v.state='active') roster
 join core.entitlement_accounts ac on ac.org_id=s.org_id and ac.sale_id=roster.sale_id
 join core.sales sale on sale.org_id=ac.org_id and sale.id=ac.sale_id
 order by sale.valid_until asc nulls last,sale.created_at,sale.id for update of ac;

 for allowance in
  select distinct private.lesson_deficit_lock_key(d.org_id,d.center_id,d.person_id,d.discipline_id)
  from core.reservations v join core.credit_deficits d on d.org_id=v.org_id and d.reservation_id=v.id
  where v.org_id=s.org_id and v.session_id=s.id and v.state='active' and d.state='reserved'
  order by 1
 loop
  perform pg_advisory_xact_lock(allowance);
 end loop;
end$$;

-- Use the batch writer's selected roster for shared allowance locks. It already holds the session.
create function private.lock_attendance_draft_allowances(s core.sessions,entries jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare allowance bigint;
begin
 for allowance in
  select distinct private.lesson_deficit_lock_key(s.org_id,s.center_id,q.person_id,s.discipline_id)
  from core.reservations q where q.org_id=s.org_id and q.center_id=s.center_id and q.session_id=s.id and q.state='active'
   and q.id in (select (x->>'reservation_id')::uuid from jsonb_array_elements(entries) x)
  order by 1
 loop
  perform pg_advisory_xact_lock_shared(allowance);
 end loop;
end$$;

revoke all on function private.lesson_deficit_lock_key(uuid,uuid,uuid,uuid),private.lock_attendance_closure_rights(core.sessions),
 private.lock_attendance_draft_allowances(core.sessions,jsonb) from public,anon,authenticated;
grant execute on function private.lesson_deficit_lock_key(uuid,uuid,uuid,uuid),private.lock_attendance_closure_rights(core.sessions),
 private.lock_attendance_draft_allowances(core.sessions,jsonb) to service_role;

do $migration$
declare
 authority text:=pg_get_functiondef('private.operation_organization_authority(text,jsonb,uuid,uuid,uuid,jsonb,boolean,boolean)'::regprocedure);
 commands text:=$anchor$  'reservation_cancel_v1','waitlist_join_v1','waitlist_leave_v1','seat_offer_accept_v1','seat_offer_reject_v1',$anchor$;
 command_body text:=pg_get_functiondef('private.lesson_dispatch(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure);
 session_lookup text:=$anchor$  select * into s from core.sessions q where q.org_id=org and q.id=coalesce((r->>'session_id')::uuid,(select v.session_id from core.reservations v where v.org_id=org and v.id=(r->>'reservation_id')::uuid)) and q.center_id=center for update;$anchor$;
 draft_rows text:=$anchor$    rows_to_mark:=case when batch then r->'entries' else jsonb_build_array(r) end;$anchor$;
 close_rows text:=$anchor$   for v in select * from core.reservations q where q.org_id=org and q.session_id=s.id and q.state='active' order by q.id for update loop$anchor$;
 request_body text:=pg_get_functiondef('private.attendance_request_write(jsonb,uuid,uuid,uuid,uuid,uuid)'::regprocedure);
 lock_request text:='perform 1 from core.sessions q where q.org_id=org and q.id=s.id for update;';
begin
 if cardinality(string_to_array(authority,commands))<>2 or cardinality(string_to_array(command_body,session_lookup))<>2
  or cardinality(string_to_array(command_body,';facts jsonb;'))<>2 or cardinality(string_to_array(request_body,lock_request))<>2
  or cardinality(string_to_array(command_body,draft_rows))<>2 or cardinality(string_to_array(command_body,close_rows))<>2
 then raise exception 'Attendance routing or writer definitions have changed';end if;

 -- Corrections still validate a preview bound to cross-session financial dependencies.
 execute replace(authority,commands,commands||$new$
  'attendance_get_v1','attendance_start_v1','attendance_mark_v1','attendance_block_v1','attendance_close_v1','attendance_correction_request_v1',$new$);
 command_body:=replace(command_body,';facts jsonb;',';facts jsonb;attendance_session_id uuid;');
 command_body:=replace(command_body,session_lookup,$new$  attendance_session_id:=coalesce((r->>'session_id')::uuid,(select q.session_id from core.reservations q where q.org_id=org and q.id=(r->>'reservation_id')::uuid));
  if op='attendance_get_v1' then
   select q.* into s from core.sessions q where q.org_id=org and q.center_id=center and q.id=attendance_session_id for share;
  elsif op<>'attendance_correct_apply_v1' then
   select q.* into s from core.sessions q where q.org_id=org and q.center_id=center and q.id=attendance_session_id for update;
  end if;$new$);
 command_body:=replace(command_body,draft_rows,draft_rows||$new$
    perform private.lock_attendance_draft_allowances(s,rows_to_mark);$new$);
 command_body:=replace(command_body,close_rows,$new$   perform private.lock_attendance_closure_rights(s);
$new$||close_rows);
 execute command_body;

 execute replace(request_body,lock_request,'select q.* into s from core.sessions q where q.org_id=org and q.center_id=center and q.id=s.id for update;');
end$migration$;

commit;
