begin;

alter table core.event_payment_preparations
 drop constraint event_payment_preparations_state_check,
 add constraint event_payment_preparations_state_check check(state in ('prepared','registered','capacity_closed','event_cancelled','withdrawn')),
 add constraint withdrawn_preparation_has_no_registration check(state<>'withdrawn' or registration_id is null);

create function pg_temp.change_rule(body text, target regprocedure, old_text text, new_text text)
returns text language plpgsql as $change$
begin
 if array_length(string_to_array(body,old_text),1) <> 2 then
  raise exception 'Unexpected definition of % at %', target,left(old_text,96);
 end if;
 return replace(body,old_text,new_text);
end $change$;

create function private.sale_active_at(s core.sales,at_time timestamptz) returns boolean
language sql stable set search_path='' as $$
 select s.id is not null and s.state='active' and s.valid_from<=at_time and (s.valid_until is null or s.valid_until>at_time)
  and exists(select 1 from core.entitlement_accounts a where a.org_id=s.org_id and a.sale_id=s.id and a.state='active')
  and not exists(select 1 from core.freezes f where f.org_id=s.org_id and f.sale_id=s.id and f.state<>'cancelled'
   and f.starts_at<=at_time and coalesce(f.actual_end,f.planned_end)>at_time);
$$;

revoke all on function private.sale_active_at(core.sales,timestamptz) from public, anon, authenticated;
grant execute on function private.sale_active_at(core.sales,timestamptz) to service_role;

do $migration$
declare target regprocedure := 'private.preparation_view(uuid,uuid)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$'amount_minor',d.amount_minor::text$before$,
$after$'seat_confirmation_stage','registration','seat_state',case when p.state='registered' and exists(
  select 1 from core.event_registrations er where er.org_id=p.org_id and er.center_id=p.center_id and er.event_id=p.event_id and er.id=p.registration_id and er.state='active')
  then 'registered' else 'not_reserved' end,'amount_minor',d.amount_minor::text$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.event_debt_closed(uuid,uuid)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$'capacity_closed','event_cancelled'$before$,
