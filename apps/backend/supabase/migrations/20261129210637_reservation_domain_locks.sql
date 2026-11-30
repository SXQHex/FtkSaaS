begin;

-- Both entry points hold the session row through the reservation and its audit.
create function private.capacity_check_locked_session(
 s core.sessions, category text, override_requested boolean
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 room_limit bigint;
 occupied bigint;
 category_used bigint;
 category_limit bigint;
 delta jsonb := '{}';
begin
 room_limit := private.capacity_room_limit(s.org_id,s.id);
 select h.total,h.matching into occupied,category_used
 from private.capacity_counts(s.org_id,s.id,category,clock_timestamp()) h;
 if room_limit is not null and (s.nominal>room_limit or occupied>=room_limit) then
  perform private.fail('CAPACITY_FULL');
 end if;
 if s.category_capacities is not null then
  if category is null or not s.category_capacities ? category then perform private.fail('VALIDATION_FAILED');end if;
  category_limit := (s.category_capacities->>category)::bigint;
  if category_used>=category_limit then
   if not override_requested then perform private.fail('CAPACITY_FULL');end if;
   delta := jsonb_build_object('category',category,'category_limit',category_limit,
    'category_before',category_used,'category_excess',category_used+1-category_limit);
  end if;
 elsif category is not null then
  perform private.fail('VALIDATION_FAILED');
 end if;
 if occupied>=s.nominal then
  if not override_requested then perform private.fail('CAPACITY_FULL');end if;
  delta := delta || jsonb_build_object('total_limit',s.nominal,'total_before',occupied,'total_excess',occupied+1-s.nominal);
 end if;
 return delta || jsonb_build_object('room_limit',room_limit);
end$$;

-- Offers and trials also use this signature and take the same session lock.
create or replace function private.capacity_check(org uuid,sid uuid,category text,override_requested boolean default false)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s core.sessions;
begin
 select * into s from core.sessions where org_id=org and id=sid for update;
 if not found then perform private.fail('NOT_FOUND');end if;
 return private.capacity_check_locked_session(s,category,override_requested);
end$$;

create function private.create_session_reservation(
 operation text, r jsonb, org uuid, center uuid, actor_person uuid, center_manager boolean,
 reservation_id uuid, operation_id uuid, ids uuid[], allocation_offset integer
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 s core.sessions;
 resource record;
 target uuid;
 window_policy jsonb;
 cancel_policy_id uuid;
 selected_sale uuid;
 capacity_delta jsonb;
 can_book_for_others boolean := center_manager or private.staff_grant(org,actor_person,center,'reservation.write');
begin
 if r->>'mode'='priority' then perform private.require_feature(org,'F10');end if;
 if r->>'mode'='flexible' and not can_book_for_others and exists(
  select 1 from core.sessions x where x.org_id=org and x.id=(r->>'session_id')::uuid and x.format='group'
 ) then perform private.require_feature(org,'F11');end if;

 select * into s from core.sessions x where x.org_id=org and x.center_id=center and x.id=(r->>'session_id')::uuid for update;
 if not found then perform private.fail('NOT_FOUND');end if;
 if s.state<>'planned' then perform private.fail('INVALID_STATE_TRANSITION');end if;
 for resource in
  select b.resource_kind as kind,b.resource_id as id from core.resource_bookings b
   where b.org_id=org and b.session_id=s.id and b.state='active'
  union select 'person',a.person_id from core.session_assignments a
   where a.org_id=org and a.session_id=s.id and a.state='active'
 loop
  perform private.assert_availability(org,center,resource.kind,resource.id,s.starts_at,s.ends_at);
 end loop;

 target := (r->>'person_id')::uuid;
 if r->>'mode'='flexible' then
  select p.value into window_policy from private.policy_at(org,center,'reservation_window',clock_timestamp()) p;
  if window_policy is null or window_policy->>'kind'<>'window' then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  if clock_timestamp()<s.starts_at-make_interval(mins=>(window_policy->>'opens_minutes_before')::int)
   or clock_timestamp()>=s.starts_at-make_interval(mins=>(window_policy->>'closes_minutes_before')::int)
  then perform private.fail('FORBIDDEN');end if;
 end if;
 if operation<>'reservation_capacity_override_v1' and not can_book_for_others
  and (not private.p07_same_person(org,target,actor_person) or r->>'mode'<>'flexible')
 then perform private.fail('FORBIDDEN');end if;
 if not exists(select 1 from private.person_center_relationships cr where cr.org_id=org and cr.center_id=center
  and cr.person_id=target and cr.kind='student' and cr.state='active')
 then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
 if exists(select 1 from core.session_assignments a where a.org_id=org and a.session_id=s.id
  and a.person_id=target and a.duty='assistant' and a.state='active')
 then perform private.fail('ASSISTANT_PARTICIPANT_CONFLICT');end if;
 if exists(select 1 from core.reservations v where v.org_id=org and v.session_id=s.id and v.person_id=target and v.state='active')
 then perform private.fail('RESERVATION_EXISTS');end if;

 capacity_delta := private.capacity_check_locked_session(s,r->>'booking_category',operation='reservation_capacity_override_v1');
 select p.id into cancel_policy_id from private.policy_at(org,center,
  case when s.format='private' then 'student_cancel_private' else 'student_cancel_group' end,clock_timestamp()) p;
 if cancel_policy_id is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 if s.class_id is not null and not (select c.external_open from core.classes c where c.org_id=org and c.id=s.class_id)
  and not exists(select 1 from core.product_scopes sc join core.sales x on x.org_id=sc.org_id and x.product_version_id=sc.product_version_id
   where x.org_id=org and private.p07_same_person(org,x.person_id,target) and sc.class_id=s.class_id
    and private.lesson_scope_matches(org,s.id,x.product_version_id))
 then perform private.fail('CLASS_ACCESS_DENIED');end if;
 if coalesce((select (p.value->>'value')::boolean from private.policy_at(org,center,'debt_booking',clock_timestamp()) p),false)
  and exists(select 1 from core.debts d where d.org_id=org and private.p07_same_person(org,d.person_id,target)
   and private.debt_remaining(org,d.id)>0)
 then perform private.fail('DEBT_BOOKING_BLOCKED');end if;

 insert into core.reservations(id,org_id,center_id,session_id,person_id,mode,state,policy_version_id,source_sale_id)
 values(reservation_id,org,center,s.id,target,r->>'mode','active',cancel_policy_id,(r->>'source_sale_id')::uuid);
 begin
  selected_sale := private.reserve_right(org,target,(r->>'source_sale_id')::uuid,s.id,null,null,reservation_id,operation_id,ids,allocation_offset);
 exception when sqlstate 'P0001' then
  if SQLERRM<>'ENTITLEMENT_UNAVAILABLE' then raise;end if;
  selected_sale := (r->>'source_sale_id')::uuid;
  if selected_sale is not null and not exists(
   select 1 from core.sales x where x.org_id=org and x.id=selected_sale and private.p07_same_person(org,x.person_id,target)
    and private.lesson_scope_matches(org,s.id,x.product_version_id)
  ) then raise;end if;
  perform private.reserve_negative(org,target,s.id,reservation_id,ids,allocation_offset);
 end;
 update core.reservations set source_sale_id=selected_sale, booking_category=r->>'booking_category',
  booking_obligation=jsonb_build_object(
   'captured_at',clock_timestamp(),'policies',private.lesson_policy_ids(org,center),
   'limits',private.lesson_limits(org,center,target,s.discipline_id),
   'blocked_policy',case when selected_sale is not null then
      (select x.participation_block_policy_snapshot from core.sales x where x.org_id=org and x.id=selected_sale)
    else (select p.value from private.policy_at(org,center,'participation_block_credit',clock_timestamp()) p) end,
   'debt_participation',coalesce((select (p.value->>'value')::boolean from private.policy_at(org,center,'debt_participation',clock_timestamp()) p),false),
   'obligation',private.lesson_obligation(org,reservation_id))
 where id=reservation_id;
 return capacity_delta;
end$$;

revoke all on function private.capacity_check_locked_session(core.sessions,text,boolean),
 private.create_session_reservation(text,jsonb,uuid,uuid,uuid,boolean,uuid,uuid,uuid[],integer) from public,anon,authenticated;
grant execute on function private.capacity_check_locked_session(core.sessions,text,boolean),
 private.create_session_reservation(text,jsonb,uuid,uuid,uuid,boolean,uuid,uuid,uuid[],integer) to service_role;

do $patch$
declare
 dispatcher text := pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 first_case text := ' when ''reservation_create_v1'',''reservation_capacity_override_v1'' then';
 next_case text := ' when ''reservation_cancel_v1'' then';
 start_pos integer := strpos(dispatcher,first_case);
 end_pos integer := strpos(dispatcher,next_case);
 moved text := substr(dispatcher,start_pos,end_pos-start_pos);
 authority text := pg_get_functiondef('private.operation_organization_authority(text,jsonb,uuid,uuid,uuid,jsonb,boolean,boolean)'::regprocedure);
 read_ops text := 'if data_api or private.is_settings_read_operation(operation) or operation in (';
 starter text := pg_get_functiondef('private.starter_reservation_guard()'::regprocedure);
 plan_lock text := 'perform 1 from core.organizations where id=new.org_id for update;';
 deficit text := pg_get_functiondef('private.reserve_negative(uuid,uuid,uuid,uuid,uuid[],integer)'::regprocedure);
 read_limit text := ' v:=private.lesson_limits(org,ses.center_id,target,ses.discipline_id);';
begin
 if start_pos=0 or end_pos<=start_pos or encode(extensions.digest(moved,'sha256'),'hex')
  <> '6fedca6858f55ab571b5460b23a772f45f1cce6202b09b6706fd228f07320eae'
  or cardinality(string_to_array(authority,read_ops))<>2
  or cardinality(string_to_array(starter,plan_lock))<>2
  or cardinality(string_to_array(deficit,read_limit))<>2 then
  raise exception 'Reservation dispatch, plan guard or negative allowance source changed';
 end if;
 dispatcher := replace(dispatcher,moved,first_case||$route$
  audit_delta:=private.create_session_reservation(p_operation,r,org,center,person,cm,record_id,operation_id,p_ids,idx);
  subject:='reservations';
$route$);
 execute replace(replace(dispatcher,' before_count bigint;',' '),'selected uuid;policy uuid;','selected uuid;');
 -- Suspension, plan changes and permission writers retain the exclusive organization lock.
 execute replace(authority,read_ops,read_ops||$commands$
  'reservation_create_v1','reservation_capacity_override_v1',$commands$);
 -- This trigger reads Starter selections and session scope. The shared lock fences changes to them.
 execute replace(starter,plan_lock,'perform 1 from core.organizations where id=new.org_id for share;');
 -- An empty allowance has no row to lock. Use the same identity and dimensions as lesson_limits.
 execute replace(deficit,read_limit,$lock$
 perform pg_advisory_xact_lock(hashtextextended('reservation.negative.'||org||'.'||ses.center_id||'.'||
  private.p07_person_root(org,target)||'.'||ses.discipline_id,0));$lock$||read_limit);
end$patch$;

commit;
