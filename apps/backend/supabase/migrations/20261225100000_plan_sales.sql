begin;
-- The platform opens and closes each plan for sale. Closing one refuses new
-- organizations on it and new moves to it; it never touches an organization that
-- already uses the plan, an accepted quote or a change that is already scheduled.
create table private.plan_sales(
 plan text primary key check(plan in ('starter','pro','business')),
 on_sale boolean not null default true,
 version bigint not null default 1 check(version>0),
 created_at timestamptz not null,
 updated_at timestamptz not null default now()
);
alter table private.plan_sales enable row level security;
insert into private.plan_sales(plan,created_at) values
 ('starter','2026-12-25T00:00:01Z'),('pro','2026-12-25T00:00:02Z'),('business','2026-12-25T00:00:03Z');

create function private.plan_on_sale(plan_name text) returns boolean
language sql stable security invoker set search_path='' as $$
 select coalesce((select s.on_sale from private.plan_sales s where s.plan=plan_name),true)
$$;

-- Commands hold the row until commit, so a sale cannot pass a concurrent close.
create function private.plan_sale_lock(plan_name text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare open boolean;
begin
 select s.on_sale into open from private.plan_sales s where s.plan=plan_name for share;
 return coalesce(open,true);
end$$;

create function private.platform_plan_sale_change(r jsonb,actor_id uuid,operation_id uuid,ids uuid[]) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare s private.plan_sales;target boolean:=(r->>'on_sale')::boolean;reason text:=btrim(r->>'reason');
begin
 if reason is null or length(reason) not between 1 and 1000 or target is null then perform private.fail('VALIDATION_FAILED');end if;
 select * into s from private.plan_sales where plan=r->>'plan' for update;
 if s.plan is null then perform private.fail('NOT_FOUND');end if;
 if s.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 if s.on_sale=target then perform private.fail('INVALID_STATE_TRANSITION');end if;
 update private.plan_sales set on_sale=target,version=version+1,updated_at=now() where plan=s.plan returning * into s;
 insert into private.p07_lifecycle_events(id,account_id,operation_id,action,detail)
 values(private.new_id(ids,11),actor_id,operation_id,'platform_plan_sale_set_v1',
  jsonb_build_object('plan',s.plan,'on_sale',s.on_sale,'version',s.version,'reason',reason));
 return jsonb_build_object('operation_id',operation_id,'plan',s.plan,'on_sale',s.on_sale,'version',s.version);
end$$;

do $patch$
declare body text;edit record;
begin
 for edit in select * from (values
  ('private.platform_directory(jsonb,uuid)',array[
   [$a$'initial_plans','operators','invoices')$a$,$b$'initial_plans','operators','invoices','plan_sales')$b$],
   [$a$view_name in ('initial_plans','operators') and$a$,$b$view_name in ('initial_plans','operators','plan_sales') and$b$],
   [$a$ where view_name='initial_plans' and effective_at<=as_of and created_at<=as_of$a$,
    $b$ where view_name='initial_plans' and effective_at<=as_of and created_at<=as_of and private.plan_on_sale(name)$b$],
   [$a$   select m.created_at,substr(encode(extensions.digest('platform-operator:'$a$,
    $b$   select s.created_at,substr(encode(extensions.digest('plan-sale:'||s.plan,'sha256'),'hex'),1,32)::uuid,
    jsonb_build_object('kind','plan_sale','plan',s.plan,'on_sale',s.on_sale,'version',s.version)
   from private.plan_sales s where view_name='plan_sales'
   union all
   select m.created_at,substr(encode(extensions.digest('platform-operator:'$b$]]),
  ('private.subscription_upgrade_options(uuid,uuid)',array[
   [$a$private.p07_plan_rank(t.name)>private.p07_plan_rank(p.name)$a$,$b$private.p07_plan_rank(t.name)>private.p07_plan_rank(p.name) and private.plan_on_sale(t.name)$b$]]),
  ('private.subscription_downgrade_options(uuid,uuid)',array[
   [$a$private.p07_plan_rank(t.name)<private.p07_plan_rank(p.name)$a$,$b$private.p07_plan_rank(t.name)<private.p07_plan_rank(p.name) and private.plan_on_sale(t.name)$b$]]),
  ('private.p07_subscription_command(text,jsonb,uuid,uuid,uuid,uuid[])',array[
   [$a$private.p07_plan_rank(t.name)<=private.p07_plan_rank(p.name) or t.price_minor<p.price_minor then perform private.fail('VALIDATION_FAILED');end if;$a$,
    $b$private.p07_plan_rank(t.name)<=private.p07_plan_rank(p.name) or t.price_minor<p.price_minor then perform private.fail('VALIDATION_FAILED');end if;
  if not private.plan_sale_lock(t.name) then perform private.fail('NOT_FOUND');end if;$b$],
   [$a$private.p07_plan_rank(t.name)>=private.p07_plan_rank(p.name) then perform private.fail('VALIDATION_FAILED');end if;$a$,
    $b$private.p07_plan_rank(t.name)>=private.p07_plan_rank(p.name) then perform private.fail('VALIDATION_FAILED');end if;
  if not private.plan_sale_lock(t.name) then perform private.fail('NOT_FOUND');end if;$b$]]),
  ('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',array[
   [$a$where id=(r->>'initial_plan_id')::uuid) then perform private.fail('POLICY_NOT_CONFIGURED');end if;$a$,
    $b$where id=(r->>'initial_plan_id')::uuid) then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  if not private.plan_sale_lock((select name from core.saas_plan_versions where id=(r->>'initial_plan_id')::uuid)) then perform private.fail('INVALID_STATE_TRANSITION');end if;$b$],
   [$a$ when 'platform_operator_access_set_v1' then out:=$a$,
    $b$ when 'platform_plan_sale_set_v1' then out:=private.platform_plan_sale_change(r,actor.id,operation_id,p_ids);
 when 'platform_operator_access_set_v1' then out:=$b$]]),
  ('private.tracking_operation_module(text)',array[
   [$a$'{"organization_export_start_v1":"M01",$a$,$b$'{"platform_plan_sale_set_v1":"M12","organization_export_start_v1":"M01",$b$]])
 ) x(signature,edits) loop
  body:=pg_get_functiondef(edit.signature::regprocedure);
  for i in 1..array_length(edit.edits,1) loop
   if array_length(string_to_array(body,edit.edits[i][1]),1)<>2 then raise exception 'Plan sales anchor drift: % %',edit.signature,i;end if;
   body:=replace(body,edit.edits[i][1],edit.edits[i][2]);
  end loop;
  execute body;
 end loop;
end$patch$;

-- Plan sales belong to the platform, not to any center audit list.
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
   'session_assignment_set_v1','session_cancel_apply_v1','session_cancel_preview_v1','session_capacity_set_v1','session_change_apply_v1','session_change_preview_v1','session_create_v1',
   'settings_reset_apply_v1','settings_reset_preview_v1','settings_update_v1','settlement_authority_set_v1','settlement_delegation_set_v1','settlement_request_decide_v1','settlement_request_submit_v1','settlement_request_withdraw_v1',
   'student_activate_v1','student_credit_offset_v1','student_credit_refund_v1','student_deactivate_v1',
   'subscription_boundary_apply_v1','subscription_change_cancel_v1','subscription_downgrade_request_v1','subscription_period_change_request_v1','subscription_renewal_set_v1','subscription_upgrade_quote_v1',
   'trial_offer_create_v1','trial_registration_confirm_v1','waitlist_join_v1','waitlist_leave_v1') then 'shown'
 end
$$;
insert into private.audit_export_labels(kind,code,label) values('action','platform_plan_sale_set','Plan satış durumu değişikliği');
insert into private.runtime_operations(name,permission,billing_class,features) values('platform_plan_sale_set_v1','platform.owner','exempt',array[]::text[]);
create function api_v1.platform_plan_sale_set_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null)
 returns jsonb language sql security invoker set search_path='' as $$
 select private.execute_operation('platform_plan_sale_set_v1',p_request,p_actor_auth_id,p_session_id,p_ids,p_aux)
$$;

revoke all on private.plan_sales from public,anon,authenticated;
grant select,insert,update on private.plan_sales to service_role;
do $grants$
declare f regprocedure;
begin
 foreach f in array array['private.plan_on_sale(text)','private.plan_sale_lock(text)','private.platform_plan_sale_change(jsonb,uuid,uuid,uuid[])',
  'api_v1.platform_plan_sale_set_v1(jsonb,uuid,uuid,uuid[],jsonb)']::regprocedure[] loop
  execute format('revoke all on function %s from public,anon,authenticated',f);execute format('grant execute on function %s to service_role',f);
 end loop;
end$grants$;
notify pgrst,'reload schema';
commit;
