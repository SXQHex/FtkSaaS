begin;

alter table core.waitlist_entries add column reservation_source_at_join jsonb;
comment on column core.waitlist_entries.reservation_source_at_join is
 'Server-verified source at admission, without a hold. Null for entries created before qualification.';

-- Both paths use the same package order, availability and effective negative
-- limit. Only a confirmed reservation locks and writes the entitlement ledger.
CREATE OR REPLACE FUNCTION private.select_or_reserve_right(org uuid, person uuid, requested_sale uuid, target_session uuid, target_event uuid, registration uuid, reservation uuid, op uuid, ids uuid[], offset_i integer, check_only boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare at_time timestamptz;s core.sales;p core.product_versions; e core.events;candidate uuid;av bigint;
begin
 if target_event is not null then
  select * into e from core.events where org_id=org and id=target_event;
  at_time:=e.starts_at;
 else select starts_at into at_time from core.sessions where org_id=org and id=target_session;end if;
 for s in select * from core.sales where org_id=org and private.p07_same_person(org,person_id,person) and state='active' and (requested_sale is null or id=requested_sale)
 order by valid_until asc nulls last,created_at,id loop
  select * into p from core.product_versions where org_id=org and id=s.product_version_id;
  if target_event is not null then
   if not private.event_package_scope_matches(org,target_event,p.id) or not (e.terms->'allowed_product_version_ids' @> to_jsonb(array[p.id::text])) then continue;end if;
   if coalesce((e.terms->>'full_payment_required')::bool,false) and exists(select 1 from core.debts d where d.org_id=org and d.sale_id=s.id and private.debt_remaining(org,d.id)>0) then continue;end if;
  elsif not private.lesson_scope_matches(org,target_session,p.id) then continue;
  end if;
  if not check_only then
   perform 1 from core.entitlement_accounts where org_id=org and sale_id=s.id for update;
  end if;
  av:=private.available_for(org,s.id,at_time);
  if av<1 then continue;end if;
  if check_only then return s.id;end if;
  insert into core.entitlement_allocations(id,org_id,sale_id,reservation_id,event_registration_id,quantity,state)
   values(private.new_id(ids,offset_i),org,s.id,reservation,registration,1,'reserved');
  insert into core.entitlement_movements(id,org_id,sale_id,person_id,reservation_id,event_registration_id,kind,quantity,operation_id)
   values(private.new_id(ids,offset_i+1),org,s.id,person,reservation,registration,'reserve',1,op);
  update core.entitlement_accounts set balance_version=balance_version+1,version=version+1 where org_id=org and sale_id=s.id;
  if p.kind='timed' and p.quota is not null then perform private.ensure_quota(org,s.id,at_time,private.new_id(ids,offset_i+2)); end if;
  return s.id;
 end loop;
 if requested_sale is not null and target_event is not null and exists(select 1 from core.sales s where s.org_id=org and s.id=requested_sale and private.p07_same_person(org,s.person_id,person) and not private.event_package_scope_matches(org,target_event,s.product_version_id)) then perform private.fail('CLASS_ACCESS_DENIED');end if;
 perform private.fail('ENTITLEMENT_UNAVAILABLE');
 return null;
end$function$;

create or replace function private.reserve_right(org uuid, person uuid, requested_sale uuid, target_session uuid, target_event uuid, registration uuid, reservation uuid, op uuid, ids uuid[], offset_i integer)
returns uuid language sql security invoker set search_path='' as $function$
 select private.select_or_reserve_right(org,person,requested_sale,target_session,target_event,registration,reservation,op,ids,offset_i,false)
$function$;

CREATE OR REPLACE FUNCTION private.check_or_reserve_negative(org uuid, target uuid, session uuid, reservation uuid, ids uuid[], offset_i integer, check_only boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare ses core.sessions;lim bigint;upper_n bigint;used bigint;v jsonb;valuation_id uuid;
begin
 select * into ses from core.sessions where org_id=org and id=session;

 if not check_only then
  perform private.lock_lesson_deficit(org,ses.center_id,target,ses.discipline_id);
 end if;
 v:=private.lesson_limits(org,ses.center_id,target,ses.discipline_id);
 lim:=(v->>'effective_limit')::bigint;upper_n:=(v->>'upper_limit')::bigint;
 if lim is null or (lim=0 and upper_n is null) then perform private.fail('ENTITLEMENT_UNAVAILABLE');end if;
 if upper_n is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 used:=(v->>'reserved_deficit')::bigint+(v->>'consumed_deficit')::bigint;
 if used+1>lim then perform private.fail('CREDIT_LIMIT_EXCEEDED');end if;
 select p.value,p.id into v,valuation_id from private.valuation_at(org,ses.center_id,ses.discipline_id,ses.format,clock_timestamp()) p; if v is null and exists(select 1 from private.policy_at(org,ses.center_id,'negative_valuation',clock_timestamp()) configured where configured.id is not null) then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 if check_only then return;end if;
 insert into core.credit_deficits(id,org_id,person_id,reservation_id,quantity,state,center_id,discipline_id,session_id) values(private.new_id(ids,offset_i),org,target,reservation,1,'reserved',ses.center_id,ses.discipline_id,session);
 if v is not null then update core.reservations set negative_basis_minor=(v->>'amount_minor')::bigint,negative_basis_currency=v->>'currency',negative_basis_policy_id=valuation_id where id=reservation and source_sale_id is null;end if;
end$function$;

create or replace function private.reserve_negative(org uuid, target uuid, session uuid, reservation uuid, ids uuid[], offset_i integer)
returns void language sql security invoker set search_path='' as $function$
 select private.check_or_reserve_negative(org,target,session,reservation,ids,offset_i,false)
$function$;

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

 if check_only then
  -- A waitlist request fills no place and is only needed when capacity blocks booking.
  begin
   perform private.capacity_check_locked_session(s,r->>'booking_category',false);
   perform private.fail('INVALID_STATE_TRANSITION');
  exception when sqlstate 'P0001' then
   if sqlerrm<>'CAPACITY_FULL' then raise;end if;
  end;
 else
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

create or replace function private.create_session_reservation(operation text, r jsonb, org uuid, center uuid, actor_person uuid, center_manager boolean, reservation_id uuid, operation_id uuid, ids uuid[], allocation_offset integer)
returns jsonb language sql security invoker set search_path='' as $function$
 select private.process_session_reservation(operation,r,org,center,actor_person,center_manager,reservation_id,operation_id,ids,allocation_offset,false)
$function$;

CREATE OR REPLACE FUNCTION private.p01_wait_command(op text, r jsonb, org uuid, center uuid, auth_id uuid, auth_session uuid, operation uuid, ids uuid[], actor_person uuid, center_manager boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 s core.sessions;
 w core.waitlist_entries;
 o core.seat_offers;
 entity_id uuid:=private.new_id(ids,2);
 ver bigint:=1;
 answer jsonb;
 reservation_id uuid;
 related jsonb:='[]';
 source_at_join jsonb;
begin
 select * into s from core.sessions where org_id=org and center_id=center and id=(r->>'session_id')::uuid for update;
 if not found then perform private.fail('NOT_FOUND');end if;
 if op='waitlist_join_v1' then
  perform private.p01_wait_window(org,s);
  if s.class_id is not null and not coalesce((
   select c.waitlist_enabled from core.classes c where c.org_id=org and c.id=s.class_id
  ),false) then perform private.fail('OFFER_UNAVAILABLE');end if;
  if (s.category_capacities is not null and (r->>'booking_category' is null or not s.category_capacities ? (r->>'booking_category'))) or (s.category_capacities is null and r->>'booking_category' is not null) then perform private.fail('VALIDATION_FAILED');end if;
  if exists(select 1 from core.waitlist_entries where org_id=org and session_id=s.id and person_id=(r->>'person_id')::uuid and state in ('waiting','offered')) then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
  source_at_join:=private.process_session_reservation('waitlist_join_v1',r||'{"mode":"flexible"}'::jsonb,
   org,center,actor_person,center_manager,null,null,null,null,true);
  insert into core.waitlist_entries(id,org_id,center_id,session_id,person_id,joined_at,state,booking_category,reservation_source_at_join)
  values(entity_id,org,center,s.id,(r->>'person_id')::uuid,clock_timestamp(),'waiting',r->>'booking_category',source_at_join);
 elsif op='waitlist_leave_v1' then
  select * into w from core.waitlist_entries where org_id=org and center_id=center and id=(r->>'entry_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if w.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if w.state not in ('waiting','offered') then perform private.fail('INVALID_STATE_TRANSITION');end if;
  entity_id:=w.id;update core.waitlist_entries set state='left',version=version+1 where org_id=org and id=w.id returning version into ver;
  update core.seat_offers set state='withdrawn',version=version+1 where org_id=org and entry_id=w.id and state='active';
 else
  select * into o from core.seat_offers where org_id=org and center_id=center and id=(r->>'offer_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if o.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if o.state<>'active' or o.expires_at<=clock_timestamp() or s.state<>'planned' then perform private.fail('OFFER_UNAVAILABLE');end if;
  if op='seat_offer_accept_v1' then perform private.p01_wait_window(org,s);end if;
  select * into w from core.waitlist_entries where org_id=org and id=o.entry_id for update;
  if w.state<>'offered' then perform private.fail('OFFER_UNAVAILABLE');end if;
  entity_id:=o.id;
  if op='seat_offer_reject_v1' then
   update core.seat_offers set state='rejected',version=version+1 where org_id=org and id=o.id returning version into ver;
   update core.waitlist_entries set state='closed',version=version+1 where org_id=org and id=w.id;
  else
   -- Replace this offer's held place inside the same organization/session lock.
   -- Failure of the nested guarded writer restores the original offer and expiry.
   update core.seat_offers set state='accepted',version=version+1 where org_id=org and id=o.id returning version into ver;
   answer:=private.execute_operation('reservation_create_v1',jsonb_build_object('client_api_version',1,'request_id',r->'request_id','org_id',org,'center_id',center,'operation_key',private.new_id(ids,61),'session_id',s.id,'person_id',o.person_id,'mode','flexible','booking_category',o.booking_category),auth_id,auth_session,ids[65:cardinality(ids)],null);
   if answer->>'_internal_retry'='uuid_bank_exhausted' then raise exception using errcode='54000',message='UUID_BANK_EXHAUSTED';end if;
   if not coalesce((answer->>'ok')::bool,false) then perform private.fail(answer#>>'{error,code}');end if;
   reservation_id:=(answer#>>'{data,primary_id}')::uuid;
   perform private.p01_request_documents(org,reservation_id);
   update core.waitlist_entries set state='converted',version=version+1 where org_id=org and id=w.id;
   related:=jsonb_build_array(jsonb_build_object('type','reservations','id',reservation_id));
  end if;
 end if;
 return jsonb_build_object('operation_id',operation,'primary_id',entity_id,'version',ver,'replayed',false,'related',related);
end$function$;

-- Keep the private admission snapshot out of existing member and management
-- response shapes, and keep pending session cancellation previews compatible.
do $migration$
declare
 routine regprocedure;
 definition text;
 before_text text;
 after_text text;
begin
 for routine,before_text,after_text in
  select * from (values
   ('private.p01_wait_page(jsonb,uuid,uuid,uuid)'::regprocedure,
    'to_jsonb(w)-''org_id''','to_jsonb(w)-''org_id''-''reservation_source_at_join'''),
   ('private.member_waitlist_directory'::regproc::regprocedure,
    'to_jsonb(z.w)-''org_id''','to_jsonb(z.w)-''org_id''-''reservation_source_at_join'''),
   ('private.session_waitlist_directory(jsonb,uuid,uuid,uuid,uuid)'::regprocedure,
    'to_jsonb(z.w)-''org_id''','to_jsonb(z.w)-''org_id''-''reservation_source_at_join'''),
   ('private.p02_session_dispatch'::regproc::regprocedure,
    'jsonb_agg(to_jsonb(w) order by w.id)','jsonb_agg(to_jsonb(w)-''reservation_source_at_join'' order by w.id)'),
   ('private.execute_schedule_operation'::regproc::regprocedure,
    'private.p01_wait_command(p_operation,r,org,center,p_actor_auth_id,p_session_id,operation_id,p_ids)',
    'private.p01_wait_command(p_operation,r,org,center,p_actor_auth_id,p_session_id,operation_id,p_ids,person,cm)')
  ) patches(routine,before_text,after_text)
 loop
  definition:=pg_get_functiondef(routine);
  if cardinality(string_to_array(definition,before_text))<>2 then
   raise exception 'Unexpected routine definition: %',routine;
  end if;
  execute replace(definition,before_text,after_text);
 end loop;
end $migration$;

drop function private.p01_wait_command(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[]);

revoke all on function
 private.select_or_reserve_right(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],integer,boolean),
 private.check_or_reserve_negative(uuid,uuid,uuid,uuid,uuid[],integer,boolean),
 private.process_session_reservation(text,jsonb,uuid,uuid,uuid,boolean,uuid,uuid,uuid[],integer,boolean),
 private.p01_wait_command(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],uuid,boolean)
 from public,anon,authenticated;
grant execute on function
 private.select_or_reserve_right(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],integer,boolean),
 private.check_or_reserve_negative(uuid,uuid,uuid,uuid,uuid[],integer,boolean),
 private.process_session_reservation(text,jsonb,uuid,uuid,uuid,boolean,uuid,uuid,uuid[],integer,boolean),
 private.p01_wait_command(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],uuid,boolean)
 to service_role;

commit;
