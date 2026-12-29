CREATE OR REPLACE FUNCTION private.process_session_reservation(operation text, r jsonb, org uuid, center uuid, actor_person uuid, center_manager boolean, reservation_id uuid, operation_id uuid, ids uuid[], allocation_offset integer, check_only boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 s core.sessions;
 resource record;
 target uuid;
 window_policy jsonb;
 cancel_policy_id uuid;
 selected_sale uuid;
 selected_product uuid;
 capacity_delta jsonb;
 can_book_for_others boolean := center_manager or private.staff_grant(org,actor_person,center,'reservation.write');
begin
 if r->>'mode'='priority' then perform private.require_feature(org,'F10');end if;
 if r->>'mode'='flexible' and not can_book_for_others and exists(
  select 1 from core.sessions x where x.org_id=org and x.id=(r->>'session_id')::uuid and x.format='group'
 ) then perform private.require_feature(org,'F11');end if;

 if check_only then
 select * into s from core.sessions x where x.org_id=org and x.center_id=center and x.id=(r->>'session_id')::uuid;
 else
 select * into s from core.sessions x where x.org_id=org and x.center_id=center and x.id=(r->>'session_id')::uuid for update;
 end if;
 if not found then perform private.fail('NOT_FOUND');end if;
 if s.state<>'planned' then perform private.fail('INVALID_STATE_TRANSITION');end if;
 perform private.assert_studio_open(org,center,s.starts_at,s.ends_at);
 perform private.assert_availability(org,center,'room',b.resource_id,s.starts_at,s.ends_at)
 from core.resource_bookings b where b.org_id=org and b.session_id=s.id and b.state='active' and b.resource_kind='room';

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

 if operation='waitlist_join_v1' then
  -- A waitlist request fills no place and is only needed when capacity blocks booking.
  begin
   perform private.capacity_check_locked_session(s,r->>'booking_category',false);
   perform private.fail('INVALID_STATE_TRANSITION');
  exception when sqlstate 'P0001' then
   if sqlerrm<>'CAPACITY_FULL' then raise;end if;
  end;
 elsif not check_only then
  capacity_delta := private.capacity_check_locked_session(s,r->>'booking_category',operation='reservation_capacity_override_v1');
 end if;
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

 if not check_only then
  insert into core.reservations(id,org_id,center_id,session_id,person_id,mode,state,policy_version_id,source_sale_id)
  values(reservation_id,org,center,s.id,target,r->>'mode','active',cancel_policy_id,(r->>'source_sale_id')::uuid);
 end if;
 begin
  selected_sale := private.select_or_reserve_right(org,target,(r->>'source_sale_id')::uuid,s.id,null,null,reservation_id,operation_id,ids,allocation_offset,check_only);
 exception when sqlstate 'P0001' then
  if SQLERRM<>'ENTITLEMENT_UNAVAILABLE' then raise;end if;
  selected_sale := (r->>'source_sale_id')::uuid;
  if selected_sale is not null and not exists(
   select 1 from core.sales x where x.org_id=org and x.id=selected_sale and private.p07_same_person(org,x.person_id,target)
    and private.lesson_scope_matches(org,s.id,x.product_version_id)
  ) then raise;end if;
  perform private.check_or_reserve_negative(org,target,s.id,reservation_id,ids,allocation_offset,check_only);
 end;
 if check_only then
  select sale.product_version_id into selected_product from core.sales sale where sale.org_id=org and sale.id=selected_sale;
  perform private.p05_assert_documents(org,center,target,jsonb_build_object(
   'gate','reservation','subject',jsonb_build_object('type','sessions','id',s.id),
   'product_version_id',selected_product));
  return jsonb_build_object('kind',case when selected_sale is null then 'negative_credit' else 'sale' end,
   'sale_id',selected_sale,'product_version_id',selected_product);
 end if;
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
end$function$;
