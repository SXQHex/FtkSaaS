begin;
-- XREQ-120: a member of a weekly series keeps a place in every remaining session of
-- one program. Programs are finite and never gain sessions, so the range is the
-- program itself. Reservations stay ordinary priority reservations; whether one is
-- weekly follows from the range below, not from a second copy of the booking.
create table private.series_memberships(
 id uuid primary key,
 org_id uuid not null,
 center_id uuid not null,
 program_id uuid not null,
 person_id uuid not null,
 starts_at timestamptz not null,
 ends_at timestamptz,
 booking_category text check(booking_category in ('male','female','leader','follower')),
 notify_member boolean not null,
 next_check_at timestamptz,
 version bigint not null default 1 check(version>0),
 created_at timestamptz not null default now(),
 check(ends_at is null or ends_at>=starts_at),
 foreign key(org_id,center_id,program_id) references core.program_versions(org_id,center_id,id) deferrable initially deferred,
 foreign key(org_id,person_id) references core.people(org_id,id) deferrable initially deferred
);
alter table private.series_memberships enable row level security;
create unique index series_membership_open on private.series_memberships(org_id,program_id,person_id) where ends_at is null;
create index series_membership_program on private.series_memberships(org_id,center_id,program_id);
create index series_membership_person on private.series_memberships(org_id,person_id);
create index series_membership_due on private.series_memberships(org_id,next_check_at) where next_check_at is not null;

-- Books every remaining week that can be booked and names the reason for each one
-- that cannot. The caller holds the program's sessions. Automatic runs never pass a
-- waiting member and never take back a week whose place was cancelled on its own.
create function private.series_membership_reserve(m private.series_memberships,operation uuid,automatic boolean) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare s core.sessions;request jsonb;assessment jsonb;bank uuid[];places record;item jsonb;result jsonb:='[]';reason text;held uuid;sale uuid;
begin
 for s in select * from core.sessions q where q.org_id=m.org_id and q.center_id=m.center_id and q.program_id=m.program_id
  and q.starts_at>=m.starts_at and (m.ends_at is null or q.starts_at<m.ends_at) and q.starts_at>clock_timestamp()
  and q.state='planned' and q.attendance_state='open' and q.actual_started_at is null order by q.starts_at,q.id loop
  select * into places from private.session_occupancy(m.org_id,s.id,clock_timestamp());
  item:=jsonb_build_object('session_id',s.id,'interval',jsonb_build_object('starts_at',s.starts_at,'ends_at',s.ends_at),
   'capacity',s.nominal,'occupied',places.total,'credits',0);
  held:=null;
  select v.id into held from core.reservations v where v.org_id=m.org_id and v.session_id=s.id and v.state='active' and private.p07_same_person(m.org_id,v.person_id,m.person_id) limit 1;
  if held is not null then result:=result||jsonb_build_array(item||'{"status":"kept"}');continue;end if;
  if automatic and exists(select 1 from core.reservations v where v.org_id=m.org_id and v.session_id=s.id and v.state='cancelled' and v.mode='priority'
   and v.created_at>=m.created_at and private.p07_same_person(m.org_id,v.person_id,m.person_id)) then continue;end if;
  begin
   if automatic and exists(select 1 from core.waitlist_entries w where w.org_id=m.org_id and w.session_id=s.id and w.state in ('waiting','offered')) then perform private.fail('CAPACITY_FULL');end if;
   if s.category_capacities is not null and m.booking_category is null then perform private.fail('VALIDATION_FAILED');end if;
   request:=jsonb_build_object('session_id',s.id,'person_id',m.person_id,'mode','priority',
    'booking_category',case when s.category_capacities is not null then m.booking_category end);
   perform private.starter_request_guard('reservation_create_v1',request||jsonb_build_object('center_id',m.center_id),m.org_id);
   perform private.capacity_check_locked_session(s,request->>'booking_category',false);
   assessment:=private.process_session_reservation('reservation_create_v1',request,m.org_id,m.center_id,null,true,null,operation,null,1,true);
   -- A weekly place always uses a right the member has; it never opens a negative credit.
   if assessment->>'kind'<>'sale' then perform private.fail('ENTITLEMENT_UNAVAILABLE');end if;
   bank:=private.ops_uuid_bank(12);
   perform private.create_session_reservation('reservation_create_v1',request,m.org_id,m.center_id,null,true,bank[1],operation,bank,2);
   select v.source_sale_id into sale from core.reservations v where v.org_id=m.org_id and v.id=bank[1];
   if sale is null then perform private.fail('ENTITLEMENT_UNAVAILABLE');end if;
   -- The deferred document gate would refuse the whole series, so each week is asked here.
   perform private.p05_assert_documents(m.org_id,m.center_id,m.person_id,jsonb_build_object('gate','reservation','subject',jsonb_build_object('type','reservations','id',bank[1])));
   item:=item||jsonb_build_object('status','reserve','credits',1,'sale_id',sale,'reservation_id',bank[1]);
  exception when sqlstate 'P0001' then
   reason:=case sqlerrm when 'CREDIT_LIMIT_EXCEEDED' then 'ENTITLEMENT_UNAVAILABLE' else sqlerrm end;
   if reason not in ('ENTITLEMENT_UNAVAILABLE','QUOTA_EXCEEDED','DEBT_BOOKING_BLOCKED','DOCUMENT_REQUIRED','CAPACITY_FULL','CLASS_ACCESS_DENIED',
    'RESOURCE_CONFLICT','ASSISTANT_PARTICIPANT_CONFLICT') then raise;end if;
   item:=item||jsonb_build_object('status','blocked','reason',reason);
  end;
  result:=result||jsonb_build_array(item);
 end loop;
 return result;
