CREATE OR REPLACE FUNCTION private.organization_operation_mode(p_operation text, r jsonb, org uuid, person uuid, owner uuid, platform boolean, perm_code text, billing text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
 #variable_conflict use_column
 declare mode text;feature text;
 begin
   if exists(select 1 from core.saas_change_requests where org_id=org and source_plan_id is null and state='scheduled' and effective_at<=clock_timestamp()) and p_operation not in ('subscription_get_v1','subscription_change_cancel_v1','saas_grace_extend_v1','organization_invoices_list_v1','organization_invoice_file_get_v1','platform_invoice_upload_prepare_v1','platform_invoice_publish_v1','organization_close_preview_v1','organization_close_apply_v1','organization_reopen_v1','organization_delete_preview_v1','organization_delete_apply_v1') and not (p_operation='management_state_get_v1' and coalesce(r->>'operation','') in ('subscription_period_change_request_v1','subscription_upgrade_quote_v1','subscription_downgrade_request_v1','subscription_change_cancel_v1','subscription_renewal_set_v1','saas_grace_extend_v1')) then perform private.fail('OPERATION_IN_PROGRESS');end if;
  perform private.starter_request_guard(p_operation,r,org);
  mode:=private.access_mode(org);
  if mode='closed' and perm_code not in ('platform.owner','saas.operator')
   and p_operation not in ('subscription_get_v1','saas_payment_submit_v1','organization_invoices_list_v1','organization_invoice_file_get_v1','subscription_upgrade_quote_v1',
    'subscription_downgrade_request_v1','subscription_change_cancel_v1','subscription_renewal_set_v1',
    'organization_close_preview_v1','organization_close_apply_v1','organization_reopen_v1',
    'organization_delete_preview_v1','organization_delete_apply_v1')
   and not (p_operation in ('settings_catalog_get_v1','settings_get_v1','settings_update_v1',
    'settings_reset_preview_v1','settings_reset_apply_v1','settings_history_get_v1')
    and r->>'scope' in ('user','member'))
   and exists(select 1 from core.organizations where id=org and platform_suspended)
  then perform private.fail('SERVICE_UNAVAILABLE');end if;

  if exists(select 1 from core.organizations where id=org and state in ('deletion_pending','deleted')) then perform private.fail('SERVICE_UNAVAILABLE');end if;
  if not platform and p_operation not in ('account_access_accept_v1') and not (p_operation in ('settings_catalog_get_v1','settings_get_v1','settings_update_v1','settings_reset_preview_v1','settings_reset_apply_v1','settings_history_get_v1') and r->>'scope'='member') then
   if mode='bootstrap' and p_operation not in ('organization_get_v1','subscription_get_v1','saas_payment_submit_v1','organization_invoices_list_v1','organization_invoice_file_get_v1','center_create_v1','centers_list_v1','center_manager_assign_v1','manager_self_assign_center_v1','organization_close_preview_v1','organization_close_apply_v1','organization_delete_preview_v1','organization_delete_apply_v1') then perform private.fail('SUBSCRIPTION_NOT_STARTED');end if;
   if mode='closed' and not (person=owner and (p_operation in ('subscription_get_v1','saas_payment_submit_v1','organization_invoices_list_v1','organization_invoice_file_get_v1','subscription_period_change_request_v1','subscription_upgrade_quote_v1','subscription_downgrade_request_v1','subscription_change_cancel_v1','subscription_renewal_set_v1','organization_close_preview_v1','organization_close_apply_v1','organization_reopen_v1','organization_delete_preview_v1','organization_delete_apply_v1') or (p_operation='management_state_get_v1' and coalesce(r->>'operation','') in ('subscription_period_change_request_v1','subscription_upgrade_quote_v1','subscription_downgrade_request_v1','subscription_change_cancel_v1','subscription_renewal_set_v1')))) then perform private.fail('SERVICE_UNAVAILABLE');end if;
   if mode='grace' and billing in ('new','config','sale','program') then perform private.fail('BILLING_OPERATION_RESTRICTED');end if;
  end if;
  if mode not in ('bootstrap','closed') then
   for feature in select unnest(o.features) from private.runtime_operations o where o.name=p_operation loop perform private.require_feature(org,feature);end loop;
  end if;
 return mode;
 end$function$;
