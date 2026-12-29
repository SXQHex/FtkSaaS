CREATE OR REPLACE FUNCTION private.operation_organization_authority(operation text, request jsonb, org uuid, account uuid, session_id uuid, aux jsonb, platform boolean, data_api boolean, OUT owner_person_id uuid, OUT person_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 suspended boolean;
begin
 if data_api or aux->>'phase'='p06_authorize_original' or private.is_settings_read_operation(operation)
  or (operation='management_state_get_v1' and request->>'operation' is distinct from 'waitlist_join_v1') or operation in (
  'tracking_directory_get_v1','audit_list_v1','finance_directory_get_v1','finance_get_v1','document_directory_get_v1','import_directory_get_v1',
  'products_management_list_v1','management_work_list_v1','disciplines_list_v1','notifications_list_v1',
  'collection_record_v1',
  'reservation_create_v1','reservation_capacity_override_v1',
  'reservation_cancel_v1','waitlist_join_v1','waitlist_leave_v1','seat_offer_accept_v1','seat_offer_reject_v1',
  'attendance_get_v1','attendance_start_v1','attendance_mark_v1','attendance_block_v1','attendance_close_v1','attendance_correction_request_v1',
  'centers_list_v1','people_list_v1','roles_list_v1','subscription_get_v1',
  'session_get_v1','reservation_list_v1','policies_get_v1',
  'products_list_v1','person_get_v1','calendar_get_v1','report_export_start_v1',
  'instructor_agreements_list_v1','instructor_finance_directory_get_v1','instructor_account_get_v1','instructor_offers_list_v1',
  'earnings_list_v1','leads_list_v1','crm_followup_list_v1','report_get_v1','entitlements_get_v1','organization_get_v1',
  'event_list_v1','event_get_v1','settlement_movements_list_v1','settlement_requests_list_v1','settlement_request_get_v1',
  'settlement_authority_get_v1','content_catalog_get_v1','negative_limits_get_v1','member_finance_currencies_get_v1',
  'member_document_contexts_get_v1','organization_billing_tax_get_v1','organization_invoices_list_v1'
 ) or (
  operation='management_state_get_v1'
  and request->>'operation' in ('center_discipline_set_v1','availability_exception_save_v1')
  and request#>>'{selector,operation}'=request->>'operation'
 ) then
  select o.owner_person_id,o.platform_suspended into owner_person_id,suspended
  from core.organizations o where o.id=org for share;
 else
  select o.owner_person_id,o.platform_suspended into owner_person_id,suspended
  from core.organizations o where o.id=org for update;
 end if;
 if not found then perform private.fail('NOT_FOUND');end if;
 if operation='account_access_accept_v1' and suspended then
  perform private.fail('INVITATION_UNAVAILABLE');
 end if;

 person_id:=private.person_for(org,account);
 perform private.organization_security_assert(operation,request,org,person_id,account,session_id,aux);
 if person_id is null and not platform and operation<>'account_access_accept_v1' then
  perform private.fail('NOT_FOUND');
 end if;
end$function$;