end$$;

-- Adds the member to the series or ends the membership from the chosen session on.
create function private.series_membership_run(r jsonb,org uuid,center uuid,operation uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare s core.sessions;m private.series_memberships;v record;places record;sessions jsonb:='[]';skipped jsonb;category text:=r->>'booking_category';notify boolean:=(r->>'notify_member')::boolean;
 target uuid:=(r->>'person_id')::uuid;credits bigint;bank uuid[];ranges uuid[];
begin
 -- One lock order for the whole program, shared with the series cancellation.
 perform 1 from core.sessions q where q.org_id=org and q.center_id=center and q.program_id=(select a.program_id from core.sessions a
  where a.org_id=org and a.center_id=center and a.id=(r->>'session_id')::uuid) order by q.id for update;
 select * into s from core.sessions q where q.org_id=org and q.center_id=center and q.id=(r->>'session_id')::uuid;
 if s.id is null then perform private.fail('NOT_FOUND');end if;
 if s.program_id is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 if s.state<>'planned' or s.attendance_state<>'open' or s.actual_started_at is not null or s.starts_at<=clock_timestamp() then perform private.fail('INVALID_STATE_TRANSITION');end if;
 select * into m from private.series_memberships x where x.org_id=org and x.program_id=s.program_id and x.ends_at is null
  and private.p07_same_person(org,x.person_id,target) order by x.id limit 1 for update;
 if r->>'action'='add' then
  if not exists(select 1 from private.person_center_relationships x where x.org_id=org and x.center_id=center and x.person_id=target and x.kind='student' and x.state='active')
  then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
  if m.id is null then
   bank:=private.ops_uuid_bank(1);
   insert into private.series_memberships(id,org_id,center_id,program_id,person_id,starts_at,booking_category,notify_member)
   values(bank[1],org,center,s.program_id,target,s.starts_at,category,notify) returning * into m;
  else
   if m.booking_category is distinct from category then perform private.fail('INVALID_STATE_TRANSITION');end if;
   update private.series_memberships x set starts_at=least(x.starts_at,s.starts_at),notify_member=notify,version=x.version+1 where x.id=m.id returning * into m;
   m.person_id:=target;
  end if;
  sessions:=private.series_membership_reserve(m,operation,false);
  update private.series_memberships x set next_check_at=case when sessions @> '[{"status":"blocked"}]' then clock_timestamp()+interval '1 hour' end where x.id=m.id;
 else
  -- An earlier leave may already have set a later end; every range that reaches past this session is shortened.
  select array_agg(x.id) into ranges from private.series_memberships x where x.org_id=org and x.program_id=s.program_id
   and (x.ends_at is null or x.ends_at>greatest(x.starts_at,s.starts_at)) and private.p07_same_person(org,x.person_id,target);
  if ranges is null then perform private.fail('NOT_FOUND');end if;
  if length(btrim(coalesce(r->>'reason','')))=0 then perform private.fail('VALIDATION_FAILED');end if;
  for v in select q.id session_id,q.starts_at,q.ends_at,q.nominal,b.id,b.version,b.mode,b.source_sale_id from core.sessions q
   join core.reservations b on b.org_id=q.org_id and b.session_id=q.id and b.state='active' and private.p07_same_person(org,b.person_id,target)
   where q.org_id=org and q.center_id=center and q.program_id=s.program_id and q.starts_at>=s.starts_at and q.starts_at>clock_timestamp()
    and exists(select 1 from private.series_memberships x where x.id=any(ranges) and q.starts_at>=x.starts_at and (x.ends_at is null or q.starts_at<x.ends_at))
    and q.state='planned' and q.attendance_state='open' and q.actual_started_at is null order by q.starts_at,q.id,b.id loop
   select * into places from private.session_occupancy(org,v.session_id,clock_timestamp());credits:=0;
   -- A flexible place is the member's own booking and stays.
   if v.mode='priority' then
    perform private.cancel_session_reservation(org,center,v.session_id,jsonb_build_object('reservation_id',v.id,'expected_version',v.version,'reason',r->>'reason'),operation,private.ops_uuid_bank(8),1);
    select coalesce(sum(a.quantity),0) into credits from core.entitlement_allocations a where a.org_id=org and a.reservation_id=v.id and a.state='released';
   end if;
   sessions:=sessions||jsonb_build_array(jsonb_build_object('session_id',v.session_id,'interval',jsonb_build_object('starts_at',v.starts_at,'ends_at',v.ends_at),
    'capacity',v.nominal,'occupied',places.total,'credits',credits,'status',case when v.mode='priority' then 'cancel' else 'kept' end,'reservation_id',v.id)
    ||case when v.source_sale_id is not null then jsonb_build_object('sale_id',v.source_sale_id) else '{}'::jsonb end);
  end loop;
  update private.series_memberships x set ends_at=greatest(x.starts_at,s.starts_at),version=x.version+1 where x.id=any(ranges);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('session_id',q.id,'interval',jsonb_build_object('starts_at',q.starts_at,'ends_at',q.ends_at),
  'reason',case when q.state='cancelled' then 'cancelled' when q.attendance_state<>'open' then 'attendance_closed' else 'started' end) order by q.starts_at,q.id),'[]') into skipped
 from core.sessions q where q.org_id=org and q.center_id=center and q.program_id=s.program_id and q.starts_at>=s.starts_at
  and not (q.state='planned' and q.attendance_state='open' and q.actual_started_at is null and q.starts_at>clock_timestamp());
 if notify then perform private.p02_notice(org,target,s.id,case r->>'action' when 'add' then 'series_membership_added' else 'series_membership_ended' end,operation,private.ops_uuid_bank(2),1);end if;
 return jsonb_build_object('program_id',s.program_id,'class_id',s.class_id,'sessions',sessions,'skipped_sessions',skipped,
  'reserved',(select count(*) from jsonb_array_elements(sessions) x where x->>'status'='reserve'),
  'cancelled',(select count(*) from jsonb_array_elements(sessions) x where x->>'status'='cancel'),
  'blocked',(select count(*) from jsonb_array_elements(sessions) x where x->>'status'='blocked'),
  'credits',(select coalesce(sum((x->>'credits')::bigint),0) from jsonb_array_elements(sessions) x));
