begin;
-- The emailed invitation link proves control of the invited mailbox. These two
-- anonymous operations let its holder see the invitation and, only when that
-- address has no usable native account, obtain one native verification proof.
-- Supabase Auth still owns the password; acceptance stays a separate command.
create function private.account_invitation_open(operation text,r jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
 inv core.invitations;address text;usr auth.users;account core.accounts;matches integer;
 account_state text;native_step text;org_name text;center_name text;roles jsonb;
begin
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role'
  and coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role','')<>'service_role' then
  return jsonb_build_object('error','TEMPORARY_FAILURE');
 end if;
 if coalesce(r->>'token','')!~'^[a-f0-9]{64}$' then return jsonb_build_object('error','INVITATION_UNAVAILABLE');end if;
 select i.* into inv from core.invitations i where i.token_hash=encode(extensions.digest(r->>'token','sha256'),'hex');
 -- The same live conditions as acceptance. Every refusal is one public answer.
 if not found or inv.state<>'pending' or inv.expires_at<=clock_timestamp()
  or private.access_mode(inv.org_id) not in ('normal','grace')
  or private.access_mode(inv.org_id)<>'normal' and exists(select 1 from private.pending_team_invitation_roles p where p.invitation_id=inv.id)
  or not exists(select 1 from core.people p where p.org_id=inv.org_id and p.id=inv.person_id and p.state='active')
  or exists(select 1 from core.account_links l where l.org_id=inv.org_id and l.person_id=inv.person_id and l.state='active')
  or private.can_invite(inv.org_id,private.person_for(inv.org_id,inv.inviter_account_id),inv.center_id,inv.person_id) is not true then
  return jsonb_build_object('error','INVITATION_UNAVAILABLE');
 end if;
 address:=lower(btrim(inv.email));
 select count(*) into matches from auth.users u where lower(btrim(u.email))=address;
 if matches>1 then return jsonb_build_object('error','INVITATION_UNAVAILABLE');end if;
 select u.* into usr from auth.users u where lower(btrim(u.email))=address;
 select a.* into account from core.accounts a where a.auth_user_id=usr.id;
 if usr.id is null then
  -- An address linked to another account through Google already has a sign-in.
  native_step:=case when exists(select 1 from auth.identities i where i.provider='google' and lower(btrim(i.identity_data->>'email'))=address)
   then 'sign_in' else 'create' end;
 elsif account.id is not null and account.state<>'active' or usr.deleted_at is not null
  or usr.banned_until>clock_timestamp() then
  return jsonb_build_object('error','INVITATION_UNAVAILABLE');
 elsif exists(select 1 from auth.identities i where i.user_id=usr.id and i.provider<>'email')
  or exists(select 1 from auth.mfa_factors f where f.user_id=usr.id and f.status='verified')
  or exists(select 1 from core.account_links l where l.account_id=account.id and l.state='active') then
  native_step:='sign_in';
 elsif usr.email_confirmed_at is null and account.id is null then
  -- Nobody proved this address. A password chosen by an unproven signup must
  -- never survive the invited person's verification.
  native_step:=case when coalesce(usr.encrypted_password,'')='' then 'verify' else 'replace' end;
 else
  -- Verified without a password: an earlier attempt stopped before setting it.
  native_step:=case when coalesce(usr.encrypted_password,'')='' then 'verify' else 'sign_in' end;
 end if;
 if operation='account_invitation_password_start_v1' then
  if native_step='sign_in' then return jsonb_build_object('error','INVALID_STATE_TRANSITION');end if;
  return jsonb_build_object('native',jsonb_build_object('step',native_step,'email',address,'user_id',usr.id));
 end if;
 account_state:=case when native_step='sign_in' then 'sign_in_required' else 'password_required' end;
 select o.name,c.name into org_name,center_name from core.organizations o join core.centers c on c.org_id=o.id
  where o.id=inv.org_id and c.id=inv.center_id;
 select coalesce(jsonb_agg(p.role order by p.role),'[]'::jsonb) into roles
  from private.pending_team_invitation_roles p where p.invitation_id=inv.id;
 return jsonb_build_object('data',jsonb_build_object('email',address,'organization_name',org_name,'center_name',center_name,
  'roles',roles,'expires_at',to_jsonb(inv.expires_at),'account_state',account_state));
end$$;
revoke all on function private.account_invitation_open(text,jsonb) from public,anon,authenticated;
grant execute on function private.account_invitation_open(text,jsonb) to service_role;
insert into private.audit_export_labels(kind,code,label) values('action','account_invitation_password_start','Davetle parola belirleme');
-- A command that prepares sign-in belongs to no center's audit list.
create or replace function private.audit_operation_visibility(op text) returns text language sql immutable set search_path='' as $$
 select case
  when op in ('account_profile_update_v1','account_session_label_v1','account_session_location_record_v1','account_sessions_revoke_v1','account_signup_check_v1','account_invitation_password_start_v1',
   'calendar_link_create_v1','calendar_link_rotate_v1','calendar_link_revoke_v1','notification_mark_read_v1','notifications_read_set_v1',
   'outbox_deliver_v1','reminder_schedule_v1','studio_setup_open_v1','platform_invoice_upload_prepare_v1','platform_operator_access_set_v1','platform_owner_set_v1','platform_owner_remove_v1',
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
insert into private.runtime_operations(name,permission,billing_class,features) values('account_invitation_get_v1','invite.open','exempt',array[]::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
create or replace function api_v1.account_invitation_get_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null) returns jsonb language sql security invoker set search_path='' as $$select private.account_invitation_open('account_invitation_get_v1',p_request)$$;
revoke all on function api_v1.account_invitation_get_v1(jsonb,uuid,uuid,uuid[],jsonb) from public,anon,authenticated;
grant execute on function api_v1.account_invitation_get_v1(jsonb,uuid,uuid,uuid[],jsonb) to service_role;
insert into private.runtime_operations(name,permission,billing_class,features) values('account_invitation_password_start_v1','invite.open','exempt',array[]::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
create or replace function api_v1.account_invitation_password_start_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null) returns jsonb language sql security invoker set search_path='' as $$select private.account_invitation_open('account_invitation_password_start_v1',p_request)$$;
revoke all on function api_v1.account_invitation_password_start_v1(jsonb,uuid,uuid,uuid[],jsonb) from public,anon,authenticated;
grant execute on function api_v1.account_invitation_password_start_v1(jsonb,uuid,uuid,uuid[],jsonb) to service_role;
notify pgrst,'reload schema';
commit;
