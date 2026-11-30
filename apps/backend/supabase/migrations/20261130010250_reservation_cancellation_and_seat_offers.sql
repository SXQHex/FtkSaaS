begin;

create function private.cancel_session_reservation(
 org uuid, center uuid, sid uuid, r jsonb, op uuid, ids uuid[], allocation_offset integer
) returns bigint language plpgsql security invoker set search_path='' as $$
declare
 booking core.reservations;
 starts timestamptz;
 terms jsonb;
 consume boolean;
 new_version bigint;
begin
 -- Booking, queue and offer writers take the session before its child rows.
 select s.starts_at into starts from core.sessions s where s.org_id=org and s.center_id=center and s.id=sid for update;
 if not found then perform private.fail('NOT_FOUND');end if;
 select v.* into booking from core.reservations v where v.org_id=org and v.center_id=center
  and v.session_id=sid and v.id=(r->>'reservation_id')::uuid for update;
 if not found then perform private.fail('NOT_FOUND');end if;
 if booking.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 if booking.state<>'active' then perform private.fail('INVALID_STATE_TRANSITION');end if;
 select coalesce(p.value->'terms',p.value) into terms from core.policy_versions p
 where p.org_id=org and p.id=booking.policy_version_id;
 terms:=coalesce(terms->'terms',terms);
 consume:=case when now()<starts-make_interval(mins=>coalesce((terms->>'cutoff_minutes')::integer,0))
  then terms->>'before_cutoff'='consume' else terms->>'after_cutoff'='consume' end;
 perform private.set_right_state(org,null,booking.id,consume,op,ids,allocation_offset,false);
 update core.reservations v set state='cancelled',cancellation_reason=r->>'reason',version=v.version+1
 where v.org_id=org and v.id=booking.id returning v.version into new_version;
 return new_version;
end$$;

-- A release in one session and a new deficit in another share this allowance.
create function private.lock_lesson_deficit(org uuid,center uuid,target uuid,discipline uuid)
returns void language sql volatile security invoker set search_path='' as $$
 select pg_advisory_xact_lock(hashtextextended('reservation.negative.'||org||'.'||center||'.'||
  private.p07_person_root(org,target)||'.'||discipline,0))
$$;