end$$;

create function private.series_membership_dispatch(op text,r jsonb,org uuid,center uuid,account uuid,operation uuid,ids uuid[],aux jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare pv core.previews;pp private.preview_payloads;request jsonb:=r;plan jsonb;shown jsonb;dep jsonb;data jsonb;pid uuid:=private.new_id(ids,2);effects jsonb;related jsonb;
begin
 if op='series_membership_apply_v1' then
  select * into pv from core.previews x where x.org_id=org and x.id=(r#>>'{preview,id}')::uuid for update;
  select * into pp from private.preview_payloads x where x.preview_id=pv.id;
  if pv.id is null or pv.state<>'current' or pv.operation<>op or pv.actor_account_id<>account or pp.expires_at<=clock_timestamp()
   or pp.token_hash is distinct from encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex') or (pp.payload->>'center_id')::uuid is distinct from center then perform private.fail('PREVIEW_STALE');end if;
  request:=pp.payload->'request';
  plan:=private.series_membership_run(request,org,center,operation);
 else
  if aux->>'token' is null then perform private.fail('INTEGRITY_VIOLATION');end if;
  -- The preview is the command itself, rolled back: credits spent by one week count for the next.
  begin
   plan:=private.series_membership_run(request,org,center,operation);
   raise exception using errcode='P0999',message='SERIES_PREVIEW';
  exception when sqlstate 'P0999' then null;end;
 end if;
 -- Ids of new reservations differ on every run and places change without changing the outcome.
 select plan||jsonb_build_object('sessions',coalesce(jsonb_agg(case when x->>'status'='reserve' then x-'reservation_id' else x end order by n),'[]')) into shown
 from jsonb_array_elements(plan->'sessions') with ordinality z(x,n);
 select jsonb_build_object('versions',coalesce((select jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','sessions','id',q.id),'version',q.version) order by q.id)
   from core.sessions q where q.org_id=org and q.id in (select (x->>'session_id')::uuid from jsonb_array_elements((shown->'sessions')||(shown->'skipped_sessions')) x)),'[]'),
  'policy_hashes',jsonb_build_array(md5(((shown-'sessions')||jsonb_build_object('sessions',(select coalesce(jsonb_agg(x-'capacity'-'occupied' order by n),'[]') from jsonb_array_elements(shown->'sessions') with ordinality z(x,n))))::text)),
  'permission_hash',md5(jsonb_build_object('actor',account,'org',org,'center',center)::text)) into dep;
 if op='series_membership_preview_v1' then
  select coalesce(jsonb_agg(e order by n,k),'[]') into effects from jsonb_array_elements(shown->'sessions') with ordinality z(x,n) cross join lateral (
   select 1 k,jsonb_build_object('entity',jsonb_build_object('type','sessions','id',x->'session_id'),'action','reserve','quantity',x->'credits') e where x->>'status'='reserve'
   union all select 1,jsonb_build_object('entity',jsonb_build_object('type','reservations','id',x->'reservation_id'),'action','cancel','quantity',x->'credits','reason',request->'reason') where x->>'status'='cancel') y;
  data:=jsonb_build_object('id',pid,'token',aux->>'token','scope_hash',md5(jsonb_build_object('org',org,'center',center,'actor',account,'request',r-'request_id')::text),
   'dependencies',dep,'effects',effects,'blockers','[]'::jsonb,'expires_at',clock_timestamp()+interval '15 minutes',
   'series_membership',shown||jsonb_build_object('action',request->'action','person_id',request->'person_id','notify_member',request->'notify_member')
    ||case when request->>'booking_category' is not null then jsonb_build_object('booking_category',request->'booking_category') else '{}'::jsonb end);
  insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state) values(pid,org,account,'series_membership_apply_v1',data->>'scope_hash',dep,data-'token','current');
  insert into private.preview_payloads(preview_id,payload,expires_at,token_hash) values(pid,jsonb_build_object('center_id',center,'request',r),(data->>'expires_at')::timestamptz,encode(extensions.digest(aux->>'token','sha256'),'hex'));
  return jsonb_build_object('data',data,'primary_id',pid,'subject','previews');
 end if;
 if dep->'policy_hashes'<>pv.dependencies->'policy_hashes' then perform private.fail('PREVIEW_STALE');end if;
 update core.previews x set state='applied',version=x.version+1 where x.id=pv.id;
 select coalesce(jsonb_agg(jsonb_build_object('type','reservations','id',x->'reservation_id') order by n),'[]') into related
 from jsonb_array_elements(plan->'sessions') with ordinality z(x,n) where x->>'status' in ('reserve','cancel');
 pid:=(request->>'session_id')::uuid;
 return jsonb_build_object('primary_id',pid,'subject','sessions','version',(select q.version from core.sessions q where q.org_id=org and q.id=pid),'reason',request->'reason',
  'data',jsonb_build_object('operation_id',operation,'primary_id',pid,'version',(select q.version from core.sessions q where q.org_id=org and q.id=pid),'replayed',false,'related',related),
  'audit',jsonb_build_object('request',request,'membership_effects',private.series_membership_effects(plan,(request->>'notify_member')::boolean)));
end$$;

create function private.series_membership_effects(plan jsonb,notify boolean) returns jsonb
language sql immutable security invoker set search_path='' as $$
 select case when (plan->>'cancelled')::bigint>0 then jsonb_build_object('reservations_cancelled',plan->'cancelled','credits_returned',plan->'credits')
  else jsonb_build_object('reservations_created',plan->'reserved') end||jsonb_build_object('members_notified',notify::int)
$$;

-- Runs with the reservation worker's discovery. A blocked week is tried again every
-- hour, so a renewed package, a paid debt or a freed place books it without a manager.
create function private.series_memberships_fill(org uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare due uuid;m private.series_memberships;bank uuid[];sessions jsonb;operation uuid;booked bigint;first_session uuid;
begin
 for due in select x.id from private.series_memberships x where x.org_id=org and x.next_check_at<=clock_timestamp() order by x.next_check_at,x.id limit 10 loop
  begin
   perform 1 from core.sessions q where q.org_id=org and q.program_id=(select x.program_id from private.series_memberships x where x.id=due) order by q.id for update;
   select * into m from private.series_memberships x where x.id=due and x.next_check_at<=clock_timestamp() for update;
   if m.id is null then continue;end if;
   -- A merged person's rights and places belong to the remaining record.
   m.person_id:=private.p07_person_root(org,m.person_id);
   if not exists(select 1 from private.person_center_relationships x where x.org_id=org and x.center_id=m.center_id and x.person_id=m.person_id and x.kind='student' and x.state='active') then
    update private.series_memberships x set ends_at=coalesce(x.ends_at,greatest(x.starts_at,clock_timestamp())),next_check_at=null,version=x.version+1 where x.id=due;
    continue;
   end if;
   if private.access_mode(org) not in ('normal','grace') or not private.center_accessible(org,m.center_id) then perform private.fail('SERVICE_UNAVAILABLE');end if;
   perform private.require_feature(org,f) from unnest(array['F10','F15']) f;
   bank:=private.ops_uuid_bank(4);operation:=bank[1];
   sessions:=private.series_membership_reserve(m,operation,true);
   select count(*),(array_agg((x->>'session_id')::uuid order by n))[1] into booked,first_session from jsonb_array_elements(sessions) with ordinality z(x,n) where x->>'status'='reserve';
   if booked>0 then
    insert into core.operation_receipts(id,org_id,actor_fingerprint,operation,key_hash,payload_hash,state,result,result_expires_at,business_reference)
    values(operation,org,'worker:'||session_user,'series_membership_apply_v1',encode(extensions.digest(operation::text,'sha256'),'hex'),encode(extensions.digest(due::text,'sha256'),'hex'),'succeeded',
     jsonb_build_object('ok',true),clock_timestamp()+interval '30 days',first_session);
    insert into core.audit_events(id,org_id,action,subject_table,subject_id,operation_id,diff)
    values(bank[2],org,'series_membership_apply_v1','sessions',first_session,operation,jsonb_build_object('worker_role',session_user,'facts',
     jsonb_build_object('changes',private.audit_new_value('person',private.audit_people(array[m.person_id])),'effects',jsonb_build_object('reservations_created',booked,'members_notified',m.notify_member::int))));
    if m.notify_member then perform private.p02_notice(org,m.person_id,first_session,'series_membership_added',operation,bank,3);end if;
   end if;
   update private.series_memberships x set next_check_at=case when sessions @> '[{"status":"blocked"}]' then clock_timestamp()+interval '1 hour' end where x.id=due;
  exception when others then
   -- One series must not stop the others or the worker's own jobs.
   update private.series_memberships x set next_check_at=clock_timestamp()+interval '1 hour' where x.id=due;
  end;
 end loop;
end$$;

create or replace function private.audit_operation_visibility(op text) returns text language sql immutable set search_path='' as $$
 select case
  when op in ('account_profile_update_v1','account_session_label_v1','account_session_location_record_v1','account_sessions_revoke_v1','account_signup_check_v1','account_invitation_password_start_v1',
   'calendar_link_create_v1','calendar_link_rotate_v1','calendar_link_revoke_v1','notification_mark_read_v1','notifications_read_set_v1',
   'outbox_deliver_v1','reminder_schedule_v1','studio_setup_open_v1','platform_invoice_upload_prepare_v1','platform_operator_access_set_v1','platform_plan_sale_set_v1','platform_owner_set_v1','platform_owner_remove_v1',
   -- The automation run row of the operations list stands for its worker records.
   'automation_run_v1',
   'account_delete_preview_v1','organization_close_preview_v1','organization_delete_preview_v1') then 'hidden'
  when op in ('account_access_accept_v1','account_access_revoke_v1','account_access_send_v1','account_delete_apply_v1','account_delete_cancel_v1','account_link_remove_v1',
   'attendance_block_v1','attendance_close_v1','attendance_correct_apply_v1','attendance_correct_preview_v1','attendance_correction_request_v1','attendance_mark_v1','attendance_start_v1',
   'audit_center_export_v1','automation_save_v1','availability_exception_save_v1','availability_save_v1',
   'center_create_v1','center_discipline_set_v1','center_manager_assign_v1','center_manager_revoke_v1','center_update_v1','class_assignment_set_v1','class_save_v1',
   'collection_correct_apply_v1','collection_correct_preview_v1','collection_record_v1','content_catalog_save_v1','credit_adjust_v1','crm_activity_save_v1','debt_adjust_v1','discipline_save_v1',
   'document_accept_v1','document_publication_preview_v1','document_upload_prepare_v1','document_version_publish_v1','entitlement_extend_v1',
   'event_actual_start_correct_v1','event_actual_start_record_v1','event_attendance_close_v1','event_attendance_correct_v1','event_attendance_mark_v1','event_cancel_apply_v1','event_cancel_preview_v1',
   'event_complete_v1','event_duty_verify_v1','event_payment_prepare_v1','event_publish_v1','event_register_v1','event_registration_cancel_v1','event_registration_preview_v1','event_save_v1',
   'file_upload_complete_v1','freeze_apply_v1','freeze_cancel_apply_v1','freeze_cancel_preview_v1','freeze_end_apply_v1','freeze_end_preview_v1','freeze_preview_v1',
   'import_apply_v1','import_preview_v1','import_rows_process_v1','import_upload_prepare_v1',
   'instructor_agreement_accept_v1','instructor_agreement_publish_v1','instructor_offer_decide_v1','instructor_offer_send_v1','instructor_payment_correct_v1','instructor_payment_record_v1',
   'lead_convert_v1','lead_save_v1','lesson_request_accept_alternative_v1','lesson_request_approve_v1','lesson_request_create_v1','lesson_request_offer_alternative_v1','lesson_request_reject_v1','lesson_request_withdraw_v1',
   'manager_self_assign_center_v1','negative_limit_set_v1','negcredit_valuation_set_v1','org_manager_assign_v1','org_manager_revoke_v1',
   'notification_dispatch_retry_v1','notification_preferences_set_v1',
   'organization_billing_tax_set_v1','organization_export_start_v1','organization_close_apply_v1','organization_create_v1','organization_delete_apply_v1','organization_reopen_v1','organization_update_v1',
   'permission_set_v1','person_create_v1','person_discipline_set_v1','person_merge_apply_v1','person_merge_approve_v1','person_merge_preview_v1','person_update_v1',
   'platform_invoice_publish_v1','platform_organization_suspension_set_v1','policy_publish_v1','privacy_execute_v1','product_publish_v1','product_state_set_v1','program_apply_v1','program_preview_v1',
   'public_application_review_v1','public_application_submit_v1','publication_set_v1','replacement_session_create_v1','report_build_v1','report_export_start_v1','request_expire_v1',
   'reservation_cancel_v1','reservation_capacity_override_v1','reservation_create_v1','reservation_impact_apply_v1','reservation_impact_preview_v1',
   'role_assign_v1','role_revoke_preview_v1','role_revoke_v1','room_save_v1',
   'saas_grace_extend_v1','saas_payment_submit_v1','saas_payment_verify_v1','sale_apply_v1','sale_change_apply_v1','sale_change_preview_v1','sale_preview_v1','sale_refund_apply_v1','sale_refund_preview_v1',
   'sale_renew_apply_v1','sale_renew_preview_v1','sale_terminate_apply_v1','sale_terminate_preview_v1','seat_offer_accept_v1','seat_offer_expire_v1','seat_offer_issue_v1','seat_offer_reject_v1','segment_save_v1',
   'session_assignment_set_v1','session_cancel_apply_v1','session_cancel_preview_v1','session_capacity_set_v1','session_change_apply_v1','session_change_preview_v1','session_create_v1','series_membership_apply_v1','series_membership_preview_v1',
   'settings_reset_apply_v1','settings_reset_preview_v1','settings_update_v1','settlement_authority_set_v1','settlement_delegation_set_v1','settlement_request_decide_v1','settlement_request_submit_v1','settlement_request_withdraw_v1',
   'student_activate_v1','student_credit_offset_v1','student_credit_refund_v1','student_deactivate_v1',
   'subscription_boundary_apply_v1','subscription_change_cancel_v1','subscription_downgrade_request_v1','subscription_period_change_request_v1','subscription_renewal_set_v1','subscription_upgrade_quote_v1',
   'trial_offer_create_v1','trial_registration_confirm_v1','waitlist_join_v1','waitlist_leave_v1') then 'shown'
 end
$$;
do $patch$
declare body text;edit record;
begin
 for edit in select * from (values
  -- XREQ-121: an agreement that only pays the sessions of one accepted offer.
  ('private.earnings_management',array[
   [$a$'supersedes_id',a.supersedes_id,'terms',a.terms,'published_at',a.published_at)$a$,
    $b$'supersedes_id',a.supersedes_id,'terms',a.terms,'published_at',a.published_at,'session_only',a.session_only)$b$]]),
  ('private.p01_jobs_claim',array[
   [$a$ if pg_try_advisory_xact_lock(hashtextextended('p01.job.discovery.'||p_org,0)) then
$a$,$b$ if pg_try_advisory_xact_lock(hashtextextended('p01.job.discovery.'||p_org,0)) then
 perform private.series_memberships_fill(p_org);
$b$]]),
  ('private.execute_operation',array[
   [$a$      'session_cancel_apply_v1','replacement_session_create_v1' then$a$,
    $b$      'session_cancel_apply_v1','replacement_session_create_v1','series_membership_preview_v1','series_membership_apply_v1' then$b$]]),
  ('private.execute_schedule_operation',array[
   [$a$ when 'session_cancel_preview_v1','session_cancel_apply_v1','replacement_session_create_v1' then$a$,
    $b$ when 'series_membership_preview_v1','series_membership_apply_v1' then
  terms:=private.series_membership_dispatch(p_operation,r,org,center,actor_account,operation_id,p_ids,p_aux);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';version_n:=(terms->>'version')::bigint;audit_delta:=terms->'audit';
  if terms->>'reason' is not null then r:=r||jsonb_build_object('reason',terms->>'reason');end if;
 when 'session_cancel_preview_v1','session_cancel_apply_v1','replacement_session_create_v1' then$b$]]),
  ('private.class_student_directory',array[
   [$a$  group by p.id,p.version,p.state,p.created_at
 )$a$,$b$  group by p.id,p.version,p.state,p.created_at
 ), weekly as materialized(
  -- A weekly member whose weeks are all blocked still belongs to the group.
  select private.p07_person_root(org,m.person_id) root,jsonb_agg(jsonb_build_object('id',m.id,'program_id',m.program_id,'starts_at',m.starts_at,'ends_at',m.ends_at,'booking_category',m.booking_category) order by m.starts_at,m.id) memberships
  from private.series_memberships m join core.program_versions q on q.org_id=m.org_id and q.id=m.program_id
  where m.org_id=org and m.center_id=center and q.class_id=cls.id and (k->>'program_id' is null or m.program_id=(k->>'program_id')::uuid)
   and exists(select 1 from core.sessions s where s.org_id=org and s.program_id=m.program_id and s.starts_at<hi and s.ends_at>lo and s.starts_at>=m.starts_at and (m.ends_at is null or s.starts_at<m.ends_at)
    and private.member_summary_enabled(org,array['reservation_list_v1','session_get_v1'],jsonb_build_object('org_id',org,'center_id',center,'session_id',s.id,'person_id',private.p07_person_root(org,m.person_id))))
  group by 1
 ), listed as(
  select g.*,w.memberships from grouped g left join weekly w on w.root=g.id
  union all
  select p.id,p.version,p.state,p.created_at,private.directory_person_name(org,center,actor,p.id),'[]'::jsonb,'[]'::jsonb,w.memberships
  from weekly w join core.people p on p.org_id=org and p.id=w.root
  where coalesce(k->>'status','active') in ('active','all') and not exists(select 1 from grouped g where g.id=w.root)
   and (k->>'query' is null or lower(p.display_name) like private.people_substring_pattern(k->>'query'))
 )$b$],
   [$a$'mode',v.mode,'state',v.state) order by$a$,$b$'mode',v.mode,'state',v.state,'weekly',private.reservation_is_weekly(org,v.program_id,v.root,v.starts_at)) order by$b$],
   [$a$select v.*,s.starts_at,s.ends_at,$a$,$b$select v.*,s.starts_at,s.ends_at,s.program_id,$b$],
   [$a$'reservations',p.reservations)) order by$a$,$b$'reservations',p.reservations,'weekly_memberships',coalesce(p.memberships,'[]'::jsonb))) order by$b$],
   [$a$ into items from grouped p where$a$,$b$ into items from listed p where$b$]]),
  ('private.notification_content_code',array[
   [$a$'reservation_cancel_v1','reservation_impact_apply_v1')$a$,$b$'reservation_cancel_v1','reservation_impact_apply_v1','series_membership_apply_v1','series_membership_added','series_membership_ended')$b$]]),
  ('private.audit_facts',array[
   [$a$ when 'saas_payment_verify_v1' then extra:=$a$,$b$ when 'series_membership_apply_v1' then extra:=private.audit_new_value('person',private.audit_people(array[(source->>'person_id')::uuid]));
 when 'saas_payment_verify_v1' then extra:=$b$],
   [$a$ if jsonb_typeof(p_diff->'cancelled_session_ids')='array' then$a$,$b$ effects:=effects||coalesce(p_diff->'membership_effects','{}');
 if jsonb_typeof(p_diff->'cancelled_session_ids')='array' then$b$]]),
  ('private.audit_preview_details',array[
   [$a$ when 'role_revoke_preview_v1' then
$a$,$b$ when 'series_membership_preview_v1' then
  fresh:='{}';extra:=private.audit_new_value('person',private.audit_people(array[(r->>'person_id')::uuid]));
  if res->'series_membership' is not null then effects:=private.series_membership_effects(res->'series_membership',(r->>'notify_member')::boolean);end if;
 when 'role_revoke_preview_v1' then
$b$]]),
  ('private.tracking_operation_module',array[
   [$a$'{"platform_plan_sale_set_v1":"M12",$a$,$b$'{"series_membership_preview_v1":"M05","series_membership_apply_v1":"M05","platform_plan_sale_set_v1":"M12",$b$]])
 ) x(name,edits) loop
  body:=pg_get_functiondef(edit.name::regproc);
  for i in 1..array_length(edit.edits,1) loop
   if array_length(string_to_array(body,edit.edits[i][1]),1)<>2 then raise exception 'Series membership anchor drift: % %',edit.name,i;end if;
   body:=replace(body,edit.edits[i][1],edit.edits[i][2]);
  end loop;
  execute body;
 end loop;
