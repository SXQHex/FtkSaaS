CREATE OR REPLACE FUNCTION private.execute_operation(p_operation text, p_request jsonb, p_actor_auth_id uuid, p_session_id uuid, p_ids uuid[], p_aux jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
 cancel_session_id uuid;
 report_centers uuid[];
 claims jsonb:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
 data_api boolean:=p_operation='centers_list_v1' and claims->>'role'='authenticated'
  and claims->>'sub'=p_actor_auth_id::text and claims->>'session_id'=p_session_id::text
  and p_request->'include_setup_status' is distinct from 'true'::jsonb;
 r jsonb:=private.capacity_request(p_operation,p_request); org uuid:=(r->>'org_id')::uuid;center uuid:=(r->>'center_id')::uuid;actor core.accounts;usr auth.users;
 person uuid;owner uuid;cm bool:=false;org_reader bool:=false;platform bool:=false;perm_code text;billing text;mode text;
 trace uuid:=private.new_id(p_ids,1);record_id uuid:=private.new_id(p_ids,2);operation_id uuid:=private.new_id(p_ids,3);idx int:=20;
 version_n bigint:=1;subject text:='organizations';out jsonb;entry jsonb;row_record record;target uuid;
 receipt core.operation_receipts;payload_digest text;key_digest text;mutable bool:=r ? 'operation_key';linked uuid;
 e core.events; reg core.event_registrations;ses core.sessions;sale core.sales;pv core.product_versions;sub core.saas_subscriptions;plan core.saas_plan_versions;inv core.invitations;
 limit_n bigint;available bigint;amount bigint;remaining bigint;part bigint;cash_id uuid;selected uuid;
 prep core.event_payment_preparations;debt core.debts;
 preview core.previews;preview_data private.preview_payloads;dependencies jsonb;token text;scope_hash text;
 audit_delta jsonb; audit_recorded_at timestamptz; audit_before jsonb;
 
 
 cancel_at timestamptz;cancel_basis jsonb;
 start_at timestamptz;end_at timestamptz;terms jsonb;event_plan jsonb;do_consume bool;role_name text;state_name text;count_n int;limit_detail text;rejected_limit jsonb;limit_authorized boolean:=false;
begin
 if p_operation in ('seat_offer_issue_v1','seat_offer_expire_v1','request_expire_v1') then return private.p01_worker_execute(p_operation,r,p_ids);end if;
 if p_operation='subscription_boundary_apply_v1' then return private.p07_worker_execute(p_operation,r,p_ids);end if;
 if p_operation='privacy_execute_v1' then return private.p07_privacy_execute(r,p_ids);end if;
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role'
  and coalesce(claims->>'role','')<>'service_role' and not coalesce(data_api,false) then perform private.fail('FORBIDDEN');end if;
 usr:=private.operation_auth_user(p_actor_auth_id,p_session_id);
 if data_api then
  p_aux:=jsonb_build_object('centers_list_data_api',true,'verified_aal',case when claims->>'aal'='aal2' then 'aal2' else 'aal1' end);
 end if;
 if not (p_operation='account_sessions_revoke_v1' and r->>'mode'='current') then perform private.account_mfa_assert(usr.id,p_session_id,p_aux);end if;

 if p_operation in ('platform_operator_access_set_v1','account_delete_apply_v1') then
  lock table private.platform_operators in share row exclusive mode;
 end if;
 if p_operation in ('account_profile_update_v1','account_delete_apply_v1','account_delete_cancel_v1') then
  select * into actor from core.accounts where auth_user_id=usr.id for update;
 else
  select * into actor from core.accounts where auth_user_id=usr.id for share;
 end if;
 if not found then
  insert into core.accounts(id,auth_user_id,state) values(private.new_id(p_ids,10),usr.id,'active') on conflict(auth_user_id) do nothing;
  if p_operation in ('account_profile_update_v1','account_delete_apply_v1','account_delete_cancel_v1') then
   select * into actor from core.accounts where auth_user_id=usr.id for update;
  else
   select * into actor from core.accounts where auth_user_id=usr.id for share;
  end if;
 end if;
 if p_operation='job_status_get_v1' then out:=private.p07_privacy_status(r,actor.id,p_aux);if out is not null then return jsonb_build_object('ok',true,'data',out,'trace_id',trace);end if;if org is null then perform private.fail('NOT_FOUND');end if;end if;
 if p_operation in ('account_delete_status_get_v1','account_delete_cancel_v1') then return private.account_delete_withdrawal(p_operation,r,actor.id,p_ids);end if;
 if actor.state='deletion_pending' and p_operation='account_delete_apply_v1' then return private.p07_account_delete_replay(r,actor.id,p_ids,p_aux);end if;
 if actor.state<>'active' then perform private.fail('SESSION_REVOKED');end if;
 -- Reauth is trusted server context only; never retain the bearer proof in audit/receipt context.
 if p_operation in ('account_delete_apply_v1','organization_delete_apply_v1','account_sessions_revoke_v1') then r:=r-'reauth';end if;
 if p_operation='organization_delete_apply_v1' and exists(select 1 from core.organizations where id=org and state in ('deletion_pending','deleted')) then return private.p07_organization_delete_replay(r,actor.id,org,p_ids,p_aux);end if;
 if p_operation='tracking_directory_get_v1' and center is not null then
  -- While the organization is being erased its Owner can still follow the erasure.
  select l.person_id into person from core.organizations o join core.account_links l on l.org_id=o.id and l.person_id=o.owner_person_id and l.account_id=actor.id and l.state='active' and l.verified_at is not null
  where o.id=org and o.state='deletion_pending';
  if person is not null then return jsonb_build_object('ok',true,'data',private.tracking_directory(r,org,center,person,actor.id,usr.id,p_session_id,p_ids),'trace_id',trace);end if;
 end if;
 if p_operation='management_state_get_v1' and r->>'operation' in ('account_delete_preview_v1','organization_close_preview_v1','organization_reopen_v1','organization_delete_preview_v1') then out:=private.p07_lifecycle_management(r,actor.id);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);end if;
 platform:=exists(select 1 from private.platform_operators where auth_user_id=usr.id);
 select o.permission,o.billing_class into perm_code,billing from private.runtime_operations o
 where o.name=case when p_operation='role_revoke_preview_v1' and r->>'role'='center_manager'
  then 'center_manager_revoke_v1' else p_operation end;
 if not found then perform private.fail('NOT_FOUND');end if;
 if p_operation='account_access_accept_v1' then
  select * into inv from core.invitations where token_hash=encode(extensions.digest(r->>'token','sha256'),'hex');
  if not found then perform private.fail('INVITATION_UNAVAILABLE');end if;org:=inv.org_id;center:=inv.center_id;
 end if;
 if p_operation in ('account_delete_preview_v1','account_delete_apply_v1') and (org is not null or center is not null) then perform private.fail('VALIDATION_FAILED');end if;
 if org is not null then
  select s.owner_person_id,s.person_id into owner,person
  from private.operation_organization_authority(p_operation,r,org,actor.id,p_session_id,p_aux,platform,data_api) s;
  if p_operation='sale_preview_v1' and r?'document_purchase_id' then
   select x.payload into entry from core.previews v join private.preview_payloads x on x.preview_id=v.id
   join private.purchase_documents purchase on purchase.org_id=v.org_id and purchase.preview_id=v.id
   where v.org_id=org and v.actor_account_id=actor.id and v.operation='sale_apply_v1' and v.state='current'
    and v.id=(r->>'document_purchase_id')::uuid and x.expires_at>clock_timestamp()
    and (center is null or purchase.center_id=center) and not exists(
     select 1 from private.purchase_document_uses used where used.purchase_preview_id=v.id);
   if entry is null then perform private.fail('NOT_FOUND');end if;
   if not r?'product_version_id' then
    if r-ARRAY['client_api_version','request_id','org_id','center_id','document_purchase_id']<>'{}'::jsonb then perform private.fail('VALIDATION_FAILED');end if;
    r:=entry||jsonb_build_object('request_id',r->'request_id','document_purchase_id',r->'document_purchase_id');center:=(r->>'center_id')::uuid;
   end if;
  end if;
  select s.resolved_request,s.resolved_center into r,center
  from private.resolve_operation_center(p_operation,r,org,center,actor.id) s;
  if perm_code is distinct from 'settings.access' then
   cm:=center is not null and private.is_manager(org,person,center);
   org_reader:=private.is_org_reader(org,person);
  end if;
  if center is not null then perform private.assert_center(org,center);end if;
  mode:=private.organization_operation_mode(p_operation,r,org,person,owner,platform,perm_code,billing);
  if not data_api and p_aux->>'phase' is distinct from 'p06_authorize_original' then
   perform private.account_link_used(org,center,actor.id);
  end if;
 end if;
 if p_operation='management_state_get_v1' and r->>'operation' in ('center_discipline_set_v1','availability_exception_save_v1') then
  out:=private.starter_resource_page(r,org,center,person,actor.id);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation' in ('instructor_offer_send_v1','instructor_offer_decide_v1') then
  perform private.require_feature(org,'F20');
  if r#>>'{selector,operation}' is distinct from r->>'operation' or center is null then perform private.fail('VALIDATION_FAILED');end if;
  if r->>'operation'='instructor_offer_send_v1' then
   if not cm then perform private.fail('FORBIDDEN');end if;
   perform private.assert_resource(org,center,'person',(r#>>'{selector,key,person_id}')::uuid);
   select jsonb_build_object('entity',jsonb_build_object('type','sessions','id',s.id),'state',s.state,
    'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','sessions','id',s.id),'version',s.version)),
    'outside_weekly_hours',private.p06_available_seconds(org,center,'person',(r#>>'{selector,key,person_id}')::uuid,s.starts_at,s.ends_at)<extract(epoch from s.ends_at-s.starts_at))
    into out from core.sessions s where s.org_id=org and s.center_id=center and s.id=(r#>>'{selector,key,session_id}')::uuid;
  else
   if not private.starter_instructor_active(org,center,person) then perform private.fail('FORBIDDEN');end if;
   select jsonb_build_object('entity',null,'state',case when z.state='declined' then 'rejected' else z.state end,'versions','[]'::jsonb)
    into out from private.instructor_offers z where z.org_id=org and z.center_id=center and z.person_id=person
    and z.id=(r#>>'{selector,key,offer_id}')::uuid;
  end if;
  if out is null then perform private.fail('NOT_FOUND');end if;
  out:=out||jsonb_build_object('operation',r->'operation','exists',true,'as_of',statement_timestamp(),'current',jsonb_build_object(
   'operation',r->'operation','values',r#>'{selector,key}'));
  return jsonb_build_object('ok',true,'data',jsonb_build_object('items',jsonb_build_array(out),'next_cursor',null,'as_of',statement_timestamp()),'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation'='class_assignment_set_v1' then
  out:=private.class_duty_management(r,org,center,person);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation' in ('class_save_v1','program_preview_v1') then
  out:=private.studio_management_page(r,org,center,person,actor.id);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation'='role_assign_v1' then
  out:=private.instructor_management_page(r,org,center,person,actor.id);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation'='session_assignment_set_v1' then
  out:=private.instructor_attention_page(r,org,center,person,actor.id);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation'='room_save_v1' then
  out:=private.capacity_rooms_page(r,org,center,person);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation in('account_sessions_list_v1','account_session_label_v1','account_sessions_revoke_v1','account_security_history_get_v1') then
  if org is not null or center is not null then perform private.fail('VALIDATION_FAILED');end if;
  perform pg_advisory_xact_lock(hashtextextended('account.sessions.'||actor.id,0));
 end if;
 if p_operation='management_state_get_v1' and r->>'operation' in
 ('collection_record_v1','reservation_capacity_override_v1','student_credit_refund_v1','student_credit_offset_v1','debt_adjust_v1','sale_refund_preview_v1','collection_correct_preview_v1') then
  out:=private.action_management_page(r,org,center,actor.id,p_actor_auth_id,p_session_id,p_ids);
  return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation'='student_deactivate_v1'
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
 if p_operation='management_state_get_v1' and r->>'operation'='permission_set_v1' then
  out:=private.permission_management_page(r,org,center,actor.id,p_actor_auth_id,p_session_id,person,owner,cm);
  return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation'='sale_change_preview_v1' then
  out:=private.sale_change_inventory_page(r,org,center,actor.id,person,p_actor_auth_id,p_session_id,p_ids);
  return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation'='discipline_save_v1' then
  out:=private.discipline_management_page(r,org,person);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation'='settings_update_v1' then
  out:=private.center_work_calendar_management(r,org,center,person);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation in ('content_catalog_get_v1','content_catalog_save_v1') then perform private.content_catalog_access(r,org,center,person,platform);end if;
 if p_operation='document_accept_v1' and r?'rendered_document_id' then
  select document_version_id into linked from private.rendered_documents where org_id=org and id=(r->>'rendered_document_id')::uuid;
  if linked is null then perform private.fail('NOT_FOUND');end if;
  if r?'document_version_id' and (r->>'document_version_id')::uuid is distinct from linked then perform private.fail('NOT_FOUND');end if;
  r:=r||jsonb_build_object('document_version_id',linked);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation' in ('session_change_preview_v1','replacement_session_create_v1') then
  out:=private.session_management_page(r,org,center,actor.id,p_actor_auth_id,p_session_id,person,owner,cm);
  return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='finance_directory_get_v1' then
  out:=private.finance_directory(r,org,center,person,actor.id);
  return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation'='reservation_cancel_v1' and r#>>'{selector,key,directory}'='class' then
  out:=private.class_student_directory(r,org,center,person,actor.id);
  return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='products_management_list_v1' then
  out:=private.product_management_page(r,org,center,person,actor.id);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
  if p_operation='management_state_get_v1' and r->>'operation'='waitlist_join_v1' and r#>>'{selector,key,directory}'='session' then
   out:=private.session_waitlist_directory(r,org,center,person,actor.id);
   return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
  end if;
 if p_operation='calendar_get_v1' and coalesce((r->>'member_discovery')::bool,false) then
  out:=private.member_lesson_discovery(r,org,center,person,actor.id);
  return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='event_list_v1' and (r?'query' or r?'status' or coalesce((r->>'include_summary')::bool,false)) then
  out:=private.event_directory(r,org,center,person,actor.id);
  return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation'='waitlist_join_v1' and r#>>'{selector,key,directory}'='self' then
  out:=private.member_waitlist_directory(r,org,center,person,actor.id);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='member_document_contexts_get_v1' then
  out:=private.member_document_directory(r,org,center,person,actor.id);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='member_finance_currencies_get_v1' then
  out:=private.member_finance_currencies(r,org,center,person);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation'='notifications_read_set_v1' then
  out:=private.notification_selected_state(r,org,person);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation' in ('segment_save_v1','automation_save_v1') and r#>>'{selector,key,discovery}' is not null then
  out:=private.automation_insight_directory(r,org,center,person,actor.id);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 if p_operation='settings_update_v1' and r#>'{patch,public_application_form}' is not null then
  perform private.public_form_binding_validate(r,r->'patch',person);
 end if;
 if p_operation in ('instructor_offers_list_v1','instructor_offer_send_v1','instructor_offer_decide_v1') then
  perform private.assert_center(org,center);
  if p_operation='instructor_offer_decide_v1' or (p_operation='instructor_offers_list_v1' and not cm and not org_reader) then
   if (r->>'person_id')::uuid is distinct from person or not private.starter_instructor_active(org,center,person) then perform private.fail('FORBIDDEN');end if;
  end if;
 end if;
 -- Central permission mapping; no user_metadata or request actor/role can grant access.
 if p_operation='notification_preferences_set_v1' then perform private.notification_channel_guard(r);end if;
 if perm_code='preparation.resolve' then perform private.domain_preparation_access(r,org,center,person);end if;
 if perm_code='calendar.self' then perform private.personal_calendar_authorize(p_operation,r,actor.id,p_aux);end if;
 if p_operation='media_get_v1' then perform private.settings_media_access(r,org,actor.id,person);end if;
 if perm_code='settings.access' then if r->>'scope'='member' then perform private.sharing_catalog_publish(org,p_ids);end if;perform private.frontend_settings_access(r,actor.id,person,platform,case when p_aux->>'phase'='p06_authorize_original' then 'p06_authorize_original' else p_operation end);end if;
 if p_operation in ('person_merge_preview_v1','person_merge_approve_v1','person_merge_apply_v1') then perform private.p07_merge_access(p_operation,r,org,center,person,actor.id);end if;
 if p_operation in ('account_access_revoke_v1','account_link_remove_v1') then perform private.p07_revoke_access(p_operation,r,org,center,person);end if;
 if p_operation='report_export_start_v1' and not (r ? 'retry_job_id') then
  report_centers:=private.p06_report_scope(r,org,center,person,true);
 elsif p_operation in ('report_get_v1','report_export_start_v1','report_file_get_v1','import_upload_prepare_v1','import_preview_v1','import_apply_v1','import_rows_list_v1','import_rows_process_v1','report_build_v1','operation_status_get_v1','preview_get_v1','job_status_get_v1','audit_list_v1') then perform private.p06_access(p_operation,r,org,center,person,actor.id);end if;
 if p_operation in ('document_publication_preview_v1','document_upload_prepare_v1','document_version_publish_v1','document_requirements_get_v1','document_accept_v1','file_upload_complete_v1','notifications_list_v1','notification_mark_read_v1','notification_preferences_set_v1','segment_save_v1','automation_save_v1') then perform private.p05_access(p_operation,r,org,center,person,actor.id);end if;
 if p_operation in ('leads_list_v1','lead_save_v1','crm_activity_save_v1','trial_offer_create_v1','trial_registration_confirm_v1','lead_convert_v1','crm_followup_list_v1','public_application_review_v1') then perform private.p04_access(p_operation,r,org,center,person);end if;

 if p_operation in ('instructor_agreement_get_v1','instructor_agreement_accept_v1') or (p_operation='management_state_get_v1' and r->>'operation'='instructor_agreement_accept_v1') then perform private.digital_agreement_access(case when p_operation='management_state_get_v1' then 'instructor_agreement_accept_v1' else p_operation end,case when p_operation='management_state_get_v1' then r||(r#>'{selector,key}') else r end,org,center,person);elsif p_operation in ('content_catalog_get_v1','content_catalog_save_v1') then null;elsif perm_code='preparation.resolve' then null;elsif p_operation in ('studio_setup_list_v1','studio_setup_open_v1') then null;
 elsif perm_code='calendar.self' then null;elsif perm_code='templates.resolve' then out:=private.work_template_resolve(r,org,actor.id,person);elsif perm_code='media.read' then null;elsif perm_code='settings.access' then null;elsif perm_code in ('platform.owner','saas.operator') then if not platform then perform private.fail('FORBIDDEN');end if;
 elsif p_operation in ('account_get_v1','organizations_list_v1','account_access_accept_v1') then null;
 elsif p_operation in ('account_profile_update_v1','account_delete_preview_v1','account_delete_apply_v1') then null;
 elsif p_operation in('account_sessions_list_v1','account_session_label_v1','account_sessions_revoke_v1','account_security_history_get_v1') then null;
 elsif perm_code in ('org.owner','subscription.owner') then if person is distinct from owner then perform private.fail('FORBIDDEN');end if;
 elsif perm_code in ('org.manage','org.configuration') then if not org_reader then perform private.fail('FORBIDDEN');end if;
 elsif perm_code='policy.manage' then
  if center is null then if not org_reader then perform private.fail('FORBIDDEN');end if;
  elsif not cm and not org_reader then perform private.fail('FORBIDDEN');end if;
 elsif perm_code in ('request.write','request.resolve') then
  perform private.p01_request_access(p_operation,r,org,person,center);
 elsif perm_code='center.manager.assign' then
  if person is distinct from owner then perform private.fail('FORBIDDEN');end if;
  if mode='bootstrap' and (r->>'person_id')::uuid is distinct from person then perform private.fail('SUBSCRIPTION_NOT_STARTED');end if;
 elsif (p_operation='availability_save_v1' or p_operation='availability_exception_save_v1' and r->>'action'='request')
  and private.own_instructor_resource(org,center,person,r->'resource') then null;
 elsif p_operation='account_link_remove_v1' then null; elsif perm_code in ('center.manage','product.manage','entitlement.correct','finance.refund','event.close','attendance.correct','attendance.block') then perform private.assert_operation_center_manager(cm);
 elsif perm_code in ('schedule.manage','event.manage') then
  if not private.center_grant(org,person,center,perm_code) then perform private.fail('FORBIDDEN');end if;
  if not cm then perform private.staff_program_guard(p_operation,r,org,center);end if;
 elsif p_operation='person_update_v1' and private.member_detail_patch(r,org,center,person) then null;
 elsif perm_code in ('person.manage','person.activate','sale.write','finance.collect') then
  if not cm and not private.staff_grant(org,person,center,perm_code) then perform private.fail('FORBIDDEN');end if;
 elsif perm_code='crm.daily' then null;
 elsif p_operation='notifications_read_set_v1' then
  perform private.notification_read_scope(r,org,person);
 elsif p_operation in ('document_publication_preview_v1','document_upload_prepare_v1','document_version_publish_v1','document_requirements_get_v1','document_accept_v1','file_upload_complete_v1','notifications_list_v1','notification_mark_read_v1','notification_preferences_set_v1','segment_save_v1','automation_save_v1') then null; elsif p_operation in ('report_get_v1','report_export_start_v1','report_file_get_v1','import_upload_prepare_v1','import_preview_v1','import_apply_v1','import_rows_list_v1','import_rows_process_v1','report_build_v1','operation_status_get_v1','preview_get_v1','job_status_get_v1','audit_list_v1') then null; elsif p_operation in ('account_access_revoke_v1','account_link_remove_v1') then null; elsif p_operation in ('person_merge_preview_v1','person_merge_approve_v1','person_merge_apply_v1') then null; elsif p_operation='import_directory_get_v1' then
  if mutable or p_aux->>'phase'='p06_authorize_original' then perform private.p06_import_access(org,center,person,false); end if;
 elsif p_operation in ('tracking_directory_get_v1','audit_center_export_v1') then null; -- every item authorizes the original native context below
 elsif p_operation='document_directory_get_v1' then perform private.document_directory_access(r,org,center,person);
 elsif perm_code='invite.student' then
  if r?'instructor_class_ids' then
   if not private.is_manager(org,person,center) then perform private.fail('FORBIDDEN');end if;
   perform private.invitation_class_features(org);
  end if;
  if not private.can_invite(org,person,center,(r->>'person_id')::uuid) then perform private.fail('FORBIDDEN');end if;
 elsif perm_code='reservation.capacity_override' then
  perform private.capacity_authorize(org,person,center,(r->>'session_id')::uuid,r->>'reason');
 elsif p_operation='reservation_cancel_v1' and r?'reservation_id' then
  select v.person_id,v.session_id into target,cancel_session_id from core.reservations v
  where v.org_id=org and v.center_id=center and v.id=(r->>'reservation_id')::uuid;
  if not found then perform private.fail('NOT_FOUND');end if;
  if not cm and target is distinct from person and not private.staff_grant(org,person,center,'reservation.write') then perform private.fail('FORBIDDEN');end if;
 elsif perm_code in ('event.register','reservation.write') then
  if not cm and (r->>'person_id')::uuid is distinct from person and private.staff_grant(org,person,center,'reservation.write') is not true then
   -- Cancellation resolves the target person in its case branch; no target supplied is not broad access.
   if p_operation not in ('event_registration_cancel_v1','reservation_cancel_v1') then perform private.fail('FORBIDDEN');end if;
  end if;
 elsif perm_code='reservation.protection.manage' then
  if p_operation='reservation_impact_preview_v1' then entry:=r->'change';
  else select v.payload#>'{request,change}' into entry from private.preview_payloads v join core.previews p on p.id=v.preview_id where p.org_id=org and p.actor_account_id=actor.id and p.id=(r#>>'{preview,id}')::uuid;end if;
  if entry is null then perform private.fail('FORBIDDEN');end if;
  perform private.lesson_impact_authorize(org,center,person,entry);
 elsif p_operation='attendance_correction_request_v1' then
  perform private.attendance_request_session(r,org,center,person);
 elsif perm_code in('attendance.draft','attendance.close') then
  if not cm and not (perm_code='attendance.draft' and private.staff_grant(org,person,center,'attendance.draft'))
   and not private.lesson_duty(org,person,coalesce((r->>'session_id')::uuid,(select q.session_id from core.reservations q where q.org_id=org and q.id=(r->>'reservation_id')::uuid)),perm_code='attendance.close') then perform private.fail('FORBIDDEN');end if;
 elsif perm_code='earnings.manage' then
  if not cm then perform private.fail('FORBIDDEN');end if;
 elsif perm_code='earnings.read' then
  if not org_reader and not cm and not ((r->>'person_id')::uuid=person and center is not null and private.has_role(org,person,'instructor',center)) then perform private.fail('FORBIDDEN');end if;
 elsif perm_code='reservation.write' and p_operation in ('waitlist_join_v1','waitlist_leave_v1','seat_offer_accept_v1','seat_offer_reject_v1') then
  perform private.p01_wait_access(r,org,person,center);
 elsif p_operation='management_work_list_v1' then
  out:=private.management_work_page(r,org,center,person,actor.id);return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 elsif perm_code='management.inspect' and r->>'operation' in ('waitlist_join_v1','waitlist_leave_v1','seat_offer_accept_v1','seat_offer_reject_v1') then
  perform private.require_feature(org,'F12');
  if r#>>'{selector,operation}' is distinct from r->>'operation' then perform private.fail('VALIDATION_FAILED');end if;
  perform private.p01_wait_access(r,org,person,center);
 elsif perm_code='management.inspect' and r->>'operation' like 'lesson_request_%' then
  perform private.require_feature(org,'F09');
  if r#>>'{selector,operation}' is distinct from r->>'operation' then perform private.fail('VALIDATION_FAILED');end if;
  if r->>'operation'='lesson_request_create_v1' and (r#>>'{selector,key,lesson_request_id}' is not null or r#>>'{selector,key,requested_start}' is not null) then
   -- F09 and the outer account/org/billing gates already ran. Exact row read
   -- uses the same native page visibility as the request directory.
   perform private.p01_requests_page(r||(r#>'{selector,key}'),org,person,center);
  elsif r->>'operation'='lesson_request_create_v1' and r#>>'{selector,key,person_id}' is null then
   if not cm and not private.staff_grant(org,person,center,'request.resolve') then perform private.fail('FORBIDDEN');end if;
  else perform private.p01_request_access(r->>'operation',r||(r#>'{selector,key}'),org,person,center);end if;
 elsif perm_code='management.inspect' and private.is_crm_management_operation(r->>'operation') then
  if r#>>'{selector,operation}' is distinct from r->>'operation' then perform private.fail('VALIDATION_FAILED');end if;
  perform private.p04_read_access(r->>'operation',r||(r#>'{selector,key}'),org,center,person);
 elsif perm_code='management.inspect' and r->>'operation' in ('document_publication_preview_v1','document_upload_prepare_v1','document_version_publish_v1','file_upload_complete_v1','notification_mark_read_v1','notification_preferences_set_v1','segment_save_v1','automation_save_v1','document_accept_v1') then perform private.p05_access(r->>'operation',r||(r#>'{selector,key}'),org,center,person,actor.id);elsif perm_code='management.inspect' and r->>'operation' in ('report_export_start_v1','import_upload_prepare_v1','import_preview_v1','import_apply_v1') then perform private.p06_management(r,org,center,person,actor.id);elsif perm_code='management.inspect' and r->>'operation' in ('account_access_revoke_v1','account_link_remove_v1') then perform private.p07_revoke_management(r,org,center,person);elsif perm_code='management.inspect' and r->>'operation'='account_profile_update_v1' then perform private.p07_profile_management(r,actor.id);elsif perm_code='management.inspect' and r->>'operation' in ('person_merge_preview_v1','person_merge_approve_v1') then perform private.p07_merge_management(r,org,center,person,actor.id);elsif perm_code='management.inspect' and r->>'operation' in ('subscription_period_change_request_v1','subscription_upgrade_quote_v1','subscription_downgrade_request_v1','subscription_change_cancel_v1','subscription_renewal_set_v1','saas_grace_extend_v1') then perform private.p07_subscription_management(r,org,person,platform);elsif perm_code='management.inspect' and r->>'operation'='availability_save_v1' then
  if not cm and not private.own_instructor_resource(org,center,person,r#>'{selector,key,resource}') then perform private.fail('FORBIDDEN');end if;
  perform private.require_feature(org,'F02');
 elsif perm_code='management.inspect' then
  if r->>'operation'<>'negcredit_valuation_set_v1' then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  if not cm then perform private.fail('FORBIDDEN');end if;perform private.require_feature(org,'F15');
 elsif p_operation like 'settlement_%' then
  perform private.settlement_authorize(p_operation,r,org,actor.id,person);
  if p_operation='settlement_request_decide_v1' then
   select 32+2*jsonb_array_length(q.dependencies) into count_n from private.settlement_requests q where q.org_id=org and q.id=(r->>'settlement_request_id')::uuid;
   if cardinality(p_ids)<count_n then return jsonb_build_object('_internal_retry','uuid_bank_exhausted','required_uuid_count',count_n);end if;
  end if;
 elsif perm_code='event.attendance' then
  if not cm and not private.event_assignee(org,person,coalesce((r->>'event_id')::uuid,(select event_id from core.event_registrations where org_id=org and id=(r->>'registration_id')::uuid))) then perform private.fail('FORBIDDEN');end if;
 elsif perm_code='finance.read' then
  if person is null then perform private.fail('NOT_FOUND');end if;
 elsif perm_code in ('org.read','person.read','schedule.read') then
  if person is null then perform private.fail('NOT_FOUND');end if;
 else perform private.fail('FORBIDDEN');
 end if;
 limit_authorized:=true;

 if p_operation='file_upload_complete_v1' and p_aux->>'phase'='storage_context' then
  select * into row_record from core.files where org_id=org and id=(r->>'file_id')::uuid;
  return jsonb_build_object('_internal_storage',jsonb_build_object('object_key',row_record.object_key,'bytes',row_record.size_bytes,'mime',row_record.mime,'checksum',row_record.checksum,'state',row_record.state,'purpose',row_record.purpose));
 end if;

 if p_operation='report_file_get_v1' then mutable:=false;end if;
 if p_operation='product_state_set_v1' and (select v.kind from core.product_versions v where v.org_id=org and v.center_id=center and v.product_id=(r->>'product_id')::uuid order by v.effective_at desc,v.created_at desc,v.id desc limit 1)='timed' then perform private.require_feature(org,'F16');end if;
 if p_aux->>'phase'='p06_authorize_original' then
  if p_operation='notifications_read_set_v1' and r?'all_unread' and not exists(
   select 1 from core.operation_receipts o where o.org_id=org and o.actor_account_id=actor.id
    and o.operation=p_operation and o.key_hash=encode(extensions.digest(r->>'operation_key','sha256'),'hex')
    and private.p07_same_person(org,o.business_reference,person)
  ) then perform private.fail('NOT_FOUND');end if;
  if not private.p06_trackable(p_operation) then perform private.fail('FORBIDDEN');end if;
  -- Generic registration/cancellation gates resolve some targets in the case
  -- branch. Recovery must resolve those targets before an early authorization.
  if perm_code in ('event.register','reservation.write','person.read','org.read','schedule.read') and not org_reader and not cm then
   target:=coalesce((r->>'person_id')::uuid,(select person_id from core.reservations where org_id=org and id=(r->>'reservation_id')::uuid),(select person_id from core.event_registrations where org_id=org and id=(r->>'registration_id')::uuid));
   if not private.p07_same_person(org,target,person) then perform private.fail('FORBIDDEN');end if;
  end if;
  return jsonb_build_object('_internal_authorized',true);
 end if;
 -- File preflight is live-authorized but does not create a job or a receipt.
 if p_operation='import_preview_v1' and p_aux->>'phase'='p06_import_file' then
  select * into receipt from core.operation_receipts where org_id=org and actor_account_id=actor.id and operation=p_operation and key_hash=encode(extensions.digest(r->>'operation_key','sha256'),'hex');
  if receipt.id is not null then
   if receipt.payload_hash is distinct from encode(extensions.digest((r-'operation_key'-'request_id')::text,'sha256'),'hex') then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
   if receipt.state='succeeded' then
    if receipt.result_expires_at<=clock_timestamp() then perform private.fail('OPERATION_RESULT_EXPIRED');end if;
    return jsonb_set(receipt.result,'{trace_id}',to_jsonb(trace));
   end if;
  end if;
  return private.p06_import(p_operation,r,org,center,person,actor.id,operation_id,p_ids,p_aux);
 end if;
 if p_operation='import_preview_v1' and p_aux->>'import_verified'='true' and cardinality(p_ids)<40+jsonb_array_length(p_aux->'rows') then return jsonb_build_object('_internal_retry','uuid_bank_exhausted','required_uuid_count',40+jsonb_array_length(p_aux->'rows'));end if;
 -- Check a ready file on every descriptor/download read, before any replay.
 if p_operation='report_file_get_v1' and p_aux->>'phase'='p06_download' then return private.p06_report(p_operation,r,org,center,person,actor.id,p_ids,p_aux);end if;
 if p_operation='import_rows_list_v1' and p_aux->>'phase'='p06_import_skipped_download' then
  return private.p06_import_apply_result(org,(r->>'job_id')::uuid,person,actor.id,true);
 end if;
 if p_operation='reservation_capacity_override_v1' then perform private.capacity_authorize(org,person,center,(r->>'session_id')::uuid,r->>'reason');end if;
 if p_operation='management_state_get_v1' and r->>'operation'='instructor_agreement_accept_v1' then return jsonb_build_object('ok',true,'data',private.digital_agreement_management(r,org,center,person,actor.id,p_ids),'trace_id',trace);end if;
 if p_operation in ('discipline_save_v1','center_discipline_set_v1') then perform private.discipline_presentation_access(p_operation,r,org);end if;
 if p_operation='lead_save_v1' and r?'pipeline' then
  perform private.crm_pipeline_resolve(org,center,r->'pipeline');
  audit_delta:=jsonb_build_object('pipeline_before',(select pipeline from core.leads where org_id=org and id=(r->>'lead_id')::uuid));
 end if;
 if p_operation='leads_list_v1' and coalesce((r->>'include_pipeline')::boolean,false) then perform private.crm_pipeline_feature(org);end if;
 if p_operation='attendance_mark_v1' and r?'entries' then
  if r?'result' or r?'reservation_id' or r->>'session_id' is null or jsonb_typeof(r->'entries') is distinct from 'array'
   or jsonb_array_length(r->'entries') not between 1 and 200
   or jsonb_array_length(r->'entries')<>(select count(distinct (x->>'reservation_id')::uuid) from jsonb_array_elements(r->'entries') x)
   then perform private.fail('VALIDATION_FAILED');end if;
  for entry in select value from jsonb_array_elements(r->'entries') loop
   if entry-ARRAY['reservation_id','expected_version','result','reason']<>'{}'::jsonb or entry->>'expected_version' is null
    or entry->>'result' is null or (entry->>'result'='blocked') is distinct from (entry?'reason') then perform private.fail('VALIDATION_FAILED');end if;
   if entry->>'result'='blocked' then perform private.assert_operation_center_manager(cm);end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(r->'entries') e where e->>'result'='blocked') then
   perform private.starter_request_guard('attendance_block_v1',r-'entries'-'session_id',org);
  end if;
 end if;
 if p_operation='event_registration_cancel_v1' and r?'preparation_id' then
  perform private.assert_operation_center_manager(cm);
  if r?'registration_id' or coalesce(btrim(r->>'reason'),'')='' then perform private.fail('VALIDATION_FAILED');end if;
  if not exists(select 1 from core.event_payment_preparations p where p.org_id=org and p.center_id=center and p.id=(r->>'preparation_id')::uuid)
   then perform private.fail('NOT_FOUND');end if;
 end if;
 if p_operation='negative_limit_set_v1' and not private.personal_negative_limits_enabled(org) then perform private.fail('FORBIDDEN');end if;
 if r?'work_calendar_exception' or (p_operation in ('program_apply_v1','session_change_apply_v1') and exists(
  select 1 from core.previews p join private.preview_payloads v on v.preview_id=p.id
  where p.org_id=org and p.actor_account_id=actor.id and p.operation=p_operation and p.id=(r#>>'{preview,id}')::uuid
   and v.token_hash=encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex') and v.payload->'request'?'work_calendar_exception'))
 then perform private.work_calendar_exception_authorize(org,center,person);end if;
 if p_operation='platform_invoice_publish_v1' and p_aux->>'phase'='invoice_upload_context' then
  return jsonb_build_object('_internal_invoice',private.platform_invoice_storage(org,(r->>'invoice_id')::uuid,false));
 end if;
 if p_operation='import_apply_v1' and r?'selected_row_numbers' then
  r:=jsonb_set(r,'{selected_row_numbers}',private.import_selected_rows(r->'selected_row_numbers'));
 end if;
 if p_operation='permission_set_v1' then
  for entry in select value from jsonb_array_elements(case when r?'grants' then r->'grants' else jsonb_build_array(r) end) loop
   perform private.permission_target_check(org,center,(r->>'person_id')::uuid,entry->>'permission');
  end loop;
 end if;
 if mutable then
  payload_digest:=encode(extensions.digest((r-'operation_key'-'request_id')::text,'sha256'),'hex');key_digest:=encode(extensions.digest(r->>'operation_key','sha256'),'hex');
  insert into core.operation_receipts(id,org_id,actor_account_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at)
   values(operation_id,org,actor.id,actor.id::text,p_operation,key_digest,payload_digest,'in_progress',now()+interval '30 days')
   on conflict do nothing returning * into receipt;
  if not found then
   -- Bootstrap receipts acquire an organization after the initial insert.
   if p_operation='organization_create_v1' then
    select * into receipt from core.operation_receipts
     where actor_fingerprint=actor.id::text and operation='organization_create_v1' and key_hash=key_digest for update;
   elsif org is null then
    select * into receipt from core.operation_receipts
     where org_id is null and actor_fingerprint=actor.id::text and operation=p_operation and key_hash=key_digest for update;
   else
    select * into receipt from core.operation_receipts
     where org_id=org and actor_fingerprint=actor.id::text and operation=p_operation and key_hash=key_digest for update;
   end if;
   if not found then perform private.fail('INTEGRITY_VIOLATION'); end if;
  end if;
  if receipt.payload_hash<>payload_digest then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
  if p_operation='notifications_read_set_v1' and r?'all_unread' and receipt.state='succeeded'
   and private.p07_same_person(org,receipt.business_reference,person) is not true then perform private.fail('NOT_FOUND');end if;
  operation_id:=receipt.id;
  if receipt.state='succeeded' then
   if receipt.result_expires_at<now() then perform private.fail('OPERATION_RESULT_EXPIRED');end if;
   perform private.starter_replay_guard(p_operation,org,receipt.business_reference);
   out:=receipt.result;
   if out->'data' ? 'replayed' then out:=jsonb_set(out,'{data,replayed}','true');end if;
   return jsonb_set(out,'{trace_id}',to_jsonb(trace));
  end if;
 end if;
 if mutable and org is not null then audit_before:=private.audit_facts_before(p_operation,org,center,actor.id,r);end if;
 if perm_code='settings.access' and not mutable and private.is_settings_read_operation(p_operation) then
  out:=private.frontend_settings_read(p_operation,r,actor.id,person);
  return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;
 case p_operation
 when 'report_export_start_v1' then
  if report_centers is not null then
   terms:=private.p06_enqueue_report(r,org,center,person,actor.id,private.new_id(p_ids,2),report_centers,null);
  else
   terms:=private.p06_report(p_operation,r,org,center,person,actor.id,p_ids,p_aux);
  end if;
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';
 when 'account_get_v1' then
  select jsonb_build_object('id',actor.id,'state',actor.state,
    'display_name',coalesce(private.account_display_label(p,n,usr,true),''),
    'profile_notices',private.p07_profile_inbox(actor.id),
    'identity',case when u.id is not null then private.account_identity_payload(u,n)||case when n.gender is not null then jsonb_build_object('gender',n.gender) else '{}'::jsonb end end)
  into out from (values(actor.id,actor.auth_user_id)) as a(id,auth_user_id)
  left join private.p07_profiles p on p.account_id=a.id
  left join private.account_identity_names n on n.account_id=a.id
  left join auth.users u on u.id=a.auth_user_id;
 when 'person_get_v1','people_list_v1','center_manager_assign_v1','manager_self_assign_center_v1',
      'org_manager_assign_v1','role_assign_v1','role_revoke_preview_v1','center_manager_revoke_v1',
      'org_manager_revoke_v1','role_revoke_v1','person_create_v1','student_activate_v1',
      'account_access_send_v1','account_access_accept_v1','permission_set_v1','person_discipline_set_v1',
      'student_deactivate_v1','person_update_v1','roles_list_v1','account_access_revoke_v1',
      'account_link_remove_v1' then
  select d.data,d.primary_id,d.entity_version,d.subject_table,d.audit_diff,d.audited_request,d.effective_center_id,d.actor_person_id
  into out,record_id,version_n,subject,audit_delta,r,center,person
  from private.execute_people_operation(p_operation,r,org,center,person,actor.id,record_id,operation_id,
   p_ids,p_aux,cm,org_reader,inv.id,usr.email) d;
 when 'session_get_v1','calendar_get_v1','reservation_list_v1','class_save_v1',
      'session_create_v1','reservation_create_v1','reservation_capacity_override_v1','reservation_cancel_v1',
      'room_save_v1','availability_save_v1','availability_exception_save_v1','program_preview_v1',
      'session_change_preview_v1','program_apply_v1','session_change_apply_v1','session_capacity_set_v1',
      'session_assignment_set_v1','class_assignment_set_v1','negative_limits_get_v1','negative_limit_set_v1',
      'reservation_impact_preview_v1','reservation_impact_apply_v1','attendance_get_v1','attendance_mark_v1',
      'attendance_block_v1','attendance_close_v1','attendance_correct_preview_v1','attendance_correct_apply_v1',
      'attendance_start_v1','lesson_request_create_v1','lesson_request_withdraw_v1','lesson_request_reject_v1',
      'lesson_request_offer_alternative_v1','lesson_request_accept_alternative_v1','lesson_request_approve_v1','waitlist_join_v1',
      'waitlist_leave_v1','seat_offer_accept_v1','seat_offer_reject_v1','session_cancel_preview_v1',
      'session_cancel_apply_v1','replacement_session_create_v1','series_membership_preview_v1','series_membership_apply_v1' then
  select d.data,d.primary_id,d.entity_version,d.subject_table,d.audit_diff,d.audited_request,d.effective_center_id,d.actor_person_id
  into out,record_id,version_n,subject,audit_delta,r,center,person
  from private.execute_schedule_operation(p_operation,r,org,center,person,actor.id,record_id,operation_id,
   p_ids,p_aux,cm,org_reader,trace,cancel_session_id,p_actor_auth_id,p_session_id) d;
 when 'organizations_list_v1' then
  out:=jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'state',o.state,'access_mode',private.access_mode(o.id),'version',o.version)) from core.account_links l join core.organizations o on o.id=l.org_id
   where l.account_id=actor.id and l.state='active' and case o.state
    when 'deleted' then false
    when 'deletion_pending' then not private.organization_directory_erased(o.id)
    else true end),'[]'::jsonb),'next_cursor',null);
 when 'organization_create_v1' then
  if r?'studio_setup_id' then
   perform 1 from core.accounts a join auth.users u on u.id=a.auth_user_id
   where a.id=(r->>'verified_account_id')::uuid and a.state='active' and u.email_confirmed_at is not null and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<statement_timestamp()) for update of a;
   if not found or exists(select 1 from core.account_links l where l.account_id=(r->>'verified_account_id')::uuid and l.state='active')
   then perform private.fail('INVALID_STATE_TRANSITION');end if;
   perform 1 from private.studio_setup_requests s where s.id=(r->>'studio_setup_id')::uuid
    and s.account_id=(r->>'verified_account_id')::uuid and s.organization_id is null and s.name=btrim(r->>'name') for update;
   if not found then perform private.fail('NOT_FOUND');end if;
  end if;
  select * into row_record from core.accounts a join auth.users u on u.id=a.auth_user_id where a.id=coalesce((r->>'verified_account_id')::uuid,(r->>'replacement_verified_account_id')::uuid) and a.state='active' and u.email_confirmed_at is not null;
  if not found then perform private.fail('ACCOUNT_LINK_REQUIRED');end if;
  if not exists(select 1 from core.saas_plan_versions where id=(r->>'initial_plan_id')::uuid) then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  if not private.plan_sale_lock((select name from core.saas_plan_versions where id=(r->>'initial_plan_id')::uuid)) then perform private.fail('INVALID_STATE_TRANSITION');end if;
  org:=record_id;owner:=private.new_id(p_ids,11);
  insert into core.organizations(id,org_id,name,owner_person_id,state) values(org,org,r->>'name',owner,'active');
  insert into core.people(id,org_id,display_name,state) values(owner,org,coalesce(row_record.raw_user_meta_data->>'display_name',row_record.email),'active');
  insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values(private.new_id(p_ids,12),org,(r->>'verified_account_id')::uuid,owner,'active',now());
  insert into core.saas_subscriptions(id,org_id,plan_version_id,state,cancel_at_period_end) values(private.new_id(p_ids,13),org,(r->>'initial_plan_id')::uuid,'pending_payment',false);
  if exists(select 1 from core.saas_plan_versions where id=(r->>'initial_plan_id')::uuid and name in ('starter','pro','business')) then
   insert into core.policy_versions(id,org_id,scope_center_id,key,effective_at,mandatory,value,previous_id,version)
    values(private.new_id(p_ids,31),org,null,'negative_default',transaction_timestamp(),false,'{"kind":"integer","value":0}'::jsonb,null,1),
          (private.new_id(p_ids,32),org,null,'debt_booking',transaction_timestamp(),false,'{"kind":"boolean","value":true}'::jsonb,null,1),
          (private.new_id(p_ids,33),org,null,'debt_participation',transaction_timestamp(),false,'{"kind":"boolean","value":true}'::jsonb,null,1),
          (private.new_id(p_ids,34),org,null,'reservation_window',transaction_timestamp(),false,'{"kind":"window","opens_minutes_before":10080,"closes_minutes_before":0,"manager_exception":false}'::jsonb,null,1);
   audit_delta:=jsonb_build_object('initial_policy',jsonb_build_object('key','negative_default','value',0,'source','FD07','policy_version_id',private.new_id(p_ids,31),'debt_booking_policy_id',private.new_id(p_ids,32),'debt_participation_policy_id',private.new_id(p_ids,33),'reservation_window_policy_id',private.new_id(p_ids,34)));
  end if;
  subject:='organizations';
 when 'organization_get_v1' then
  if not org_reader and not exists(select 1 from core.role_assignments where org_id=org and person_id=person and role='center_manager' and state='active') then perform private.fail('FORBIDDEN');end if;
  select jsonb_build_object('id',id,'name',name,'state',state,'access_mode',private.access_mode(org),'version',version) into out from core.organizations where id=org;
 when 'platform_owner_set_v1','platform_owner_remove_v1' then
  if p_operation='platform_owner_remove_v1' and r->>'replacement_verified_account_id' is null then perform private.fail('OWNER_TRANSFER_REQUIRED');end if;
  select a.id as account_id,u.email,u.raw_user_meta_data into row_record from core.accounts a join auth.users u on u.id=a.auth_user_id where a.id=coalesce((r->>'verified_account_id')::uuid,(r->>'replacement_verified_account_id')::uuid) and a.state='active' and u.email_confirmed_at is not null;
  if not found then perform private.fail('ACCOUNT_LINK_REQUIRED');end if;
  selected:=private.person_for(org,row_record.account_id);
  if selected is null then
   selected:=record_id;
   insert into core.people(id,org_id,display_name,state) values(selected,org,coalesce(row_record.raw_user_meta_data->>'display_name',row_record.email),'active');
   insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values(private.new_id(p_ids,11),org,row_record.account_id,selected,'active',now());
  end if;
  update core.organizations set owner_person_id=selected,version=version+1 where id=org returning version into version_n;record_id:=org;subject:='organizations';
 when 'center_create_v1' then
  if not exists(select 1 from pg_timezone_names where name=r->>'timezone') then perform private.fail('VALIDATION_FAILED');end if;
  limit_n:=private.plan_limit(org,'centers');if limit_n is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  select count(*) into amount from core.centers where org_id=org and state='active';
  if amount>=limit_n then perform private.fail_plan_limit('centers',amount,limit_n);end if;
  insert into core.centers(id,org_id,center_id,name,timezone,state) values(record_id,org,record_id,r->>'name',r->>'timezone','active');subject:='centers';
 when 'centers_list_v1' then
  if coalesce((r->>'include_setup_status')::boolean,false) then
   entry:=private.center_setup_status(org,center,person);
   select jsonb_build_object('items',jsonb_build_array(jsonb_build_object('id',c.id,'name',c.name,'timezone',c.timezone,'state',c.state,'accessible',true,'version',c.version,'setup_status',entry)),'next_cursor',null)
    into out from core.centers c where c.org_id=org and c.id=center;
  else
  out:=private.centers_read_rows(org,person,org_reader,center);
  end if;
 when 'discipline_save_v1','center_discipline_set_v1','disciplines_list_v1','policy_publish_v1',
      'policies_get_v1','settings_catalog_get_v1','settings_get_v1','settings_update_v1',
      'settings_reset_preview_v1','settings_reset_apply_v1','settings_history_get_v1' then
  select d.data,d.primary_id,d.entity_version,d.subject_table,d.audit_diff,d.audited_request,d.effective_center_id,d.actor_person_id
  into out,record_id,version_n,subject,audit_delta,r,center,person
  from private.execute_configuration_operation(p_operation,r,org,center,person,actor.id,record_id,operation_id,
   p_ids,p_aux,cm,org_reader,p_session_id) d;
 when 'saas_payment_submit_v1','saas_payment_verify_v1' then
  -- Five minutes absorbs a client clock that runs ahead, as in private.record_collection.
  if (r->>'occurred_at')::timestamptz>clock_timestamp()+interval '5 minutes' then perform private.fail('VALIDATION_FAILED');end if;
  if r->>'quote_id' is not null or exists(select 1 from private.p07_payment_quotes x join core.saas_payment_verifications p on p.id=x.payment_id where p.org_id=org and x.payment_id=(r->>'payment_id')::uuid) then
   terms:=private.p07_subscription_command(p_operation,r,org,actor.id,operation_id,p_ids);
  else terms:=private.p07_normal_payment(p_operation,r,org,actor.id,operation_id,p_ids);end if;
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;version_n:=(terms->>'version')::bigint;subject:=terms->>'subject';
 when 'subscription_get_v1' then
  select * into sub from core.saas_subscriptions where org_id=org order by created_at desc,id desc limit 1;
  select * into plan from core.saas_plan_versions where id=sub.plan_version_id;
  out:=jsonb_build_object('state',case when private.access_mode(org)='closed' and sub.state='active' then 'suspended' when private.access_mode(org)='grace' then 'grace' else sub.state end,'plan',plan.name,'period_start',case when sub.state='pending_payment' then null else private.p07_period_start(sub) end,'period_end',sub.period_end,'grace_until',sub.grace_until,'cancel_at_period_end',sub.cancel_at_period_end,'billing',(private.subscription_billing(org)||jsonb_build_object('downgrade_options',private.subscription_downgrade_options(org,person),'upgrade_options',private.subscription_upgrade_options(org,person))),'subscription_version',sub.version,'pending_change',(select jsonb_build_object('type','saas_change_requests','id',id) from core.saas_change_requests where org_id=org and state='scheduled' order by created_at desc,id desc limit 1),'limits',private.commercial_plan_limits(plan.name),'usage',private.commercial_plan_usage(org));

  
  if plan.name='starter' or exists(select 1 from core.saas_change_requests c join private.starter_change_scopes x on x.change_id=c.id where c.org_id=org and c.state='scheduled') then
   out:=out||jsonb_build_object('subscription_version',sub.version,'starter_scope_required',private.starter_scope_required(org),
    'starter_scope',(select jsonb_build_object('center_id',x.kept_center_id,'scope',x.starter_scope) from private.p07_subscription_scope x where x.subscription_id=sub.id and x.starter_scope is not null),
    'pending_starter_scope',(select jsonb_build_object('center_id',c.kept_center_id,'scope',x.scope) from core.saas_change_requests c join private.starter_change_scopes x on x.change_id=c.id where c.org_id=org and c.state='scheduled' order by c.created_at desc,c.id desc limit 1));
  end if;
 when 'product_state_set_v1','product_publish_v1','collection_record_v1','entitlements_get_v1',
      'products_list_v1','credit_adjust_v1','entitlement_extend_v1','freeze_preview_v1',
      'freeze_apply_v1','freeze_end_preview_v1','freeze_end_apply_v1','freeze_cancel_preview_v1',
      'freeze_cancel_apply_v1','sale_terminate_preview_v1','sale_terminate_apply_v1','sale_change_preview_v1',
      'sale_change_apply_v1','sale_renew_preview_v1','sale_renew_apply_v1','finance_get_v1',
      'collection_correct_preview_v1','collection_correct_apply_v1','sale_refund_preview_v1','sale_refund_apply_v1',
      'instructor_payment_record_v1','instructor_payment_correct_v1' then
  select d.data,d.primary_id,d.entity_version,d.subject_table,d.audit_diff,d.audited_request,d.effective_center_id,d.actor_person_id
  into out,record_id,version_n,subject,audit_delta,r,center,person
  from private.execute_sale_operation(p_operation,r,org,center,person,actor.id,record_id,operation_id,
   p_ids,p_aux,p_actor_auth_id,p_session_id) d;
 when 'sale_preview_v1' then
  if exists(select 1 from core.product_versions p where p.org_id=org and p.id=(r->>'product_version_id')::uuid and p.kind='timed') then perform private.require_feature(org,'F16');end if;
  target:=(r->>'person_id')::uuid;
  if not exists(select 1 from core.people where org_id=org and id=target) then perform private.fail('NOT_FOUND');end if;
  select * into pv from core.product_versions where org_id=org and center_id=center and id=(r->>'product_version_id')::uuid;
  if not found then perform private.fail('NOT_FOUND');end if;
  if (r->>'end_date')::date<=(r->>'start_date')::date then perform private.fail('VALIDATION_FAILED');end if;
  perform private.sale_discount_amount(org,center,person,pv.id,r->>'net_minor');
  scope_hash:=encode(extensions.digest(r::text,'sha256'),'hex');token:=p_aux->>'token';
  dependencies:=jsonb_build_object('versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','product_versions','id',pv.id),'version',coalesce(pv.version,1))),'policy_hashes','[]'::jsonb,'permission_hash',actor.id::text);
  out:=jsonb_build_object('id',record_id,'token',token,'scope_hash',scope_hash,'dependencies',dependencies,'effects','[]'::jsonb,'blockers','[]'::jsonb,'expires_at',now()+interval '15 minutes');
  insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state) values(record_id,org,actor.id,'sale_apply_v1',scope_hash,dependencies,jsonb_build_object('effects',out->'effects','blockers',out->'blockers'),'current');
  insert into private.preview_payloads(preview_id,payload,expires_at,token_hash) values(record_id,r,now()+interval '15 minutes',encode(extensions.digest(token,'sha256'),'hex'));
  terms:=private.sale_impact(r,org,center,actor.id,person,trace);dependencies:=terms->'dependencies';
  out:=out||terms||jsonb_build_object('discount',private.sale_discount_availability(org,center,person,pv.price_minor));
  update core.previews set dependencies=terms->'dependencies',result=out-'token'-'discount' where id=record_id;if not r?'document_purchase_id' then perform private.purchase_pin(record_id,org,center,(r->>'person_id')::uuid,(r->>'product_version_id')::uuid);end if;
 when 'sale_apply_v1' then

  if exists(select 1 from private.preview_payloads x join core.product_versions p on p.org_id=org and p.id=(x.payload->>'product_version_id')::uuid where x.preview_id=(r#>>'{preview,id}')::uuid and p.kind='timed') then perform private.require_feature(org,'F16');end if;
  select * into preview from core.previews where org_id=org and id=(r#>>'{preview,id}')::uuid for update;
  select * into preview_data from private.preview_payloads where preview_id=preview.id;
  if preview.id is null or preview.state<>'current' or preview.actor_account_id<>actor.id or preview.operation<>p_operation or preview_data.expires_at<=now() or preview_data.token_hash<>encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex') then perform private.fail('PREVIEW_STALE');end if;
  entry:=preview_data.payload;target:=(entry->>'person_id')::uuid;
  if (entry->>'center_id')::uuid is distinct from center then perform private.fail('PREVIEW_STALE');end if;
  select * into pv from core.product_versions where org_id=org and center_id=center and id=(entry->>'product_version_id')::uuid;
  if pv.id is null or coalesce(pv.version,1)<>(preview.dependencies#>>'{versions,0,version}')::bigint then perform private.fail('PREVIEW_STALE');end if;
  if not exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and kind='student' and state='active') then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
  select timezone into token from core.centers where org_id=org and id=center;
  start_at:=(entry->>'start_date')::date::timestamp at time zone token;end_at:=(entry->>'end_date')::date::timestamp at time zone token;
  if to_char(start_at at time zone token,'YYYY-MM-DD HH24:MI')<>entry->>'start_date'||' 00:00'
    or to_char(end_at at time zone token,'YYYY-MM-DD HH24:MI')<>entry->>'end_date'||' 00:00'
    or (start_at-interval '1 hour') at time zone token=start_at at time zone token or (start_at+interval '1 hour') at time zone token=start_at at time zone token then perform private.fail('VALIDATION_FAILED');end if;
  terms:=private.sale_impact(entry,org,center,actor.id,person,trace);
  if terms->'dependencies' is distinct from preview.dependencies or terms->'sale' is distinct from preview.result->'sale' then perform private.fail('PREVIEW_STALE');end if;
  if jsonb_array_length(terms->'blockers')>0 then perform private.fail(terms#>>'{blockers,0,code}');end if;
  perform private.complete_initial_sale(org,center,person,target,record_id,operation_id,p_ids,
   pv,preview,entry,terms->'sale'->'deficits',start_at,end_at,token);
  subject:='sales';
 when 'event_save_v1' then
  event_plan:=private.event_save_plan(org,center,r,cm);r:=r||jsonb_build_object('terms',event_plan->'terms');
  perform private.event_capacity_request(org,center,r);
  if not exists(select 1 from pg_timezone_names where name=r->>'timezone') or (r#>>'{venue,kind}'='external' and not exists(select 1 from pg_timezone_names where name=r#>>'{venue,timezone}')) then perform private.fail('VALIDATION_FAILED');end if;
  if (r#>>'{capacity,nominal}')::bigint>(r#>>'{capacity,maximum}')::bigint or (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
  if r#>>'{venue,kind}'='external' and (r#>>'{venue,name}' is null or r#>>'{venue,address}' is null) then perform private.fail('VALIDATION_FAILED');end if;
  if r#>>'{venue,kind}'='internal' and not exists(select 1 from core.rooms where org_id=org and center_id=center and id=(r#>>'{venue,room_id}')::uuid) then perform private.fail('NOT_FOUND');end if;
  for entry in select * from jsonb_array_elements(r->'discipline_ids') loop if not exists(select 1 from core.disciplines where org_id=org and id=(entry#>>'{}')::uuid) then perform private.fail('NOT_FOUND');end if;end loop;
  for entry in select * from jsonb_array_elements(r#>'{terms,allowed_product_version_ids}') loop if not exists(select 1 from core.product_versions where org_id=org and id=(entry#>>'{}')::uuid) then perform private.fail('NOT_FOUND');end if;end loop;
  perform 1 from core.centers where org_id=org and id=center for key share;
  for entry in select * from jsonb_array_elements(event_plan->'duties') loop
   if not exists(select 1 from core.event_assignments a join core.events v on v.org_id=a.org_id and v.id=a.event_id
    where a.org_id=org and a.event_id=(r->>'event_id')::uuid and a.person_id=(entry->>'person_id')::uuid
     and v.starts_at=(r#>>'{interval,starts_at}')::timestamptz and v.ends_at=(r#>>'{interval,ends_at}')::timestamptz) then
    perform private.assert_availability(org,center,'person',(entry->>'person_id')::uuid,(r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz);
   end if;
  end loop;
  if r#>>'{venue,kind}'='internal' and exists(select 1 from core.availability_exceptions x where x.org_id=org and x.center_id=center
    and x.resource_kind='room' and x.resource_id=(r#>>'{venue,room_id}')::uuid and x.state='active'
    and x.starts_at<(r#>>'{interval,ends_at}')::timestamptz and x.ends_at>(r#>>'{interval,starts_at}')::timestamptz)
   and not exists(select 1 from core.events v where v.org_id=org and v.center_id=center and v.id=(r->>'event_id')::uuid
    and v.venue->>'kind'='internal' and (v.venue->>'room_id')::uuid=(r#>>'{venue,room_id}')::uuid
    and v.starts_at=(r#>>'{interval,starts_at}')::timestamptz and v.ends_at=(r#>>'{interval,ends_at}')::timestamptz)
  then perform private.fail('RESOURCE_CONFLICT');end if;
  if r->>'event_id' is null then
   if r ? 'expected_version' then perform private.fail('VERSION_CONFLICT');end if;
   insert into core.events(id,org_id,center_id,name,starts_at,ends_at,timezone,venue,nominal,maximum,state,terms,terms_pending,published,attendance_state,attendance_revision)
   values(record_id,org,center,r->>'name',(r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz,r->>'timezone',r->'venue',(r#>>'{capacity,nominal}')::int,(r#>>'{capacity,maximum}')::int,'draft',r->'terms',(event_plan->>'pending')::boolean,false,'open',0);
  else
   record_id:=(r->>'event_id')::uuid;select * into e from core.events where org_id=org and center_id=center and id=record_id for update;
   if not found then perform private.fail('NOT_FOUND');end if;
   if e.version<>(r->>'expected_version')::bigint or not r ? 'expected_version' then perform private.fail('VERSION_CONFLICT');end if;
   if e.state not in ('draft','published') or e.attendance_state<>'open' then perform private.fail('INVALID_STATE_TRANSITION');end if;
   update core.events set name=r->>'name',starts_at=(r#>>'{interval,starts_at}')::timestamptz,ends_at=(r#>>'{interval,ends_at}')::timestamptz,timezone=r->>'timezone',venue=r->'venue',nominal=(r#>>'{capacity,nominal}')::int,maximum=(r#>>'{capacity,maximum}')::int,terms=r->'terms',terms_pending=(event_plan->>'pending')::boolean,version=version+1 where id=record_id returning version into version_n;
   delete from core.event_disciplines where org_id=org and event_id=record_id;
   delete from core.resource_bookings where org_id=org and event_id=record_id;
   delete from core.event_assignments where org_id=org and event_id=record_id;
  end if;
  if (select count(*) from core.event_registrations where org_id=org and event_id=record_id and state='active')>(r#>>'{capacity,nominal}')::int then perform private.fail('CAPACITY_FULL');end if;
  for entry in select * from jsonb_array_elements(r->'discipline_ids') loop
   insert into core.event_disciplines(id,org_id,center_id,event_id,discipline_id) values(private.new_id(p_ids,idx),org,center,record_id,(entry#>>'{}')::uuid);idx:=idx+1;
  end loop;
  for entry in select * from jsonb_array_elements(event_plan->'duties') loop
   if not exists(select 1 from core.people where org_id=org and id=(entry->>'person_id')::uuid) then perform private.fail('NOT_FOUND');end if;
   if entry->>'duty'='assistant' and exists(select 1 from core.event_registrations where org_id=org and event_id=record_id and person_id=(entry->>'person_id')::uuid and state='active') then perform private.fail('ASSISTANT_PARTICIPANT_CONFLICT');end if;
   if exists(select 1 from core.resource_bookings where org_id=org and resource_kind='person' and resource_id=(entry->>'person_id')::uuid and state='active' and tstzrange(starts_at,ends_at,'[)') && tstzrange((r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz,'[)')) then perform private.fail('RESOURCE_CONFLICT');end if;
   insert into core.event_assignments(id,org_id,center_id,event_id,person_id,duty,fee_minor,currency) values(private.new_id(p_ids,idx),org,center,record_id,(entry->>'person_id')::uuid,entry->>'duty',(entry->>'fee_minor')::bigint,entry->>'currency');
   insert into core.resource_bookings(id,org_id,center_id,event_id,resource_kind,resource_id,starts_at,ends_at,state) values(private.new_id(p_ids,idx+1),org,center,record_id,'person',(entry->>'person_id')::uuid,(r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz,'active');idx:=idx+2;
  end loop;
  -- Revalidate every existing allocation after the proposed atomic edit; never silently cancel it.
  for row_record in select a.*,er.person_id from core.entitlement_allocations a join core.event_registrations er on er.org_id=a.org_id and er.id=a.event_registration_id where er.org_id=org and er.event_id=record_id and er.state='active' and a.state='reserved' order by a.sale_id,a.id loop
   select * into sale from core.sales where org_id=org and id=row_record.sale_id;
   perform 1 from core.entitlement_accounts where org_id=org and sale_id=sale.id for update;
   if not private.event_package_scope_matches(org,record_id,sale.product_version_id) then perform private.fail('CLASS_ACCESS_DENIED');end if;
   if sale.state<>'active' or (r#>>'{interval,starts_at}')::timestamptz<sale.valid_from or (sale.valid_until is not null and (r#>>'{interval,starts_at}')::timestamptz>=sale.valid_until) then perform private.fail('ENTITLEMENT_UNAVAILABLE');end if;
   perform private.ensure_quota(org,sale.id,(r#>>'{interval,starts_at}')::timestamptz,private.new_id(p_ids,idx));idx:=idx+1;
  end loop;
  if r#>>'{venue,kind}'='internal' then
   if exists(select 1 from core.resource_bookings where org_id=org and resource_kind='room' and resource_id=(r#>>'{venue,room_id}')::uuid and state='active' and tstzrange(starts_at,ends_at,'[)') && tstzrange((r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz,'[)')) then perform private.fail('RESOURCE_CONFLICT');end if;
   insert into core.resource_bookings(id,org_id,center_id,event_id,resource_kind,resource_id,starts_at,ends_at,state) values(private.new_id(p_ids,idx),org,center,record_id,'room',(r#>>'{venue,room_id}')::uuid,(r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz,'active');
  end if;subject:='events';
 when 'event_publish_v1' then
  select * into e from core.events where org_id=org and center_id=center and id=(r->>'event_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if e.state not in ('draft','published') then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if e.terms_pending or not exists(select 1 from core.event_assignments where org_id=org and event_id=e.id and duty in ('instructor','assistant')) then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  record_id:=e.id;update core.events set state='published',published=(r->>'published')::bool,version=version+1 where id=record_id returning version into version_n;subject:='events';
 when 'event_get_v1' then
  select * into e from core.events where org_id=org and id=(r->>'event_id')::uuid and center_id=center;
  if not found then perform private.fail('NOT_FOUND');end if;
  if not org_reader and not cm and not private.event_assignee(org,person,e.id) and not private.staff_event_readable(org,person,e.center_id,e.state) and not e.published and not exists(select 1 from core.event_registrations where org_id=org and event_id=e.id and person_id=person) then perform private.fail('NOT_FOUND');end if;
  perform private.assert_center(org,e.center_id);
  out:=private.event_projection(org,e.id,person,cm,org_reader);
  out:=out||jsonb_build_object('shared_participants',private.event_shared_participants(org,e.id,person));
  if cm then out:=out||jsonb_build_object('assignment_terms',coalesce((select jsonb_agg(jsonb_build_object('person_id',person_id,'duty',duty,'fee_minor',fee_minor::text,'currency',currency)) from core.event_assignments where org_id=org and event_id=e.id),'[]'::jsonb));end if;
 when 'event_list_v1' then
  if r#>>'{page,sort}' is not null and r#>>'{page,sort}'<>'starts_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
  scope_hash:=encode(extensions.digest((r-'request_id'-'page')::text,'sha256'),'hex');entry:=null;
  if r#>>'{page,cursor}' is not null then
   begin entry:=convert_from(decode(r#>>'{page,cursor}','hex'),'UTF8')::jsonb;
   exception when others then perform private.fail('VALIDATION_FAILED');end;
   if entry->>'scope' is distinct from scope_hash then perform private.fail('VALIDATION_FAILED');end if;
  end if;
  limit_n:=coalesce((r#>>'{page,limit}')::int,50);
  select coalesce(jsonb_agg(private.event_view(org,x.id) order by x.starts_at,x.id),'[]'::jsonb) into out from
   (select e.id,e.starts_at from core.events e where e.org_id=org and (center is null or e.center_id=center)
    and private.center_accessible(org,e.center_id)
    and e.starts_at<(r#>>'{interval,ends_at}')::timestamptz and e.ends_at>(r#>>'{interval,starts_at}')::timestamptz
    and (org_reader or private.is_manager(org,person,e.center_id) or private.staff_event_readable(org,person,e.center_id,e.state) or e.published or exists(select 1 from core.event_registrations where org_id=org and event_id=e.id and person_id=person))
    and (r->>'discipline_id' is null or exists(select 1 from core.event_disciplines where org_id=org and event_id=e.id and discipline_id=(r->>'discipline_id')::uuid))
    and (entry is null or (e.starts_at,e.id)>((entry->>'at')::timestamptz,(entry->>'id')::uuid))
    order by e.starts_at,e.id limit limit_n+1) x;
  token:=null;
  if jsonb_array_length(out)>limit_n then
   out:=out-(jsonb_array_length(out)-1);entry:=out->(jsonb_array_length(out)-1);
   token:=encode(convert_to(jsonb_build_object('scope',scope_hash,'at',entry#>>'{interval,starts_at}','id',entry->>'id')::text,'UTF8'),'hex');
  end if;
  out:=jsonb_build_object('items',out,'next_cursor',token);
 when 'event_payment_prepare_v1' then
  if exists(select 1 from core.events where org_id=org and center_id=center and id=(r->>'event_id')::uuid and terms->>'package_usage'='eligibility_only' and (terms->>'fee_minor')::bigint=0) then perform private.fail('VALIDATION_FAILED');end if;
  select * into e from core.events where org_id=org and center_id=center and id=(r->>'event_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  target:=(r->>'person_id')::uuid;
  if e.state<>'published' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if not (e.terms->>'full_payment_required')::bool or (e.terms->>'fee_minor')::bigint<=0 then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if not exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and kind='student' and state='active') then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
  if exists(select 1 from core.event_assignments where org_id=org and event_id=e.id and person_id=target and duty='assistant') then perform private.fail('ASSISTANT_PARTICIPANT_CONFLICT');end if;
  if exists(select 1 from core.event_registrations where org_id=org and event_id=e.id and person_id=target and state='active') then perform private.fail('RESERVATION_EXISTS');end if;
  select * into prep from core.event_payment_preparations where org_id=org and event_id=e.id and person_id=target and state='prepared' for update;
  if found then
   record_id:=prep.id;
  else
   insert into core.debts(id,org_id,center_id,person_id,amount_minor,currency,due_at,state)
   values(private.new_id(p_ids,idx),org,center,target,(e.terms->>'fee_minor')::bigint,e.terms->>'currency',now(),'open');
   insert into core.event_payment_preparations(id,org_id,center_id,event_id,person_id,debt_id,state,terms_snapshot,terms_hash)
   values(record_id,org,center,e.id,target,private.new_id(p_ids,idx),'prepared',e.terms,encode(extensions.digest(e.terms::text,'sha256'),'hex'));
   update core.events set version=version+1 where id=e.id;
  end if;
  out:=private.preparation_view(org,record_id);subject:='event_payment_preparations';
 when 'event_payment_get_v1' then
  if r?'selection' then
   if r?'preparation_id' or r#>>'{selection,event_id}' is null or r#>>'{selection,person_id}' is null then
    perform private.fail('VALIDATION_FAILED');
   end if;
   out:=private.event_payment_for_registration(r->'selection',org,center,person,cm);
   return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
  end if;
  if not r?'preparation_id' then perform private.fail('VALIDATION_FAILED');end if;
  select * into prep from core.event_payment_preparations where org_id=org and center_id=center and id=(r->>'preparation_id')::uuid;
  if not found then perform private.fail('NOT_FOUND');end if;
  if not cm and not private.staff_grant(org,person,center,'finance.collect') and prep.person_id<>person then perform private.fail('FORBIDDEN');end if;
  out:=private.preparation_view(org,prep.id);
 when 'debt_adjust_v1' then
  select * into debt from core.debts where org_id=org and center_id=center and id=(r->>'debt_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if private.event_debt_closed(org,debt.id) then perform private.fail('INVALID_STATE_TRANSITION');end if;
  amount:=(r->>'amount_minor')::bigint;
  if r->>'direction'='decrease' and amount>private.debt_net(org,debt.id) then perform private.fail('VALIDATION_FAILED');end if;
  insert into core.debt_adjustments(id,org_id,center_id,debt_id,amount_minor,direction,reason,operation_id)
  values(record_id,org,center,debt.id,amount,r->>'direction',r->>'reason',operation_id);
  perform private.claim_debt_overpayment(org,debt.id,operation_id,p_ids,idx);
  update core.debts set version=version+1,state=case when private.debt_remaining(org,debt.id)=0 then 'settled' else 'open' end where id=debt.id;
  subject:='debt_adjustments';
 when 'student_credit_refund_v1','student_credit_offset_v1' then
  target:=(r->>'person_id')::uuid;amount:=(r->>'amount_minor')::bigint;
  if not exists(select 1 from core.people where org_id=org and id=target) then perform private.fail('NOT_FOUND');end if;
  perform private.lock_finance_credit(org,center,target,r->>'currency');
  if private.student_credit_available(org,center,target,r->>'currency')<amount then perform private.fail('INSUFFICIENT_STUDENT_CREDIT');end if;
  if p_operation='student_credit_offset_v1' then
   select * into debt from core.debts where org_id=org and center_id=center and private.p07_same_person(org,person_id,target) and id=(r->>'debt_id')::uuid for update;
   if not found then perform private.fail('NOT_FOUND');end if;
   if debt.currency<>r->>'currency' then perform private.fail('CURRENCY_MISMATCH');end if;
   if debt.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
   if private.debt_remaining(org,debt.id)<amount then perform private.fail('VALIDATION_FAILED');end if;
   insert into core.student_credit_movements(id,org_id,center_id,person_id,kind,amount_minor,currency,source_debt_id,operation_id)
   values(record_id,org,center,target,'offset_subtract',amount,r->>'currency',debt.id,operation_id);
   insert into core.debt_allocations(id,org_id,center_id,debt_id,credit_movement_id,amount_minor)
   values(private.new_id(p_ids,idx),org,center,debt.id,record_id,amount);
   update core.debts set version=version+1,state=case when private.debt_remaining(org,debt.id)=0 then 'settled' else 'open' end where id=debt.id;
  else
   if (r->>'occurred_at')::timestamptz>clock_timestamp()+interval '5 minutes' then perform private.fail('VALIDATION_FAILED');end if;
   insert into core.cash_movements(id,org_id,center_id,person_id,kind,amount_minor,currency,occurred_at,reason,operation_id)
   values(record_id,org,center,target,'refund',amount,r->>'currency',(r->>'occurred_at')::timestamptz,r->>'reason',operation_id);
   insert into core.student_credit_movements(id,org_id,center_id,person_id,kind,amount_minor,currency,source_cash_id,operation_id)
   values(private.new_id(p_ids,idx),org,center,target,'refund_subtract',amount,r->>'currency',record_id,operation_id);
  end if;
  subject:=case when p_operation='student_credit_refund_v1' then 'cash_movements' else 'student_credit_movements' end;
 when 'event_registration_preview_v1' then
  select * into e from core.events where org_id=org and center_id=center and id=(r->>'event_id')::uuid;
  if not found then perform private.fail('NOT_FOUND');end if;
  -- Recheck resources on new reservations; old reservations are never auto-cancelled.
  for entry in select jsonb_build_object('kind',b.resource_kind,'id',b.resource_id) from core.resource_bookings b where b.org_id=org and b.session_id=ses.id and b.state='active'
   union select jsonb_build_object('kind','person','id',a.person_id) from core.session_assignments a where a.org_id=org and a.session_id=ses.id and a.state='active' loop
   perform private.assert_availability(org,center,entry->>'kind',(entry->>'id')::uuid,ses.starts_at,ses.ends_at);
  end loop;
  target:=(r->>'person_id')::uuid;
  if r->>'mode'='flexible' then
   select p.value into terms from private.policy_at(org,center,'reservation_window',clock_timestamp()) p;
   if terms is null or terms->>'kind'<>'window' then perform private.fail('POLICY_NOT_CONFIGURED');end if;
   -- No manager-exception request/reason exists on reservation_create; it never silently bypasses the window.
   if clock_timestamp()<ses.starts_at-make_interval(mins=>(terms->>'opens_minutes_before')::int)
    or clock_timestamp()>=ses.starts_at-make_interval(mins=>(terms->>'closes_minutes_before')::int) then perform private.fail('FORBIDDEN');end if;
  end if;
  if not cm and not private.staff_grant(org,person,center,'reservation.write') and not private.p07_same_person(org,target,person) then perform private.fail('FORBIDDEN');end if;
  if r->>'preparation_id' is not null and r->>'sale_id' is not null then perform private.fail('VALIDATION_FAILED');end if;
  scope_hash:=encode(extensions.digest(r::text,'sha256'),'hex');token:=p_aux->>'token';
  dependencies:=jsonb_build_object('versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','events','id',e.id),'version',e.version)),'policy_hashes','[]'::jsonb,'permission_hash',actor.id::text);
  if r->>'sale_id' is not null then
   select * into row_record from core.entitlement_accounts where org_id=org and person_id=target and sale_id=(r->>'sale_id')::uuid;
   if found then dependencies:=jsonb_set(dependencies,'{versions}',(dependencies->'versions')||jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','entitlement_accounts','id',row_record.id),'version',row_record.version)));end if;
  end if;
  if r->>'preparation_id' is not null then dependencies:=jsonb_set(dependencies,'{policy_hashes}',jsonb_build_array(private.event_financial_fingerprint(org,e.id)));end if;
  out:=jsonb_build_object('id',record_id,'token',token,'scope_hash',scope_hash,'dependencies',dependencies,'effects','[]'::jsonb,'blockers','[]'::jsonb,'expires_at',now()+interval '15 minutes');
  state_name:=private.event_eligibility(org,e.id,target,(r->>'sale_id')::uuid);
  if state_name is null and r->>'sale_id' is null then state_name:=private.preparation_eligibility(org,e.id,target,(r->>'preparation_id')::uuid);end if;
  if state_name is not null then out:=jsonb_set(out,'{blockers}',jsonb_build_array(jsonb_build_object('code',state_name,'retryable',false,'trace_id',trace)));end if;
  insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state) values(record_id,org,actor.id,'event_register_v1',scope_hash,dependencies,jsonb_build_object('effects',out->'effects','blockers',out->'blockers'),'current');
  insert into private.preview_payloads(preview_id,payload,expires_at,token_hash) values(record_id,r,now()+interval '15 minutes',encode(extensions.digest(token,'sha256'),'hex'));
 when 'event_register_v1' then
  select * into e from core.events where org_id=org and center_id=center and id=(r->>'event_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if not cm and not e.published then perform private.fail('NOT_FOUND');end if;
  target:=(r->>'person_id')::uuid;
  if r->>'preparation_id' is not null and r->>'sale_id' is not null then perform private.fail('VALIDATION_FAILED');end if;
  if not cm and not private.staff_grant(org,person,center,'reservation.write') and not private.p07_same_person(org,target,person) then perform private.fail('FORBIDDEN');end if;
  if r->>'preparation_id' is not null then
   select * into prep from core.event_payment_preparations where org_id=org and center_id=center and event_id=e.id and person_id=target and id=(r->>'preparation_id')::uuid for update;
   if not found then perform private.fail('NOT_FOUND');end if;
  end if;
  if r ? 'preview' and r->>'preview' is not null then
   select * into preview from core.previews where org_id=org and id=(r#>>'{preview,id}')::uuid for update;
   select * into preview_data from private.preview_payloads where preview_id=preview.id;
   if preview.id is null or preview.operation<>'event_register_v1' or preview.actor_account_id<>actor.id or preview.state<>'current' or preview_data.expires_at<=now() or preview_data.token_hash<>encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex')
    or (preview.dependencies#>>'{versions,0,version}')::bigint<>e.version
    or preview_data.payload->>'person_id' is distinct from r->>'person_id' or preview_data.payload->>'event_id' is distinct from r->>'event_id'
    or preview_data.payload->>'sale_id' is distinct from r->>'sale_id' or preview_data.payload->>'preparation_id' is distinct from r->>'preparation_id'
    or exists(select 1 from jsonb_array_elements(preview.dependencies->'versions') dep where dep#>>'{entity,type}'='entitlement_accounts' and not exists(select 1 from core.entitlement_accounts a where a.org_id=org and a.id=(dep#>>'{entity,id}')::uuid and a.version=(dep->>'version')::bigint))
    or (prep.id is not null and preview.dependencies->'policy_hashes' <> jsonb_build_array(private.event_financial_fingerprint(org,e.id)))
    then perform private.fail('PREVIEW_STALE');end if;
  end if;
  state_name:=private.event_eligibility(org,e.id,target,(r->>'sale_id')::uuid);
  -- All non-capacity gates are rechecked before committing the exceptional financial outcome.
  if state_name is not null and state_name<>'CAPACITY_FULL' then perform private.fail(state_name);end if;
  if r->>'sale_id' is null then
   token:=private.preparation_eligibility(org,e.id,target,(r->>'preparation_id')::uuid);
   if token is not null then perform private.fail(token);end if;
  end if;
  if state_name='CAPACITY_FULL' and prep.id is not null then
   entry:=private.cancel_event_debt(org,prep.debt_id,operation_id,p_ids,idx,'Q-E01 capacity full');
   record_id:=prep.id;
   update core.event_payment_preparations set state='capacity_closed',version=version+1 where id=prep.id returning version into version_n;
   out:=jsonb_build_object('outcome','capacity_closed','operation_id',operation_id,'preparation_id',prep.id,'debt_id',prep.debt_id,'version',version_n,'replayed',false)
    || (entry-'debt_id');
   subject:='event_payment_preparations';
  else
   if state_name is not null then perform private.fail(state_name);end if;
   terms:=coalesce(prep.terms_snapshot,e.terms);
   amount:=case when r->>'sale_id' is null then (terms->>'fee_minor')::bigint else 0 end;
   if r->>'sale_id' is not null and terms->>'package_usage'='eligibility_only' then
    select product_version_id into selected from core.sales where org_id=org and id=(r->>'sale_id')::uuid and person_id=target;
    perform private.p05_assert_documents(org,center,target,jsonb_build_object(
     'gate','event_registration','subject',jsonb_build_object('type','events','id',e.id),'product_version_id',selected
    ));
   end if;
   if terms->>'package_usage'='eligibility_only' and (terms->>'fee_minor')::bigint>0 then
    -- A payment or the absence of a current allowed package selects the paid route.
    if r->>'sale_id' is null and (prep.id is not null or not private.event_package_eligible(org,e.id,target,terms)) then terms:=terms-'package_usage';
    else amount:=0;end if;
   end if;
   insert into core.event_registrations(id,org_id,center_id,event_id,person_id,amount_minor,currency,terms_hash,state,attendance_result,terms_snapshot,package_sale_id)
   values(record_id,org,center,e.id,target,amount,terms->>'currency',encode(extensions.digest(terms::text,'sha256'),'hex'),'active','unmarked',terms,
    coalesce((r->>'sale_id')::uuid,case when terms->>'package_usage'='eligibility_only' then (
     select case when count(*)=1 then (array_agg(candidate.sale_id))[1] end
     from (select sale_id from private.event_eligible_package_sales(org,e.id,target,terms,null) sale_id limit 2) candidate
    ) end));
   if r->>'sale_id' is not null and terms->>'package_usage' is distinct from 'eligibility_only' then
    selected:=private.reserve_right(org,target,(r->>'sale_id')::uuid,null,e.id,record_id,null,operation_id,p_ids,idx);
   elsif prep.id is not null then
    update core.debts set event_registration_id=record_id,version=version+1 where org_id=org and id=prep.debt_id;
    update core.event_payment_preparations set state='registered',registration_id=record_id,version=version+1 where id=prep.id;
   elsif amount>0 then
    insert into core.debts(id,org_id,center_id,person_id,event_registration_id,amount_minor,currency,due_at,state)
    values(private.new_id(p_ids,idx),org,center,target,record_id,amount,terms->>'currency',now(),'open');
   end if;
   subject:='event_registrations';
   out:=jsonb_build_object('outcome','registered','operation_id',operation_id,'primary_id',record_id,'version',version_n,'replayed',false,'related','[]'::jsonb);
  end if;
  if preview.id is not null then update core.previews set state='applied' where id=preview.id;end if;
  update core.events set version=version+1 where id=e.id;
 when 'event_registration_cancel_v1' then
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
 when 'event_attendance_mark_v1' then
  select * into reg from core.event_registrations where org_id=org and center_id=center and id=(r->>'registration_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  select * into e from core.events where org_id=org and id=reg.event_id;
  if e.state='cancelled' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if e.attendance_state<>'open' then perform private.fail('ATTENDANCE_CLOSED');end if;
  if reg.state<>'active' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if r->>'result'='blocked' and not cm then perform private.fail('FORBIDDEN');end if;
  perform private.event_attendance_package(org,reg.id,r->>'result',cm,r);
  record_id:=reg.id;update core.event_registrations set attendance_result=r->>'result',version=version+1 where id=record_id and version=(r->>'expected_version')::bigint returning version into version_n;
  if not found then perform private.fail('VERSION_CONFLICT');end if;
  update core.events set version=version+1 where id=reg.event_id;subject:='event_registrations';
 when 'event_attendance_close_v1' then
  select * into e from core.events where org_id=org and center_id=center and id=(r->>'event_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if e.state='cancelled' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if e.attendance_state<>'open' then perform private.fail('ATTENDANCE_CLOSED');end if;
  if r ? 'expected_version' and e.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if now()<e.starts_at then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if exists(select 1 from core.event_registrations where org_id=org and event_id=e.id and state='active' and attendance_result='unmarked') then perform private.fail('ATTENDANCE_INCOMPLETE');end if;
  for reg in select * from core.event_registrations where org_id=org and event_id=e.id and state='active' order by id for update loop
   do_consume:=private.event_consumes(org,center,reg.attendance_result,reg.terms_snapshot);
   perform private.set_right_state(org,reg.id,null,do_consume,operation_id,p_ids,idx,false);idx:=idx+3;
   update core.event_registrations set state='completed',version=version+1 where id=reg.id;
  end loop;
  record_id:=e.id;update core.events set attendance_state='closed',attendance_revision=attendance_revision+1,version=version+1 where id=record_id returning version into version_n;subject:='events';
 when 'event_attendance_correct_v1' then
  select * into reg from core.event_registrations where org_id=org and center_id=center and id=(r->>'registration_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  select * into e from core.events where org_id=org and id=reg.event_id;
  if e.state='cancelled' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if e.attendance_state<>'closed' or reg.state<>'completed' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if reg.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  perform private.event_attendance_package(org,reg.id,r->>'result',cm,r);
  do_consume:=private.event_consumes(org,center,r->>'result',reg.terms_snapshot);
  perform private.set_right_state(org,reg.id,null,do_consume,operation_id,p_ids,idx,true);
  record_id:=reg.id;update core.event_registrations set attendance_result=r->>'result',version=version+1 where id=record_id returning version into version_n;
  update core.events set attendance_revision=attendance_revision+1,version=version+1 where id=e.id;subject:='event_registrations';
 when 'event_actual_start_record_v1','event_actual_start_correct_v1' then
  select * into e from core.events where org_id=org and center_id=center and id=(r->>'event_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if e.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if e.state not in ('published','occurred','cancelled') then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if length(btrim(r->>'reason'))=0 then perform private.fail('VALIDATION_FAILED');end if;
  audit_recorded_at:=clock_timestamp();
  start_at:=(r->>'actual_started_at')::timestamptz;
  if start_at>audit_recorded_at then perform private.fail('VALIDATION_FAILED');end if;
  if p_operation='event_actual_start_record_v1' and (start_at is null or exists(select 1 from core.audit_events a where a.org_id=org and a.subject_id=e.id and a.action in ('event_actual_start_record_v1','event_actual_start_correct_v1'))) then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if p_operation='event_actual_start_correct_v1' and not exists(select 1 from core.audit_events a where a.org_id=org and a.subject_id=e.id and a.action='event_actual_start_record_v1') then perform private.fail('INVALID_STATE_TRANSITION');end if;
  audit_delta:=jsonb_build_object('changes',jsonb_build_array(jsonb_build_object('field','actual_started_at','old_value',e.actual_started_at,'new_value',start_at)));
  record_id:=e.id;update core.events set actual_started_at=start_at,version=version+1 where id=e.id returning version into version_n;subject:='events';
 when 'event_complete_v1' then
  select * into e from core.events where org_id=org and center_id=center and id=(r->>'event_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if e.state<>'published' or now()<e.starts_at then perform private.fail('INVALID_STATE_TRANSITION');end if;
  record_id:=e.id;update core.events set state='occurred',version=version+1 where id=record_id returning version into version_n;subject:='events';

 when 'event_duty_verify_v1' then
  select * into row_record from core.event_assignments where org_id=org and center_id=center and id=(r->>'assignment_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if row_record.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  select * into e from core.events where org_id=org and id=row_record.event_id;
  if e.state<>'occurred' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if row_record.verified_at is not null and row_record.performed is distinct from (r->>'performed')::bool and coalesce(r->>'reason','')='' then perform private.fail('VALIDATION_FAILED');end if;
  if row_record.performed is distinct from (r->>'performed')::bool then
   select id into linked from core.earnings where org_id=org and event_assignment_id=row_record.id order by created_at desc,id desc limit 1;
   if (r->>'performed')::bool or row_record.performed then
    insert into core.earnings(id,org_id,center_id,person_id,event_assignment_id,amount_minor,currency,basis,previous_id,operation_id,direction)
    values(private.new_id(p_ids,idx),org,center,row_record.person_id,row_record.id,row_record.fee_minor,row_record.currency,
     jsonb_build_object('source','event_fee','currency',row_record.currency,'quantity',1,'excluded_blocked',0),linked,operation_id,case when (r->>'performed')::bool then 'add' else 'subtract' end);
   end if;
  end if;
  record_id:=row_record.id;update core.event_assignments set performed=(r->>'performed')::bool,verified_at=now(),verified_by=person,version=version+1 where id=record_id returning version into version_n;subject:='event_assignments';
 when 'event_cancel_preview_v1' then
  select * into e from core.events where org_id=org and center_id=center and id=(r->>'event_id')::uuid;
  if not found then perform private.fail('NOT_FOUND');end if;
  if e.state not in ('draft','published','occurred') then perform private.fail('INVALID_STATE_TRANSITION');end if;
  scope_hash:=encode(extensions.digest(r::text,'sha256'),'hex');token:=p_aux->>'token';
  dependencies:=jsonb_build_object('versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','events','id',e.id),'version',e.version)),
  'policy_hashes',jsonb_build_array(private.event_financial_fingerprint(org,e.id)),'permission_hash',actor.id::text);
  entry:='[]'::jsonb;
  for debt in select * from core.debts where org_id=org and id in(select private.event_debt_ids(org,e.id)) order by id loop
   entry:=entry||jsonb_build_array(
    jsonb_build_object('entity',jsonb_build_object('type','debts','id',debt.id),'action','adjust','amount_minor',private.debt_remaining(org,debt.id)::text,'currency',debt.currency,'reason','remaining_debt_removed'),
    jsonb_build_object('entity',jsonb_build_object('type','debts','id',debt.id),'action','create','amount_minor',greatest(0,private.debt_paid(org,debt.id)-private.debt_claimed(org,debt.id))::text,'currency',debt.currency,'reason','student_credit_added'));
  end loop;
  entry:=entry||coalesce((select jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','entitlement_allocations','id',a.id),'action','release','quantity',a.quantity)) from core.entitlement_allocations a join core.event_registrations er on er.org_id=a.org_id and er.id=a.event_registration_id where er.org_id=org and er.event_id=e.id and a.state='reserved'),'[]'::jsonb);
  entry:=entry||coalesce((select jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','entitlement_allocations','id',a.id),'action','reverse','quantity',a.quantity,'reason','center_cancel_full_right_return')) from core.entitlement_allocations a join core.event_registrations er on er.org_id=a.org_id and er.id=a.event_registration_id where er.org_id=org and er.event_id=e.id and a.state='consumed'),'[]'::jsonb);
  entry:=entry||coalesce((select jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','event_payment_preparations','id',p.id),'action','close')) from core.event_payment_preparations p where p.org_id=org and p.event_id=e.id and p.state='prepared'),'[]'::jsonb);
  out:=jsonb_build_object('id',record_id,'token',token,'scope_hash',scope_hash,'dependencies',dependencies,'effects',entry,'blockers','[]'::jsonb,'expires_at',now()+interval '15 minutes');
  insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state) values(record_id,org,actor.id,'event_cancel_apply_v1',scope_hash,dependencies,jsonb_build_object('effects',out->'effects','blockers',out->'blockers'),'current');
  insert into private.preview_payloads(preview_id,payload,expires_at,token_hash) values(record_id,r,now()+interval '15 minutes',encode(extensions.digest(token,'sha256'),'hex'));
 when 'event_cancel_apply_v1' then
  select * into preview from core.previews where org_id=org and id=(r#>>'{preview,id}')::uuid for update;
  select * into preview_data from private.preview_payloads where preview_id=preview.id;
  if preview.id is null or preview.operation<>'event_cancel_apply_v1' or preview.actor_account_id<>actor.id or preview.state<>'current' or preview_data.expires_at<=now() or preview_data.token_hash<>encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex') then perform private.fail('PREVIEW_STALE');end if;
  select * into e from core.events where org_id=org and center_id=center and id=(preview_data.payload->>'event_id')::uuid for update;
  if not found or e.version<>(preview.dependencies#>>'{versions,0,version}')::bigint then perform private.fail('PREVIEW_STALE');end if;
  if preview.dependencies->'policy_hashes' <> jsonb_build_array(private.event_financial_fingerprint(org,e.id)) then perform private.fail('PREVIEW_STALE');end if;
  if e.state not in ('draft','published','occurred') then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if jsonb_array_length(preview.result->'blockers')>0 then perform private.fail('PREVIEW_STALE');end if;
  for debt in select * from core.debts where org_id=org and id in(select private.event_debt_ids(org,e.id)) order by id for update loop
   perform private.cancel_event_debt(org,debt.id,operation_id,p_ids,idx,preview_data.payload->>'reason');idx:=idx+2;
  end loop;
  perform private.event_cancel_notices(org,e.id,operation_id,array(select v.person_id from core.event_registrations v where v.org_id=org and v.event_id=e.id and v.state<>'cancelled'));
  for reg in select * from core.event_registrations where org_id=org and event_id=e.id order by id for update loop
   perform private.set_right_state(org,reg.id,null,false,operation_id,p_ids,idx,true);idx:=idx+3;
   update core.event_registrations set state='cancelled',version=version+1 where id=reg.id and state<>'cancelled';
  end loop;
  update core.event_payment_preparations set state='event_cancelled',version=version+1 where org_id=org and event_id=e.id and state in ('prepared','registered');
  update core.resource_bookings set state='inactive',version=version+1 where org_id=org and event_id=e.id and state='active';
  record_id:=e.id;update core.events set state='cancelled',published=false,version=version+1 where id=record_id returning version into version_n;
  update core.previews set state='applied' where id=preview.id;subject:='events';

 when 'organization_update_v1' then
  record_id:=org;
  update core.organizations set name=r->>'name',version=version+1 where id=org and version=(r->>'expected_version')::bigint returning version into version_n;
  if not found then perform private.fail('VERSION_CONFLICT');end if;subject:='organizations';
 when 'center_update_v1' then
  if not exists(select 1 from pg_timezone_names where name=r->>'timezone') then perform private.fail('VALIDATION_FAILED');end if;
  record_id:=center;
  update core.centers set name=r->>'name',timezone=r->>'timezone',version=version+1 where org_id=org and id=center and version=(r->>'expected_version')::bigint returning version into version_n;
  if not found then perform private.fail('VERSION_CONFLICT');end if;subject:='centers';
 when 'instructor_agreement_publish_v1','instructor_agreements_list_v1','negcredit_valuation_set_v1','management_state_get_v1' then
  if p_operation='management_state_get_v1' and r->>'operation' in ('waitlist_join_v1','waitlist_leave_v1','seat_offer_accept_v1','seat_offer_reject_v1') then
   out:=private.p01_wait_page(r,org,person,center);terms:=jsonb_build_object('data',out,'subject','waitlist_entries');
  elsif p_operation='management_state_get_v1' and r->>'operation' like 'lesson_request_%' then
   out:=private.p01_requests_page(r||(r#>'{selector,key}'),org,person,center);terms:=jsonb_build_object('data',out,'subject','lesson_requests');
  elsif p_operation='management_state_get_v1' and private.is_crm_management_operation(r->>'operation') then
   terms:=private.p04_management(r,org,center,person);
  elsif p_operation='management_state_get_v1' and r->>'operation' in ('document_publication_preview_v1','document_upload_prepare_v1','document_version_publish_v1','file_upload_complete_v1','notification_mark_read_v1','notification_preferences_set_v1','segment_save_v1','automation_save_v1','document_accept_v1') then
   terms:=private.p05_management(r,org,center,person,actor.id);
  elsif p_operation='management_state_get_v1' and r->>'operation' in ('report_export_start_v1','import_upload_prepare_v1','import_preview_v1','import_apply_v1') then
   terms:=private.p06_management(r,org,center,person,actor.id);
  elsif p_operation='management_state_get_v1' and r->>'operation' in ('account_access_revoke_v1','account_link_remove_v1') then
   terms:=private.p07_revoke_management(r,org,center,person);
   if r->>'operation'='account_access_revoke_v1' and r#>'{selector,key,include_pending_team_roles}'='true'::jsonb then
    terms:=jsonb_set(terms,'{data}',private.pending_invitation_roles_page(terms->'data',org,center,person));
   end if;
  elsif p_operation='management_state_get_v1' and r->>'operation'='account_profile_update_v1' then
   terms:=private.p07_profile_management(r,actor.id);
  elsif p_operation='management_state_get_v1' and r->>'operation' in ('person_merge_preview_v1','person_merge_approve_v1') then
   terms:=private.p07_merge_management(r,org,center,person,actor.id);
  elsif p_operation='management_state_get_v1' and r->>'operation' in ('subscription_period_change_request_v1','subscription_upgrade_quote_v1','subscription_downgrade_request_v1','subscription_change_cancel_v1','subscription_renewal_set_v1','saas_grace_extend_v1') then
   terms:=private.p07_subscription_management(r,org,person,platform);
  elsif p_operation='management_state_get_v1' and r->>'operation'='availability_save_v1' then
   terms:=private.starter_availability_management(r,org,center,actor.id);
  else
   terms:=private.earnings_management(p_operation,r,org,center,actor.id,person,operation_id,p_ids);
  end if;
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';
 when 'earnings_list_v1' then
  if r->'summary_only'='true'::jsonb then
   if center is null or r#>>'{interval,starts_at}' is null or r#>>'{interval,ends_at}' is null
    or (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz
    or r#>>'{page,cursor}' is not null or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc'
   then perform private.fail('VALIDATION_FAILED');end if;
   if (r->>'person_id')::uuid is distinct from person or not private.has_role(org,person,'instructor',center) then
    perform private.fail('FORBIDDEN');
   end if;
   out:=jsonb_build_object('items','[]'::jsonb,'next_cursor',null,'as_of',statement_timestamp(),
    'period_totals',private.earnings_period_summary(org,center,person,r->'interval'));
  else
  out:=private.earnings_read(org,center,actor.id,r);
  end if;

 when 'settlement_movements_list_v1','settlement_requests_list_v1','settlement_request_get_v1',
 'settlement_request_submit_v1','settlement_request_withdraw_v1','settlement_request_decide_v1',
 'settlement_authority_get_v1','settlement_delegation_set_v1','settlement_authority_set_v1' then
  terms:=private.settlement_dispatch(p_operation,r,org,actor.id,person,operation_id,p_ids);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';audit_delta:=terms->'audit';

 when 'leads_list_v1','lead_save_v1','crm_activity_save_v1','trial_offer_create_v1','trial_registration_confirm_v1','lead_convert_v1','crm_followup_list_v1','publication_set_v1','public_application_review_v1' then
  terms:=private.p04_command(p_operation,r,org,center,person,actor.id,operation_id,p_ids);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';version_n:=coalesce((terms->>'version')::bigint,1);
  if p_operation='lead_save_v1' and r?'pipeline' then
   audit_delta:=audit_delta||jsonb_build_object('pipeline_after',(select pipeline from core.leads where org_id=org and id=record_id));
  end if;

 when 'document_publication_preview_v1','document_upload_prepare_v1','document_version_publish_v1','document_requirements_get_v1','document_accept_v1','file_upload_complete_v1' then
  terms:=private.p05_documents(p_operation,r,org,center,person,actor.id,operation_id,p_ids,coalesce(p_aux,'{}')||jsonb_build_object('catalog_session_id',p_session_id));out:=terms->'data';if out='null'::jsonb then out:=null;end if;record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';version_n:=coalesce((terms->>'version')::bigint,1);
 when 'notifications_list_v1','notification_mark_read_v1','notification_preferences_set_v1','segment_save_v1','automation_save_v1' then
  if p_operation='notification_preferences_set_v1' then
   -- Without a stored choice only the mandatory in-app messages are on.
   audit_delta:=jsonb_build_object('changes',jsonb_build_array(jsonb_build_object('field','channel','old_value',null,'new_value',r->'channel'),jsonb_build_object('field','purpose','old_value',null,'new_value',r->'purpose'),
    jsonb_build_object('field','enabled','old_value',coalesce((select p.enabled from core.notification_preferences p where p.org_id=org and p.person_id=person and p.channel=r->>'channel' and p.purpose=r->>'purpose'),r->>'channel'='in_app' and r->>'purpose'='transactional'),'new_value',r->'enabled')));
  end if;
  terms:=private.p05_notifications(p_operation,r,org,center,person,operation_id,p_ids);out:=terms->'data';if out='null'::jsonb then out:=null;end if;record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';version_n:=coalesce((terms->>'version')::bigint,1);

 when 'report_get_v1','report_file_get_v1' then
  terms:=private.p06_report(p_operation,r,org,center,person,actor.id,p_ids,p_aux);out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';
 when 'import_upload_prepare_v1','import_preview_v1','import_apply_v1','import_rows_list_v1' then
  terms:=private.p06_import(p_operation,r,org,center,person,actor.id,operation_id,p_ids,p_aux);if terms ? '_internal_retry' then return terms;end if;out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';
 when 'operation_status_get_v1','preview_get_v1','job_status_get_v1','audit_list_v1' then
  terms:=private.p06_tracking(p_operation,r,org,center,person,actor.id,p_actor_auth_id,p_session_id,p_ids);out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';

 when 'account_profile_update_v1' then
  if btrim(r->>'display_name')='' then perform private.fail('VALIDATION_FAILED');end if;
  if actor.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  terms:=jsonb_build_object('before',jsonb_build_object('display_name',private.p07_profile(actor.id))||(private.account_identity_view(actor.id)-'email'-'phone'-'email_verified_at'-'phone_verified_at'-'pending_email'-'pending_phone'),'after',jsonb_build_object('display_name',r->>'display_name','given_name',case when r?'given_name' then r->'given_name' else private.account_identity_view(actor.id)->'given_name' end,'family_name',case when r?'family_name' then r->'family_name' else private.account_identity_view(actor.id)->'family_name' end,'unverified_phone',case when r?'unverified_phone' then r->'unverified_phone' else private.account_identity_view(actor.id)->'unverified_phone' end));

  insert into private.account_identity_names(account_id,given_name,family_name,unverified_phone,gender) values(actor.id,r->>'given_name',r->>'family_name',r->>'unverified_phone',r->>'gender') on conflict(account_id) do update set
   gender=case when r?'gender' then excluded.gender else private.account_identity_names.gender end,given_name=case when r?'given_name' then excluded.given_name else private.account_identity_names.given_name end,family_name=case when r?'family_name' then excluded.family_name else private.account_identity_names.family_name end,unverified_phone=case when r?'unverified_phone' then excluded.unverified_phone else private.account_identity_names.unverified_phone end;
  insert into private.p07_profiles as p(account_id,display_name,display_name_explicit)
   values(actor.id,r->>'display_name',true) on conflict(account_id) do update set
   display_name_explicit=case when p.display_name is distinct from excluded.display_name then true else p.display_name_explicit end,
   display_name=excluded.display_name;
  if r?'photo' then perform private.settings_media_set('user:'||actor.id,r->'photo',operation_id,p_ids,p_aux);end if;
  update core.accounts set version=version+1 where id=actor.id returning version into version_n;
  insert into private.p07_account_events values(private.new_id(p_ids,11),actor.id,operation_id,clock_timestamp(),terms);
  insert into private.p07_account_inbox(id,event_id,account_id,kind) values(private.new_id(p_ids,12),private.new_id(p_ids,11),actor.id,'account_profile_updated');
  record_id:=actor.id;subject:='accounts';

 when 'person_merge_preview_v1','person_merge_approve_v1','person_merge_apply_v1' then
  terms:=private.p07_merge(p_operation,r,org,center,person,actor.id,operation_id,p_ids,p_aux);audit_delta:=terms->'audit';out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;version_n:=coalesce((terms->>'version')::bigint,1);subject:=terms->>'subject';
 when 'subscription_period_change_request_v1','subscription_upgrade_quote_v1','subscription_downgrade_request_v1','subscription_change_cancel_v1','subscription_renewal_set_v1','saas_grace_extend_v1' then terms:=private.p07_subscription_command(p_operation,r,org,actor.id,operation_id,p_ids);out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;version_n:=(terms->>'version')::bigint;subject:=terms->>'subject';

 when 'account_delete_preview_v1','organization_close_preview_v1','organization_delete_preview_v1' then
  out:=private.p07_lifecycle_preview(p_operation,r,org,actor.id,p_ids,p_aux);
 when 'account_delete_apply_v1','organization_close_apply_v1','organization_reopen_v1','organization_delete_apply_v1' then
  terms:=private.p07_lifecycle_command(p_operation,r,org,actor.id,operation_id,p_ids,p_aux);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;version_n:=(terms->>'version')::bigint;subject:=terms->>'subject';
  audit_delta:=jsonb_build_object('after',out,'physical_erasure_complete',false);
  if terms->>'reason' is not null then r:=r||jsonb_build_object('reason',terms->>'reason');end if;

 when 'account_sessions_list_v1','account_session_label_v1','account_sessions_revoke_v1','account_security_history_get_v1' then
  out:=private.account_sessions_execute(p_operation,r,actor.id,p_session_id,operation_id,p_ids,p_aux);record_id:=actor.id;subject:='accounts';
 when 'media_get_v1' then out:=private.settings_media_get(r,org,actor.id,person);
 when 'settings_template_resolve_v1' then null; -- The authorization phase resolves the actual template scope.
 when 'calendar_links_get_v1','calendar_link_create_v1','calendar_link_rotate_v1','calendar_link_revoke_v1' then
  out:=private.personal_calendar_execute(p_operation,r,actor.id,operation_id,p_ids,p_aux);record_id:=actor.id;subject:='accounts';
 when 'settings_preparation_resolve_v1' then out:=private.domain_preparation_resolve(r,org,center,person);
 when 'instructor_agreement_get_v1','instructor_agreement_accept_v1' then
  terms:=private.digital_agreement_execute(p_operation,r,org,center,person,actor.id,operation_id,p_ids,p_session_id);out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';version_n:=(terms->>'version')::bigint;
 when 'content_catalog_get_v1','content_catalog_save_v1' then
  terms:=private.content_catalog_execute(p_operation,r,p_ids);out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';version_n:=(terms->>'version')::bigint;
 when 'instructor_account_get_v1' then
  out:=private.instructor_self_account(r,org,center,person,actor.id);
 when 'notifications_read_set_v1' then
  terms:=private.notification_read_set(r,org,person,operation_id);out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;version_n:=(terms->>'version')::bigint;subject:=terms->>'subject';audit_delta:=terms->'audit';
 when 'instructor_finance_directory_get_v1' then out:=private.instructor_finance_directory(r,org,center,person,actor.id)->'data';
 when 'import_directory_get_v1' then out:=private.import_directory(r,org,center,person,actor.id);
 when 'tracking_directory_get_v1' then out:=private.tracking_directory(r,org,center,person,actor.id,p_actor_auth_id,p_session_id,p_ids);
 when 'document_directory_get_v1' then out:=private.document_management_directory(r,org,center,person,actor.id);

 when 'studio_setup_list_v1' then out:=private.studio_setup_list(r,actor.id,platform);
 when 'studio_setup_open_v1' then perform private.studio_setup_open(r,actor.id,record_id);subject:='accounts';

 when 'attendance_correction_request_v1' then
  record_id:=coalesce((r->>'correction_request_id')::uuid,record_id);
  version_n:=private.attendance_request_write(r,org,center,person,actor.id,record_id);
  out:=jsonb_build_object('operation_id',operation_id,'primary_id',record_id,'version',version_n,'replayed',false,'related','[]'::jsonb);
  record_id:=(r->>'session_id')::uuid;subject:='sessions';

 when 'platform_directory_get_v1' then
  return jsonb_build_object('ok',true,'data',private.platform_directory(r,actor.id),'trace_id',trace);

 when 'organization_billing_tax_get_v1' then out:=private.organization_billing_tax_get(org);
 when 'organization_billing_tax_set_v1' then
  record_id:=org;subject:='organizations';version_n:=private.organization_billing_tax_set(org,r);

 when 'platform_organization_suspension_set_v1' then
  if length(btrim(r->>'reason')) not between 1 and 1000 then perform private.fail('VALIDATION_FAILED');end if;
  update core.organizations set platform_suspended=(r->>'suspended')::boolean,version=version+1
   where id=org and version=(r->>'expected_version')::bigint and platform_suspended is distinct from (r->>'suspended')::boolean
   returning version into version_n;
  if not found then
   if exists(select 1 from core.organizations where id=org and version=(r->>'expected_version')::bigint)
   then perform private.fail('INVALID_STATE_TRANSITION');end if;
   perform private.fail('VERSION_CONFLICT');
  end if;
  record_id:=org;subject:='organizations';
  audit_delta:=jsonb_build_object('platform_suspended',(r->>'suspended')::boolean);

 when 'organization_export_start_v1' then
  out:=private.work_export_start('organization_data',r,org,center,person,actor.id,record_id)->'data';subject:='report_jobs';audit_before:=null;
 when 'audit_center_export_v1' then
  out:=private.work_export_start('audit_log',r,org,center,person,actor.id,record_id)->'data';
  audit_delta:=jsonb_build_object('job_id',record_id,'facts',jsonb_build_object('changes',
   private.audit_state_diff(null,jsonb_build_object('period_starts_at',r#>'{interval,starts_at}','period_ends_at',r#>'{interval,ends_at}'))));
  audit_before:=null;record_id:=center;subject:='centers';

 when 'platform_invoice_upload_prepare_v1' then
  if (r->>'issued_on')::date>(clock_timestamp() at time zone 'Europe/Istanbul')::date then perform private.fail('VALIDATION_FAILED');end if;
  if exists(select 1 from private.platform_invoices where org_id=org and invoice_number=btrim(r->>'invoice_number') and published_at is not null)
  then perform private.fail('VERSION_CONFLICT');end if;
  insert into private.platform_invoices(id,org_id,invoice_number,issued_on,mime,bytes,checksum)
   values(record_id,org,btrim(r->>'invoice_number'),(r->>'issued_on')::date,r->>'mime',(r->>'bytes')::int,r->>'checksum');
  out:=jsonb_build_object('invoice_id',record_id,'upload_url',org||'/'||record_id);
  audit_delta:=jsonb_build_object('invoice_id',record_id);
  record_id:=org;subject:='organizations';
 when 'platform_invoice_publish_v1' then
  out:=private.platform_invoice_publish(org,(r->>'invoice_id')::uuid,p_aux);
  audit_delta:=jsonb_build_object('invoice_id',r->>'invoice_id');
  record_id:=org;subject:='organizations';
 when 'organization_invoices_list_v1' then
  return jsonb_build_object('ok',true,'data',private.platform_invoices_page(r,org,actor.id),'trace_id',trace);
 when 'organization_invoice_file_get_v1' then
  if p_aux->>'phase'='invoice_download' then
   return jsonb_build_object('_internal_invoice',private.platform_invoice_storage(org,(r->>'invoice_id')::uuid,true));
  end if;
  out:=private.platform_invoice_view((select x from private.platform_invoices x
   where x.org_id=org and x.id=(r->>'invoice_id')::uuid and x.published_at is not null));
  if out->>'id' is null then perform private.fail('NOT_FOUND');end if;

 when 'notification_dispatch_retry_v1' then
  terms:=private.notification_dispatch_retry(r,org,center,operation_id);out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';audit_delta:=terms->'audit';audit_before:=null;
 when 'platform_plan_sale_set_v1' then out:=private.platform_plan_sale_change(r,actor.id,operation_id,p_ids);
 when 'platform_operator_access_set_v1' then out:=private.platform_operator_change(r,actor.id,operation_id,p_ids);
 when 'instructor_offers_list_v1' then out:=private.instructor_offer_page(org,center,person,actor.id,r);
 when 'instructor_offer_send_v1' then
  perform private.send_instructor_offer(org,center,(r->>'person_id')::uuid,r->'sessions',r->'terms',
   (r->>'agreement_id')::uuid,(r->>'replaces_person_id')::uuid,record_id);
  subject:='sessions';audit_delta:=jsonb_build_object('offer_id',record_id,'sessions',r->'sessions');
 when 'instructor_offer_decide_v1' then
  perform private.decide_instructor_offer(org,center,person,actor.id,r);
  record_id:=(r->>'offer_id')::uuid;version_n:=2;subject:='sessions';
  audit_delta:=jsonb_build_object('offer_id',record_id,'decision',r->'decision');
 -- DOMAIN_CASES
 
 
 
 else perform private.fail('NOT_FOUND');
 end case;

 if p_operation in('attendance_close_v1','attendance_correct_apply_v1') then
  perform private.settlement_sync(org,coalesce((r->>'session_id')::uuid,(select (x.payload#>>'{request,session_id}')::uuid from private.preview_payloads x where x.preview_id=(r#>>'{preview,id}')::uuid)),null,operation_id,p_ids);

 end if;
 if out ? 'items' and not (p_operation='management_state_get_v1' and r->>'operation'='availability_save_v1') and p_operation not in ('disciplines_list_v1','settings_history_get_v1','account_sessions_list_v1','account_security_history_get_v1') and not (p_operation='reservation_list_v1' and r ? 'time_filter') then out:=out||jsonb_build_object('as_of',now());end if;
 if p_operation='account_get_v1' then out:=out||jsonb_build_object('photo',private.settings_media_asset('user:'||actor.id));
 elsif p_operation='organization_get_v1' then out:=out||jsonb_build_object('logo',private.settings_media_asset('organization:'||org));
 elsif p_operation='centers_list_v1' then
  out:=jsonb_set(out,'{items}',coalesce((select jsonb_agg(x||jsonb_build_object('organization_logo',private.settings_media_asset('organization:'||org)) order by n) from jsonb_array_elements(out->'items') with ordinality t(x,n)),'[]'::jsonb));
 end if;
 if p_operation='organizations_list_v1' then
  out:=jsonb_set(out,'{items}',coalesce((select jsonb_agg(x||jsonb_build_object('self_context',private.account_self_context((x->>'id')::uuid,actor.id)) order by n)
   from jsonb_array_elements(out->'items') with ordinality e(x,n)),'[]'::jsonb));
 end if;
 if p_operation='organizations_list_v1' and r->'include_self_center_permissions'='true'::jsonb then
  out:=jsonb_set(out,'{items}',coalesce((
   select jsonb_agg(x||jsonb_build_object('self_center_permissions',
    private.account_self_center_permissions((x->>'id')::uuid,x->'self_context',x->>'access_mode')) order by n)
   from jsonb_array_elements(out->'items') with ordinality e(x,n)
  ),'[]'::jsonb));
 end if;
 if p_operation='organizations_list_v1' and r->'include_self_management_scope'='true'::jsonb then
  out:=jsonb_set(out,'{items}',coalesce((
   select jsonb_agg(x||jsonb_build_object('self_management_scope',
    private.account_self_management_scope((x->>'id')::uuid,x->'self_context',x->>'access_mode')) order by n)
   from jsonb_array_elements(out->'items') with ordinality e(x,n)
  ),'[]'::jsonb));
 end if;
 if p_operation='organization_get_v1' then out:=out||jsonb_build_object('regional_defaults',private.organization_regional_defaults(org));
 elsif p_operation='organizations_list_v1' then
  out:=jsonb_set(out,'{items}',coalesce((select jsonb_agg(x||jsonb_build_object('regional_defaults',private.organization_regional_defaults((x->>'id')::uuid)) order by n) from jsonb_array_elements(out->'items') with ordinality e(x,n)),'[]'::jsonb));
 end if;
 if p_operation='organization_get_v1' then out:=out||jsonb_build_object('brand_colors',private.organization_brand_colors(org));
 elsif p_operation='organizations_list_v1' then
  out:=jsonb_set(out,'{items}',coalesce((select jsonb_agg(x||jsonb_build_object('brand_colors',private.organization_brand_colors((x->>'id')::uuid)) order by n)
   from jsonb_array_elements(out->'items') with ordinality e(x,n)),'[]'::jsonb));
 end if;
 if p_operation='event_get_v1' and coalesce((r->>'include_payment_summary')::bool,false) then
  select coalesce(jsonb_agg(x||jsonb_build_object('payment_summary',private.event_registration_payment(org,center,person,(out->>'id')::uuid,(x->>'id')::uuid)) order by n),'[]')
   into terms from jsonb_array_elements(out->'registrations') with ordinality t(x,n);
  out:=jsonb_set(out,'{registrations}',terms);
 end if;
 if p_operation='attendance_get_v1' and r->'include_correction_requests'='true'::jsonb then
  out:=out||private.attendance_request_read(org,(r->>'session_id')::uuid,person,actor.id);
 end if;
 if p_operation='account_get_v1' and r->'include_platform_scope'='true'::jsonb then
  out:=out||jsonb_build_object('platform_scope',jsonb_build_object(
   'organizations',platform,'organization_create',platform,'organization_suspend',platform,'owner_manage',platform,'payment_verify',platform,'grace_extend',platform,'operator_manage',platform));
 end if;
 if p_operation in ('reservation_list_v1','crm_followup_list_v1')
  and r->'include_person_display_names'='true'::jsonb then
  out:=jsonb_set(out,'{items}',private.page_person_names(out->'items',org,(r->>'center_id')::uuid,person,
   p_operation='crm_followup_list_v1'));
 elsif p_operation='event_get_v1' and r->'include_management_labels'='true'::jsonb then
  out:=private.event_management_labels(out,org,center,person);
 end if;
 if p_operation='session_get_v1' and (r->'include_title'='true'::jsonb or r->'include_person_display_names'='true'::jsonb) then
  out:=out||coalesce((select
   case when r->'include_title'='true'::jsonb then jsonb_build_object('title',coalesce(c.name,d.name)) else '{}'::jsonb end
   ||case when r->'include_person_display_names'='true'::jsonb then jsonb_build_object('person_labels',coalesce((
    select jsonb_agg(jsonb_build_object('person_id',readable.id,'name',readable.name) order by readable.id)
    from (
     select ids.id,private.directory_person_name(org,s.center_id,person,ids.id) name
     from (
      select (item->>'person_id')::uuid id from jsonb_array_elements(out->'assignments') item where item->>'duty'='instructor'
      union select person where private.session_assignee(org,person,s.id)
     ) ids
    ) readable where readable.name is not null
   ),'[]'::jsonb)) else '{}'::jsonb end
   from core.sessions s join core.disciplines d on d.org_id=s.org_id and d.id=s.discipline_id
   left join core.classes c on c.org_id=s.org_id and c.center_id=s.center_id and c.id=s.class_id
   where s.org_id=org and s.id=(out->>'id')::uuid and s.version=(out->>'version')::bigint),'{}'::jsonb);
 elsif p_operation='attendance_get_v1' and r->'include_person_display_names'='true'::jsonb then
  out:=jsonb_set(out,'{entries}',private.page_person_names(out->'entries',org,center,person,false));
 end if;
 if out is null then out:=jsonb_build_object('operation_id',operation_id,'primary_id',record_id,'version',version_n,'replayed',false,'related','[]'::jsonb);end if;
 out:=jsonb_build_object('ok',true,'data',out,'trace_id',trace);

 if p_operation='file_upload_complete_v1' and p_aux->>'phase'='storage_context' then
  select * into row_record from core.files where org_id=org and id=(r->>'file_id')::uuid;
  return jsonb_build_object('_internal_storage',jsonb_build_object('object_key',row_record.object_key,'bytes',row_record.size_bytes,'mime',row_record.mime,'checksum',row_record.checksum,'state',row_record.state,'purpose',row_record.purpose));
 end if;
 if mutable then
  if p_operation='organization_create_v1' then update core.operation_receipts set org_id=org where id=operation_id;end if;
  if p_operation='organization_create_v1' and r?'studio_setup_id' then
   update private.studio_setup_requests set organization_id=org where id=(r->>'studio_setup_id')::uuid;
  end if;
  if org is not null then
   if p_operation<>'import_preview_v1' then    insert into core.audit_events(id,org_id,actor_account_id,actor_person_id,action,subject_table,subject_id,reason,operation_id,diff,created_at)
    values(private.new_id(p_ids,4),org,actor.id,person,p_operation,subject,case when p_operation like 'settlement_%' then org else record_id end,case when p_operation='person_merge_apply_v1' then terms->>'audit_reason' else private.audit_command_reason(org,r) end,operation_id,private.audit_with_facts(audit_delta,private.audit_facts(p_operation,org,center,audit_before,subject,record_id,audit_delta)),coalesce(audit_recorded_at,now()));end if;
   if p_operation not in ('notification_mark_read_v1','notifications_read_set_v1','notification_preferences_set_v1','import_preview_v1','notification_dispatch_retry_v1') then   insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload)
    values(private.new_id(p_ids,5),org,coalesce(case when p_operation='settlement_request_decide_v1' then (terms->>'notify_person')::uuid end,person,(select owner_person_id from core.organizations where id=org)),p_operation,case when p_operation like 'settlement_%' then org else record_id end,jsonb_build_object('template_key',p_operation,'subject',jsonb_build_object('type',subject,'id',case when p_operation like 'settlement_%' then org else record_id end))||
 case when p_operation like 'settlement_%' then jsonb_build_object('reason',r->'reason','decision',r->'decision','settlement_request_id',terms#>'{audit,settlement_request_id}','step_authority',terms#>'{audit,step_authority}') else '{}'::jsonb end);
   insert into core.outbox_jobs(id,org_id,notification_id,kind,dedupe_key,state,attempts,next_attempt_at)
    values(private.new_id(p_ids,6),org,private.new_id(p_ids,5),'in_app',operation_id::text,'pending',0,now());end if;
  end if;
  update core.operation_receipts set state='succeeded',result=out,business_reference=record_id where id=operation_id;
 end if;
 perform private.p06_capture(p_operation,r,org,actor.id,operation_id,subject,out->'data');
 set constraints all immediate;
 set constraints all deferred;
 return out;
exception when others then
 if SQLSTATE='54000' and SQLERRM='UUID_BANK_EXHAUSTED' then return jsonb_build_object('_internal_retry','uuid_bank_exhausted');end if;
 state_name:=SQLERRM;
 if SQLSTATE in ('40001','40P01','55P03') then state_name:='TEMPORARY_FAILURE';
 elsif SQLSTATE<>'P0001' then state_name:='INTEGRITY_VIOLATION';end if;
 if state_name='PLAN_LIMIT_REACHED' and (limit_authorized or person=owner
  or (cm and perm_code in ('center.manage','schedule.manage','person.manage','person.activate',
   'product.manage','entitlement.correct','sale.write','finance.collect','finance.refund',
   'event.manage','event.close','attendance.correct','attendance.block'))) then
  get stacked diagnostics limit_detail=PG_EXCEPTION_DETAIL;
  rejected_limit:=private.plan_limit_rejection(limit_detail,false);
  -- Only subscription readers see organization totals. Scoped CSV and freeze
  -- decisions may publish the values already authorized by those commands.
  if rejected_limit is not null and (person=owner
   or (limit_authorized and rejected_limit->>'key' in ('max_export_bytes','freeze_days'))) then
   rejected_limit:=private.plan_limit_rejection(limit_detail,true);
  end if;
 end if;
 if p_aux->>'phase' is distinct from 'p06_authorize_original' then
  perform private.audit_attempt_record(p_operation,r,org,center,actor.id,person,p_session_id,state_name,trace);
 end if;
 if p_operation='import_preview_v1' and p_aux->>'import_failure' in ('file_unreadable','file_format','row_limit','mapping_mismatch','storage_unavailable') then
  update private.audit_attempts set failure_reason=p_aux->>'import_failure' where id=trace;
 end if;
 return jsonb_build_object('ok',false,'error',jsonb_build_object('code',state_name,
  'retryable',state_name in ('TEMPORARY_FAILURE','OPERATION_IN_PROGRESS'),'trace_id',trace)
  ||case when rejected_limit is not null then jsonb_build_object('plan_limit',rejected_limit) else '{}'::jsonb end);
end$function$;
