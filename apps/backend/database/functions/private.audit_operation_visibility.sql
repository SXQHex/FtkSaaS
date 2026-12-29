CREATE OR REPLACE FUNCTION private.audit_operation_visibility(op text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
 return case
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
 end;
end
$function$;