revoke all on function private.cancel_session_reservation(uuid,uuid,uuid,jsonb,uuid,uuid[],integer),
 private.lock_lesson_deficit(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.cancel_session_reservation(uuid,uuid,uuid,jsonb,uuid,uuid[],integer),
 private.lock_lesson_deficit(uuid,uuid,uuid,uuid) to service_role;

-- Modify the reviewed portions of the existing routines without changing their ACLs.
create function pg_temp.patch_offer_routine(
 signature regprocedure,previous text,replacement text,also_previous text default null,also_replacement text default null
)
returns void language plpgsql set search_path='' as $$
declare definition text:=pg_get_functiondef(signature);
begin
 if cardinality(string_to_array(definition,previous))<>2 then raise exception 'Unexpected booking source in %',signature;end if;
 definition:=replace(definition,previous,replacement);
 if also_previous is not null then
  if cardinality(string_to_array(definition,also_previous))<>2 then raise exception 'Unexpected booking source in %',signature;end if;
  definition:=replace(definition,also_previous,also_replacement);
 end if;
 execute definition;
end$$;

select pg_temp.patch_offer_routine('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
$old$ person_contacts_visible boolean;$old$,
$new$ person_contacts_visible boolean;
 cancel_session_id uuid;$new$);

select pg_temp.patch_offer_routine('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
$old$ elsif perm_code in ('event.register','reservation.write') then$old$,
$new$ elsif p_operation='reservation_cancel_v1' and r?'reservation_id' then
  select v.person_id,v.session_id into target,cancel_session_id from core.reservations v
  where v.org_id=org and v.center_id=center and v.id=(r->>'reservation_id')::uuid;
  if not found then perform private.fail('NOT_FOUND');end if;
  if not cm and target is distinct from person and not private.staff_grant(org,person,center,'reservation.write') then perform private.fail('FORBIDDEN');end if;
 elsif perm_code in ('event.register','reservation.write') then$new$);

select pg_temp.patch_offer_routine('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
$old$ when 'reservation_cancel_v1' then
  select * into row_record from core.reservations where org_id=org and center_id=center and id=(r->>'reservation_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if not cm and not private.staff_grant(org,person,center,'reservation.write') and row_record.person_id<>person then perform private.fail('FORBIDDEN');end if;
  if row_record.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if row_record.state<>'active' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  select * into ses from core.sessions where org_id=org and id=row_record.session_id;
  select coalesce(value->'terms',value) into terms from core.policy_versions where id=row_record.policy_version_id and org_id=org;
  terms:=coalesce(terms->'terms',terms);
  do_consume:=case when now()<ses.starts_at-make_interval(mins=>coalesce((terms->>'cutoff_minutes')::int,0)) then terms->>'before_cutoff'='consume' else terms->>'after_cutoff'='consume' end;
  perform private.set_right_state(org,null,row_record.id,do_consume,operation_id,p_ids,idx,false);
  record_id:=row_record.id;update core.reservations set state='cancelled',cancellation_reason=r->>'reason',version=version+1 where id=record_id returning version into version_n;subject:='reservations';
$old$,
$new$ when 'reservation_cancel_v1' then
  record_id:=(r->>'reservation_id')::uuid;
  version_n:=private.cancel_session_reservation(org,center,cancel_session_id,r,operation_id,p_ids,idx);
  subject:='reservations';
$new$);

select pg_temp.patch_offer_routine('private.operation_organization_authority(text,jsonb,uuid,uuid,uuid,jsonb,boolean,boolean)',
$old$  'reservation_create_v1','reservation_capacity_override_v1',$old$,
$new$  'reservation_create_v1','reservation_capacity_override_v1',
  'reservation_cancel_v1','waitlist_join_v1','waitlist_leave_v1','seat_offer_accept_v1','seat_offer_reject_v1',$new$);

select pg_temp.patch_offer_routine('private.reserve_negative(uuid,uuid,uuid,uuid,uuid[],integer)',
$old$ perform pg_advisory_xact_lock(hashtextextended('reservation.negative.'||org||'.'||ses.center_id||'.'||
  private.p07_person_root(org,target)||'.'||ses.discipline_id,0)); $old$,
$new$ perform private.lock_lesson_deficit(org,ses.center_id,target,ses.discipline_id);
 $new$);

select pg_temp.patch_offer_routine('private.set_right_state(uuid,uuid,uuid,boolean,uuid,uuid[],integer,boolean)',
$old$  update core.credit_deficits set state=$old$,
$new$  perform private.lock_lesson_deficit(org,d.center_id,d.person_id,d.discipline_id)
  from core.credit_deficits d where d.org_id=org and d.reservation_id=reservation and d.state='reserved';
  update core.credit_deficits set state=$new$);

select pg_temp.patch_offer_routine('private.p01_jobs_claim(uuid,uuid[],integer)',
$old$ perform 1 from core.organizations where id=p_org for update;$old$,
$new$ perform 1 from core.organizations where id=p_org for share;
 -- One worker discovers new jobs. Other claimers can lease already committed work.
 if pg_try_advisory_xact_lock(hashtextextended('p01.job.discovery.'||p_org,0)) then$new$,
$old$ -- Exhausted crashed leases become terminal instead of being silently retried forever.$old$,
$new$ end if;
 -- Exhausted crashed leases become terminal instead of being silently retried forever.$new$);

select pg_temp.patch_offer_routine('private.p01_jobs_claim(uuid,uuid[],integer)',
$old$ update core.outbox_jobs j set state='failed',lease_until=null,version=version+1 from private.p01_jobs c where c.job_id=j.id and c.org_id=p_org and j.state='running' and j.lease_until<=clock_timestamp() and j.attempts>=3;$old$,
$new$ with exhausted as (
  select j.id from core.outbox_jobs j join private.p01_jobs c on c.job_id=j.id and c.org_id=p_org
  where j.org_id=p_org and j.state='running' and j.lease_until<=clock_timestamp() and j.attempts>=3
  order by j.id for update of j skip locked
 ) update core.outbox_jobs j set state='failed',lease_until=null,version=j.version+1 from exhausted x where x.id=j.id;$new$);

select pg_temp.patch_offer_routine('private.p01_worker_execute(text,jsonb,uuid[])',
$old$ perform 1 from core.organizations where id=org for update;$old$,
$new$ if op in ('seat_offer_issue_v1','seat_offer_expire_v1') then
  perform 1 from core.organizations where id=org for share;
 else
  perform 1 from core.organizations where id=org for update;
 end if;$new$);

select pg_temp.patch_offer_routine('private.p01_worker_execute(text,jsonb,uuid[])',
$old$ if job.state<>'running' or job.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;$old$,
$new$ if job.state<>'running' or job.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 if op in ('seat_offer_issue_v1','seat_offer_expire_v1') then
  -- Cleanup jobs can target an individual offer or a whole cancelled session.
  select ss.* into s from core.sessions ss where ss.org_id=org and ss.id=case when op='seat_offer_issue_v1' then c.target_id
   else coalesce((select so.session_id from core.seat_offers so where so.org_id=org and so.id=c.target_id),c.target_id) end
  for update;
  if job.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 end if;$new$);

select pg_temp.patch_offer_routine('private.p01_worker_execute(text,jsonb,uuid[])',
$old$   select ss.* into s from core.sessions ss join core.seat_offers oo on oo.org_id=ss.org_id and oo.session_id=ss.id where oo.org_id=org and oo.id=c.target_id for update of ss;
   if s.id is null then select * into s from core.sessions where org_id=org and id=c.target_id for update;end if;
$old$,
$new$$new$);

select pg_temp.patch_offer_routine('private.p01_worker_execute(text,jsonb,uuid[])',
$old$   select * into s from core.sessions where org_id=org and id=c.target_id for update;
$old$,
$new$$new$);

select pg_temp.patch_offer_routine('private.p01_worker_execute(text,jsonb,uuid[])',
$old$   select (select count(*) from core.reservations where org_id=org and session_id=s.id and state='active')+(select count(*) from core.seat_offers where org_id=org and session_id=s.id and state='active' and expires_at>clock_timestamp())+private.p04_trial_places(org,s.id) into places;$old$,
$new$   places:=private.capacity_holds(org,s.id);$new$);

select pg_temp.patch_offer_routine('private.p01_worker_execute(text,jsonb,uuid[])',
$old$    insert into core.seat_offers(id,org_id,center_id,entry_id,session_id,person_id,expires_at,state) values(entity_id,org,s.center_id,w.id,s.id,w.person_id,close_at,'active');
    update core.seat_offers set booking_category=w.booking_category where org_id=org and id=entity_id;
$old$,
$new$    insert into core.seat_offers(id,org_id,center_id,entry_id,session_id,person_id,expires_at,state,booking_category)
    values(entity_id,org,s.center_id,w.id,s.id,w.person_id,close_at,'active',w.booking_category);
$new$);

select pg_temp.patch_offer_routine('private.p01_wait_command(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[])',
$old$  insert into core.waitlist_entries(id,org_id,center_id,session_id,person_id,joined_at,state) values(entity_id,org,center,s.id,(r->>'person_id')::uuid,clock_timestamp(),'waiting');
  update core.waitlist_entries set booking_category=r->>'booking_category' where org_id=org and id=entity_id;
$old$,
$new$  insert into core.waitlist_entries(id,org_id,center_id,session_id,person_id,joined_at,state,booking_category)
  values(entity_id,org,center,s.id,(r->>'person_id')::uuid,clock_timestamp(),'waiting',r->>'booking_category');
$new$);

drop function pg_temp.patch_offer_routine(regprocedure,text,text,text,text);

commit;
