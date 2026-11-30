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

create function private.write_attendance_draft(s core.sessions,op text,r jsonb,operation uuid,ids uuid[])
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 batch boolean:=op='attendance_mark_v1' and r?'entries';
 entries jsonb;
 entry jsonb;
 v core.reservations;
 facts jsonb;
 terms jsonb;
 attendance_result text;
 blocked boolean;
 resource record;
 resources_checked boolean:=false;
 allowance bigint;
 i integer:=0;
 row_version bigint;
 session_version bigint;
 related jsonb:='[]';
begin
 if batch and s.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 perform private.attendance_window_assert(s);
 if s.attendance_state<>'open' or s.state<>'planned' then perform private.fail('ATTENDANCE_CLOSED');end if;

 entries:=case when batch then r->'entries' else jsonb_build_array(r) end;
 for allowance in
  select distinct private.lesson_deficit_lock_key(s.org_id,s.center_id,q.person_id,s.discipline_id)
  from core.reservations q where q.org_id=s.org_id and q.session_id=s.id and q.state='active'
   and q.id in (select (x->>'reservation_id')::uuid from jsonb_array_elements(entries) x)
  order by 1
 loop
  perform pg_advisory_xact_lock_shared(allowance);
 end loop;
 for entry in select value from jsonb_array_elements(entries) order by (value->>'reservation_id')::uuid loop
  select q.* into v from core.reservations q where q.org_id=s.org_id and q.session_id=s.id
   and q.id=(entry->>'reservation_id')::uuid and q.state='active' for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if v.version<>(entry->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;

  facts:=private.lesson_eligibility(s.org_id,v.id);
  blocked:=op='attendance_block_v1' or (batch and entry->>'result'='blocked');
  if blocked then
   if (facts->>'eligible')::boolean or facts->>'reason'<>entry->>'reason' then perform private.fail('FORBIDDEN');end if;
   attendance_result:='blocked';
  else
   if not (facts->>'eligible')::boolean or exists(select 1 from core.attendance_entries a
    where a.org_id=s.org_id and a.reservation_id=v.id and a.result='blocked') then perform private.fail('FORBIDDEN');end if;
   if not resources_checked then
    for resource in select b.resource_kind,b.resource_id from core.resource_bookings b
     where b.org_id=s.org_id and b.session_id=s.id and b.state='active' loop
     perform private.assert_availability(s.org_id,s.center_id,resource.resource_kind,resource.resource_id,s.starts_at,s.ends_at);
    end loop;
    resources_checked:=true;
   end if;
   attendance_result:=entry->>'result';
  end if;

  terms:=private.lesson_terms(s.org_id,v.id);
  insert into core.attendance_entries(id,org_id,center_id,reservation_id,result,blocked_reason,consumes_on_close,policy_snapshot)
  values(private.new_id(ids,20+i),s.org_id,s.center_id,v.id,attendance_result,case when blocked then entry->>'reason' end,
   private.lesson_consumes(s.org_id,v.id,attendance_result,terms),terms)
  on conflict(org_id,reservation_id) do update set result=excluded.result,blocked_reason=excluded.blocked_reason,
   consumes_on_close=excluded.consumes_on_close,policy_snapshot=excluded.policy_snapshot,version=core.attendance_entries.version+1;
  update core.reservations q set eligibility_snapshot=facts,version=q.version+1 where q.org_id=s.org_id and q.id=v.id returning q.version into row_version;
  i:=i+1;
  if batch then related:=related||jsonb_build_array(jsonb_build_object('type','reservations','id',v.id));end if;
 end loop;
 -- The published session version advances once per row. Write that version once.
 update core.sessions q set version=q.version+i where q.org_id=s.org_id and q.id=s.id returning q.version into session_version;
 if batch then
  return jsonb_build_object('primary_id',s.id,'subject','sessions','audit',jsonb_build_object('entries',entries),
   'data',jsonb_build_object('operation_id',operation,'primary_id',s.id,'version',session_version,'replayed',false,'related',related));
 end if;
 return jsonb_build_object('primary_id',v.id,'subject','reservations',
  'audit',jsonb_build_object('request',r,'protected_obligations',null,'right_effects','[]'::jsonb),
  'data',jsonb_build_object('operation_id',operation,'primary_id',v.id,'version',row_version,'replayed',false,'related','[]'::jsonb));
end$$;

revoke all on function private.lesson_deficit_lock_key(uuid,uuid,uuid,uuid),private.lock_attendance_closure_rights(core.sessions),
 private.write_attendance_draft(core.sessions,text,jsonb,uuid,uuid[]) from public,anon,authenticated;
grant execute on function private.lesson_deficit_lock_key(uuid,uuid,uuid,uuid),private.lock_attendance_closure_rights(core.sessions),
 private.write_attendance_draft(core.sessions,text,jsonb,uuid,uuid[]) to service_role;

do $migration$
declare
 authority text:=pg_get_functiondef('private.operation_organization_authority(text,jsonb,uuid,uuid,uuid,jsonb,boolean,boolean)'::regprocedure);
 commands text:=$anchor$  'reservation_cancel_v1','waitlist_join_v1','waitlist_leave_v1','seat_offer_accept_v1','seat_offer_reject_v1',$anchor$;
 command_body text:=pg_get_functiondef('private.lesson_dispatch(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure);
 session_lookup text:=$anchor$  select * into s from core.sessions q where q.org_id=org and q.id=coalesce((r->>'session_id')::uuid,(select v.session_id from core.reservations v where v.org_id=org and v.id=(r->>'reservation_id')::uuid)) and q.center_id=center for update;$anchor$;
 draft_start integer:=strpos(command_body,$anchor$  if op='attendance_mark_v1' and r?'entries' then$anchor$);
 close_start integer:=strpos(command_body,$anchor$  elsif op='attendance_close_v1' then$anchor$);
 draft_body text:=substr(command_body,draft_start,close_start-draft_start);
 request_body text:=pg_get_functiondef('private.attendance_request_write(jsonb,uuid,uuid,uuid,uuid,uuid)'::regprocedure);
 lock_request text:='perform 1 from core.sessions q where q.org_id=org and q.id=s.id for update;';
begin
 if cardinality(string_to_array(authority,commands))<>2 or cardinality(string_to_array(command_body,session_lookup))<>2
  or cardinality(string_to_array(command_body,';facts jsonb;'))<>2 or cardinality(string_to_array(request_body,lock_request))<>2
  or draft_start=0 or close_start<=draft_start or encode(extensions.digest(draft_body,'sha256'),'hex')<>'2ae81a00016dbd486b30e7929b7dd8cd62f21ec0a768c625012badf744c6ed5a'
 then raise exception 'Attendance routing or writer definitions have changed';end if;

 -- Corrections still validate a preview bound to cross-session financial dependencies.
 execute replace(authority,commands,commands||$new$
  'attendance_get_v1','attendance_start_v1','attendance_mark_v1','attendance_block_v1','attendance_close_v1','attendance_correction_request_v1',$new$);
 command_body:=replace(command_body,';facts jsonb;',';attendance_session_id uuid;');
 command_body:=replace(command_body,session_lookup,$new$  attendance_session_id:=coalesce((r->>'session_id')::uuid,(select q.session_id from core.reservations q where q.org_id=org and q.id=(r->>'reservation_id')::uuid));
  if op='attendance_get_v1' then
   select q.* into s from core.sessions q where q.org_id=org and q.center_id=center and q.id=attendance_session_id for share;
  elsif op<>'attendance_correct_apply_v1' then
   select q.* into s from core.sessions q where q.org_id=org and q.center_id=center and q.id=attendance_session_id for update;
  end if;$new$);
 command_body:=replace(command_body,draft_body||'  elsif op=''attendance_close_v1'' then',$new$  if op in ('attendance_mark_v1','attendance_block_v1') then
   return private.write_attendance_draft(s,op,r,operation,ids);
  elsif op='attendance_close_v1' then
   perform private.lock_attendance_closure_rights(s);$new$);
 execute command_body;

 execute replace(request_body,lock_request,'select q.* into s from core.sessions q where q.org_id=org and q.center_id=center and q.id=s.id for update;');
end$migration$;

commit;