$after$'capacity_closed','event_cancelled','withdrawn'$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$ if p_operation='negative_limit_set_v1' and not private.personal_negative_limits_enabled$before$,
$after$ if p_operation='event_registration_cancel_v1' and r?'preparation_id' then
  perform private.assert_operation_center_manager(cm);
  if r?'registration_id' or coalesce(btrim(r->>'reason'),'')='' then perform private.fail('VALIDATION_FAILED');end if;
  if not exists(select 1 from core.event_payment_preparations p where p.org_id=org and p.center_id=center and p.id=(r->>'preparation_id')::uuid)
   then perform private.fail('NOT_FOUND');end if;
 end if;
 if p_operation='negative_limit_set_v1' and not private.personal_negative_limits_enabled$after$);
 sql := pg_temp.change_rule(sql,target,
$before$ when 'event_registration_cancel_v1' then
  select * into reg from core.event_registrations where org_id=org and center_id=center and id=(r->>'registration_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if not cm and not private.staff_grant(org,person,center,'reservation.write') and reg.person_id<>person then perform private.fail('FORBIDDEN');end if;
  if reg.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if reg.state<>'active' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  select * into e from core.events where org_id=org and id=reg.event_id;
  -- Capture after the shared org gate; no user supplied time and no actual-start inference.
  cancel_at:=clock_timestamp();
  cancel_basis:=jsonb_build_object('cancelled_at',cancel_at,'planned_starts_at',e.starts_at,
   'phase',private.participant_cancel_phase(e.starts_at,cancel_at),'rule','planned_start_v1');
  -- Participant cancellation preserves existing monetary journals. At/after planned start
  -- no refund, adjustment or credit may be introduced; package terms remain independent.
  do_consume:=case when cancel_at<e.starts_at-make_interval(mins=>coalesce((reg.terms_snapshot#>>'{cancellation,cutoff_minutes}')::int,0)) then reg.terms_snapshot#>>'{cancellation,before_cutoff}'='consume' else reg.terms_snapshot#>>'{cancellation,after_cutoff}'='consume' end;
  perform private.set_right_state(org,reg.id,null,do_consume,operation_id,p_ids,idx,false);
  record_id:=reg.id;update core.event_registrations set state='cancelled',participant_cancellation=cancel_basis,version=version+1 where id=record_id returning version into version_n;
  update core.events set version=version+1 where id=e.id;subject:='event_registrations';
$before$,
$after$ when 'event_registration_cancel_v1' then
  if r?'preparation_id' then
   select * into prep from core.event_payment_preparations where org_id=org and center_id=center and id=(r->>'preparation_id')::uuid for update;
   if prep.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
   if prep.state<>'prepared' or prep.registration_id is not null then perform private.fail('INVALID_STATE_TRANSITION');end if;
   entry:=private.cancel_event_debt(org,prep.debt_id,operation_id,p_ids,idx,r->>'reason');
   update core.event_payment_preparations set state='withdrawn',version=version+1 where org_id=org and id=prep.id returning version into version_n;
   update core.events set version=version+1 where org_id=org and center_id=center and id=prep.event_id;
   subject:='event_payment_preparations';record_id:=prep.id;audit_delta:=entry;
  else
  select * into reg from core.event_registrations where org_id=org and center_id=center and id=(r->>'registration_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if not cm and not private.staff_grant(org,person,center,'reservation.write') and reg.person_id<>person then perform private.fail('FORBIDDEN');end if;
  if reg.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if reg.state<>'active' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  select * into e from core.events where org_id=org and id=reg.event_id;
  -- Capture after the shared org gate; no user supplied time and no actual-start inference.
  cancel_at:=clock_timestamp();
  cancel_basis:=jsonb_build_object('cancelled_at',cancel_at,'planned_starts_at',e.starts_at,
   'phase',private.participant_cancel_phase(e.starts_at,cancel_at),'rule','planned_start_v1');
  -- Participant cancellation preserves existing monetary journals. At/after planned start
  -- no refund, adjustment or credit may be introduced; package terms remain independent.
  do_consume:=case when cancel_at<e.starts_at-make_interval(mins=>coalesce((reg.terms_snapshot#>>'{cancellation,cutoff_minutes}')::int,0)) then reg.terms_snapshot#>>'{cancellation,before_cutoff}'='consume' else reg.terms_snapshot#>>'{cancellation,after_cutoff}'='consume' end;
  perform private.set_right_state(org,reg.id,null,do_consume,operation_id,p_ids,idx,false);
  record_id:=reg.id;update core.event_registrations set state='cancelled',participant_cancellation=cancel_basis,version=version+1 where id=record_id returning version into version_n;
  update core.events set version=version+1 where id=e.id;subject:='event_registrations';
  end if;
$after$);
 sql := pg_temp.change_rule(sql,target,
$before$ if p_operation='management_state_get_v1' and r->>'operation'='permission_set_v1' then$before$,
$after$ if p_operation='management_state_get_v1' and r->>'operation'='student_deactivate_v1'
  and r#>'{selector,key,include_payment_blocker}'='true'::jsonb then
  target:=(r#>>'{selector,key,person_id}')::uuid;
  perform private.p06_original_authorize('student_deactivate_v1',jsonb_build_object('client_api_version',1,'request_id',r->'request_id','org_id',org,'center_id',center,'person_id',target),p_actor_auth_id,p_session_id,p_ids);
  if not exists(select 1 from private.person_center_relationships cr where cr.org_id=org and cr.center_id=center and cr.person_id=target and cr.kind='student' and cr.state='active')
   then perform private.fail('NOT_FOUND');end if;
  select jsonb_build_object('preparation_id',p.id,'event_id',p.event_id,'version',p.version) into entry
   from core.event_payment_preparations p where p.org_id=org and p.center_id=center and p.person_id=target and p.state='prepared' order by p.created_at,p.id limit 1;
  out:=jsonb_build_object('items','[]'::jsonb,'next_cursor',null,'as_of',statement_timestamp())||
    case when entry is null then '{}'::jsonb else jsonb_build_object('first_blocking_preparation',entry) end;
  return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation'='permission_set_v1' then$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.available_for(uuid,uuid,timestamptz)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$ if not found or s.state<>'active' or at_time<s.valid_from or (s.valid_until is not null and at_time>=s.valid_until) or not exists(select 1 from core.entitlement_accounts where org_id=org and sale_id=s.id and state='active') then return 0;end if;
 if exists(select 1 from core.freezes f where f.org_id=org and f.sale_id=s.id and f.state<>'cancelled' and f.starts_at<=at_time and coalesce(f.actual_end,f.planned_end)>at_time) then return 0;end if;
$before$,
$after$ if not private.sale_active_at(s,at_time) then return 0;end if;
$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.event_package_eligible(uuid,uuid,uuid,jsonb,uuid)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$ and private.available_for(org,s.id,e.starts_at)>=1$before$,
$after$ and private.sale_active_at(s,e.starts_at)$after$);
 execute sql;
end $migration$;

drop function pg_temp.change_rule(text,regprocedure,text,text);

notify pgrst, 'reload schema';

commit;