end$patch$;

-- One priority place is weekly while it falls inside the member's range for that program.
create function private.reservation_is_weekly(org uuid,program uuid,person uuid,at_time timestamptz) returns boolean
language sql stable security invoker set search_path='' as $$
 select exists(select 1 from private.series_memberships m where m.org_id=org and m.program_id=program and private.p07_same_person(org,m.person_id,person)
  and at_time>=m.starts_at and (m.ends_at is null or at_time<m.ends_at))
$$;

insert into private.audit_export_labels(kind,code,label) values('action','series_membership','Haftalık üyelik değişikliği');
insert into private.runtime_operations(name,permission,billing_class,features) values('series_membership_preview_v1','center.manage','reservation',array['F10','F15']::text[]);
insert into private.runtime_operations(name,permission,billing_class,features) values('series_membership_apply_v1','center.manage','reservation',array['F10','F15']::text[]);
create function api_v1.series_membership_preview_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null)
 returns jsonb language sql security invoker set search_path='' as $$select private.execute_operation('series_membership_preview_v1',p_request,p_actor_auth_id,p_session_id,p_ids,p_aux)$$;
create function api_v1.series_membership_apply_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null)
 returns jsonb language sql security invoker set search_path='' as $$select private.execute_operation('series_membership_apply_v1',p_request,p_actor_auth_id,p_session_id,p_ids,p_aux)$$;

revoke all on private.series_memberships from public,anon,authenticated;
grant select,insert,update on private.series_memberships to service_role;
do $grants$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_proc p where p.proname like 'series\_membership%' or p.proname='reservation_is_weekly' loop
  execute format('revoke all on function %s from public,anon,authenticated',f);execute format('grant execute on function %s to service_role',f);
 end loop;
end$grants$;
notify pgrst,'reload schema';
commit;
