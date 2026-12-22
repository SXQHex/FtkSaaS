-- XREQ-098 first slice: the operations list and the audit list cover the whole
-- center for its managers and the organization's readers. Both lists decide a
-- row with the same subject scope and name its actor and subject the same way.
begin;

-- Every published write and preview is listed here. 'shown' rows belong to the
-- center's or the organization's record; 'hidden' ones are personal settings,
-- deliveries and platform administration. A contract test refuses an operation
-- that is missing, so a new one cannot reach the lists unnamed.
create function private.audit_operation_visibility(op text) returns text
language sql immutable security invoker set search_path='' as $$
 select case
  when op in ('account_profile_update_v1','account_session_label_v1','account_session_location_record_v1','account_sessions_revoke_v1','account_signup_check_v1',
   'calendar_link_create_v1','calendar_link_rotate_v1','calendar_link_revoke_v1','notification_mark_read_v1','notifications_read_set_v1','notification_preferences_set_v1',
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
   'organization_billing_tax_set_v1','organization_close_apply_v1','organization_create_v1','organization_delete_apply_v1','organization_reopen_v1','organization_update_v1',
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

-- Some records name a container instead of the thing that changed.
create function private.audit_named_subject(p_action text,p_table text,p_id uuid,p_diff jsonb) returns table(subject_table text,subject_id uuid)
language sql immutable security invoker set search_path='' as $$
 select case when k.id is null then p_table else k.t end,coalesce(k.id,p_id) from (select
  case when p_table='product_drafts' then 'products' when p_action like 'settlement\_request\_%' then 'settlement_requests' when p_action like 'instructor\_offer\_%' then 'instructor_offers' end t,
  case when p_table='product_drafts' then p_diff->>'product_id' when p_action like 'settlement\_request\_%' then p_diff->>'settlement_request_id'
   when p_action like 'instructor\_offer\_%' then p_diff->>'offer_id' end::uuid id) k
$$;

-- Where a subject stands for one center.
--  relation  center: the center's own record; shared: an organization record that
--            this center works under; organization: only for organization readers;
--            missing: the row no longer exists; null: another center's record.
--  gate      what a staff reader needs besides report.read; import.execute covers
--            uploaded import files and their jobs; 'manager' keeps the
--            row for managers and organization readers.
create function private.audit_subject_scope(p_org uuid,p_center uuid,p_table text,p_id uuid) returns table(relation text,gate text)
language plpgsql stable security invoker set search_path='' as $$
declare c uuid;n int;shared boolean:=false;pid uuid;
begin
 gate:=case when p_table in ('import_jobs','import_rows') then 'import.execute'
  when p_table in ('event_payment_preparations','sales','debts','debt_adjustments','cash_movements','student_credit_movements','earnings','instructor_payments','instructor_agreements') then 'finance.read'
  when p_table in ('organizations','account_links','invitations','permission_overrides','settlement_requests','instructor_offers','negative_limit_overrides','merge_approvals','report_jobs','automations','segments','content_templates') then 'manager' end;
 case
 when p_table='centers' then select x.id into c from core.centers x where x.org_id=p_org and x.id=p_id;
 when p_table in ('rooms','sessions','reservations','attendance_entries','attendance_closures','sales','debts','debt_adjustments','cash_movements','student_credit_movements','earnings','leads','crm_activities',
  'import_jobs','import_rows','products','product_versions','classes','class_assignments','program_versions','events','event_registrations','event_assignments','event_payment_preparations','lesson_requests',
  'center_relationships','center_disciplines','person_disciplines','negative_limit_overrides','permission_overrides','instructor_agreements','instructor_payments','availability_rules','availability_exceptions',
  'waitlist_entries','seat_offers','trial_offers','publications','public_applications','merge_approvals','session_assignments') then
  execute format('select x.center_id from core.%I x where x.org_id=$1 and x.id=$2',p_table) into c using p_org,p_id;
  get diagnostics n=row_count;if n>0 and c is null then return query select 'organization'::text,'manager'::text;return;end if;
 when p_table='files' then select x.center_id,case when x.purpose='import' then 'import.execute' end into c,gate from core.files x where x.org_id=p_org and x.id=p_id;if found and c is null then return query select 'organization'::text,'manager'::text;return;end if;
 when p_table='role_assignments' then select x.scope_center_id into c from core.role_assignments x where x.org_id=p_org and x.id=p_id;if found and c is null then return query select 'organization'::text,'manager'::text;return;end if;
 when p_table='documents' then select x.scope_center_id into c from core.documents x where x.org_id=p_org and x.id=p_id;shared:=found and c is null;
 when p_table='document_versions' then select d.scope_center_id into c from core.document_versions x join core.documents d on d.org_id=x.org_id and d.id=x.document_id where x.org_id=p_org and x.id=p_id;shared:=found and c is null;
 when p_table='document_acceptances' then
  select x.center_id,x.person_id into c,pid from core.document_acceptances x where x.org_id=p_org and x.id=p_id;
  if found and c is null then
   select case when exists(select 1 from private.person_center_relationships y where y.org_id=p_org and y.center_id=p_center and y.person_id=pid) then p_center end into c;
   if c is null then return query select 'organization'::text,'manager'::text;return;end if;
  end if;
 when p_table='policy_versions' then select x.scope_center_id into c from core.policy_versions x where x.org_id=p_org and x.id=p_id;shared:=found and c is null;
 when p_table='instructor_offers' then select x.center_id into c from private.instructor_offers x where x.org_id=p_org and x.id=p_id;
 when p_table='report_jobs' then select x.center_id into c from private.p06_jobs x where x.org_id=p_org and x.job_id=p_id;if found and c is null then return query select 'organization'::text,'manager'::text;return;end if;
 when p_table in ('entitlement_accounts','entitlement_movements','freezes') then
  execute format('select s.center_id from core.%I x join core.sales s on s.org_id=x.org_id and s.id=x.sale_id where x.org_id=$1 and x.id=$2',p_table) into c using p_org,p_id;
 when p_table='settlement_requests' then
  select case when p_center in (x.from_center_id,x.to_center_id) then p_center else x.from_center_id end into c from private.settlement_requests x where x.org_id=p_org and x.id=p_id;
 when p_table='content_templates' then
  select x.center_id into c from private.content_templates x where x.org_id=p_org and x.id=p_id;shared:=found and c is null;
 when p_table in ('automations','segments') then
  select x.center_id,x.center_id is null and (x.execution_center_ids is null or p_center=any(x.execution_center_ids)) into c,shared from private.p05_configuration_scopes x where x.org_id=p_org and x.entity_id=p_id;
  if found and c is null and not shared then return query select 'organization'::text,'manager'::text;return;end if;
 when p_table='disciplines' then
  if exists(select 1 from core.disciplines x where x.org_id=p_org and x.id=p_id) then
   return query select case when exists(select 1 from core.center_disciplines y where y.org_id=p_org and y.center_id=p_center and y.discipline_id=p_id) then 'shared' else 'organization' end,'manager'::text;return;
  end if;
 when p_table in ('people','account_links') then
  if p_table='people' then select x.id into pid from core.people x where x.org_id=p_org and x.id=p_id;
  else select x.person_id into pid from core.account_links x where x.org_id=p_org and x.id=p_id;end if;
  if pid is not null then
   if exists(select 1 from private.person_center_relationships y where y.org_id=p_org and y.center_id=p_center and y.person_id in (pid,private.p07_person_root(p_org,pid)))
    or p_table='account_links' and exists(select 1 from core.role_assignments y where y.org_id=p_org and y.scope_center_id=p_center and y.person_id=pid) then c:=p_center;
   elsif not exists(select 1 from private.person_center_relationships y where y.org_id=p_org and y.person_id=pid) then
    return query select 'organization'::text,'manager'::text;return;
   else return;end if;
  end if;
 when p_table='invitations' then
  select x.center_id into c from core.invitations x where x.org_id=p_org and x.id=p_id;if found and c is null then return query select 'organization'::text,'manager'::text;return;end if;
 when p_table='organizations' or p_table in ('saas_change_requests','saas_payment_verifications','saas_quotes','saas_subscriptions','privacy_requests') then
  return query select 'organization'::text,'manager'::text;return;
 else return;
 end case;
 if shared then return query select 'shared'::text,'manager'::text;
 elsif c is null then return query select 'missing'::text,'manager'::text;
 elsif c=p_center then return query select 'center'::text,gate;end if;
end$$;

create function private.audit_scope_readable(relation text,gate text,p_org_reader boolean,p_manager boolean,p_finance boolean,p_import boolean) returns boolean
language sql immutable security invoker set search_path='' as $$
 select coalesce(case when p_org_reader then relation in ('center','shared','organization') when p_manager then relation in ('center','shared')
  else relation='center' and (gate is null or gate='finance.read' and p_finance or gate='import.execute' and p_import) end,false)
$$;

-- The one row decision of the audit list and the operations list. A record whose
-- subject was deleted stays with the center its stored request named.
create function private.audit_visible_events(p_org uuid,p_center uuid,p_actor uuid,p_ids uuid[])
returns table(event_id uuid,subject_table text,subject_id uuid,scope text,deleted boolean,settings_sections jsonb)
language plpgsql stable security invoker set search_path='' as $$
declare org_reader boolean:=private.is_org_reader(p_org,p_actor);manager boolean:=private.is_manager(p_org,p_actor,p_center);reports boolean;finance boolean;imports boolean;
begin
 reports:=org_reader or manager or private.p06_granted(p_org,p_actor,p_center,'report.read');
 if not reports then return;end if;
 finance:=org_reader or manager or private.p06_granted(p_org,p_actor,p_center,'finance.read');
 imports:=org_reader or manager or private.tracking_import_viewer(p_org,p_center,p_actor,false);
 return query
 with events as materialized (
  select a.id,a.action,a.operation_id,n.subject_table t,n.subject_id i from unnest(p_ids) k join core.audit_events a on a.org_id=p_org and a.id=k
  cross join lateral private.audit_named_subject(a.action,a.subject_table,a.subject_id,a.diff) n
  where private.audit_operation_visibility(a.action) is distinct from 'hidden'
 ), scopes as materialized (
  select s.t,s.i,x.relation,x.gate from (select distinct e.t,e.i from events e where e.t<>'accounts') s cross join lateral private.audit_subject_scope(p_org,p_center,s.t,s.i) x
 )
 select e.id,e.t,e.i,case when s.relation='missing' then 'center' else s.relation end,s.relation='missing',null::jsonb
 from events e join scopes s on s.t=e.t and s.i=e.i
 where private.audit_scope_readable(s.relation,s.gate,org_reader,manager,finance,imports)
  or s.relation='missing' and (org_reader or manager) and exists(select 1 from private.p06_contexts c where c.receipt_id=e.operation_id and c.org_id=p_org and c.request->>'center_id'=p_center::text)
 union all
 -- Settings rows name the acting account; they are shown for the center's
 -- own settings and, to organization readers, for organization settings.
 select e.id,e.t,e.i,case when h.scope_key like 'center:%' then 'center' else 'organization' end,false,private.audit_settings_sections(e.operation_id)
 from events e join private.frontend_settings_history h on h.operation_id=e.operation_id
 where e.t='accounts' and e.action in ('settings_update_v1','settings_reset_apply_v1')
  and (h.scope_key='center:'||p_org||':'||p_center or org_reader and h.scope_key='organization:'||p_org);
end$$;

CREATE OR REPLACE FUNCTION private.audit_subject_label(p_org uuid, p_table text, p_id uuid)
 RETURNS TABLE(title text, person_id uuid)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare lesson uuid;
begin
 -- A lesson is named by its class, or by its discipline when it has none.
 lesson:=case p_table when 'sessions' then p_id
  when 'attendance_closures' then (select x.session_id from core.attendance_closures x where x.org_id=p_org and x.id=p_id)
  when 'reservations' then (select x.session_id from core.reservations x where x.org_id=p_org and x.id=p_id)
  when 'waitlist_entries' then (select x.session_id from core.waitlist_entries x where x.org_id=p_org and x.id=p_id)
  when 'seat_offers' then (select x.session_id from core.seat_offers x where x.org_id=p_org and x.id=p_id)
  when 'trial_offers' then (select x.session_id from core.trial_offers x where x.org_id=p_org and x.id=p_id)
  when 'session_assignments' then (select x.session_id from core.session_assignments x where x.org_id=p_org and x.id=p_id)
  when 'attendance_entries' then (select v.session_id from core.attendance_entries x join core.reservations v on v.org_id=x.org_id and v.id=x.reservation_id where x.org_id=p_org and x.id=p_id)
  when 'instructor_offers' then (select (x.sessions->0->>'session_id')::uuid from private.instructor_offers x where x.org_id=p_org and x.id=p_id)
  when 'publications' then (select x.session_id from core.publications x where x.org_id=p_org and x.id=p_id) end;
 if lesson is not null then select coalesce(c.name,d.name) into title from core.sessions s left join core.classes c on c.org_id=s.org_id and c.id=s.class_id
  left join core.disciplines d on d.org_id=s.org_id and d.id=s.discipline_id where s.org_id=p_org and s.id=lesson;end if;
 case p_table
 when 'people' then person_id:=p_id;
 when 'centers' then select c.name into title from core.centers c where c.org_id=p_org and c.id=p_id;
 when 'organizations' then select o.name into title from core.organizations o where o.id=p_org and o.id=p_id;
 when 'rooms' then select r.name into title from core.rooms r where r.org_id=p_org and r.id=p_id;
 when 'classes' then select c.name into title from core.classes c where c.org_id=p_org and c.id=p_id;
 when 'events' then select e.name into title from core.events e where e.org_id=p_org and e.id=p_id;
 when 'products' then select p.name into title from core.products p where p.org_id=p_org and p.id=p_id;
 when 'product_versions' then select v.published_name into title from core.product_versions v where v.org_id=p_org and v.id=p_id;
 when 'documents' then select d.name into title from core.documents d where d.org_id=p_org and d.id=p_id;
 when 'document_versions' then select d.name into title from core.document_versions v join core.documents d on d.org_id=v.org_id and d.id=v.document_id where v.org_id=p_org and v.id=p_id;
 when 'document_acceptances' then select d.name,x.person_id into title,person_id from core.document_acceptances x join core.document_versions v on v.org_id=x.org_id and v.id=x.document_version_id join core.documents d on d.org_id=v.org_id and d.id=v.document_id where x.org_id=p_org and x.id=p_id;
 when 'program_versions' then select c.name into title from core.program_versions x join core.classes c on c.org_id=x.org_id and c.id=x.class_id where x.org_id=p_org and x.id=p_id;
 when 'sessions' then
  -- A lesson without a class is held for its only participant.
  select min(v.person_id::text)::uuid into person_id from core.reservations v join core.sessions s on s.org_id=v.org_id and s.id=v.session_id
  where v.org_id=p_org and v.session_id=p_id and s.class_id is null having count(distinct v.person_id)=1;
 when 'reservations' then select x.person_id into person_id from core.reservations x where x.org_id=p_org and x.id=p_id;
 when 'waitlist_entries' then select x.person_id into person_id from core.waitlist_entries x where x.org_id=p_org and x.id=p_id;
 when 'seat_offers' then select x.person_id into person_id from core.seat_offers x where x.org_id=p_org and x.id=p_id;
 when 'trial_offers' then select l.person_id into person_id from core.trial_offers x join core.leads l on l.org_id=x.org_id and l.id=x.lead_id where x.org_id=p_org and x.id=p_id;
 when 'attendance_closures' then null;
 when 'attendance_entries' then select v.person_id into person_id from core.attendance_entries x join core.reservations v on v.org_id=x.org_id and v.id=x.reservation_id where x.org_id=p_org and x.id=p_id;
 when 'session_assignments' then select x.person_id into person_id from core.session_assignments x where x.org_id=p_org and x.id=p_id;
 when 'class_assignments' then select c.name,x.person_id into title,person_id from core.class_assignments x join core.classes c on c.org_id=x.org_id and c.id=x.class_id where x.org_id=p_org and x.id=p_id;
 when 'publications' then select coalesce(title,e.name) into title from core.publications x left join core.events e on e.org_id=x.org_id and e.id=x.event_id where x.org_id=p_org and x.id=p_id;
 when 'sales' then select v.published_name,x.person_id into title,person_id from core.sales x join core.product_versions v on v.org_id=x.org_id and v.id=x.product_version_id where x.org_id=p_org and x.id=p_id;
 when 'entitlement_accounts' then select v.published_name,x.person_id into title,person_id from core.entitlement_accounts x join core.sales s on s.org_id=x.org_id and s.id=x.sale_id join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id where x.org_id=p_org and x.id=p_id;
 when 'entitlement_movements' then select v.published_name,x.person_id into title,person_id from core.entitlement_movements x left join core.sales s on s.org_id=x.org_id and s.id=x.sale_id left join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id where x.org_id=p_org and x.id=p_id;
 when 'freezes' then select v.published_name,s.person_id into title,person_id from core.freezes x join core.sales s on s.org_id=x.org_id and s.id=x.sale_id join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id where x.org_id=p_org and x.id=p_id;
 when 'event_registrations' then select e.name,x.person_id into title,person_id from core.event_registrations x join core.events e on e.org_id=x.org_id and e.id=x.event_id where x.org_id=p_org and x.id=p_id;
 when 'event_assignments' then select e.name,x.person_id into title,person_id from core.event_assignments x join core.events e on e.org_id=x.org_id and e.id=x.event_id where x.org_id=p_org and x.id=p_id;
 when 'event_payment_preparations' then select e.name,x.person_id into title,person_id from core.event_payment_preparations x join core.events e on e.org_id=x.org_id and e.id=x.event_id where x.org_id=p_org and x.id=p_id;
 when 'debts' then select x.person_id into person_id from core.debts x where x.org_id=p_org and x.id=p_id;
 when 'debt_adjustments' then select d.person_id into person_id from core.debt_adjustments x join core.debts d on d.org_id=x.org_id and d.id=x.debt_id where x.org_id=p_org and x.id=p_id;
 when 'cash_movements' then select x.person_id into person_id from core.cash_movements x where x.org_id=p_org and x.id=p_id;
 when 'student_credit_movements' then select x.person_id into person_id from core.student_credit_movements x where x.org_id=p_org and x.id=p_id;
 when 'earnings' then select x.person_id into person_id from core.earnings x where x.org_id=p_org and x.id=p_id;
 when 'instructor_payments' then select x.person_id into person_id from core.instructor_payments x where x.org_id=p_org and x.id=p_id;
 when 'instructor_agreements' then select d.name,x.person_id into title,person_id from core.instructor_agreements x left join core.disciplines d on d.org_id=x.org_id and d.id=x.discipline_id where x.org_id=p_org and x.id=p_id;
 when 'instructor_offers' then select x.person_id into person_id from private.instructor_offers x where x.org_id=p_org and x.id=p_id;
 when 'role_assignments' then select x.person_id into person_id from core.role_assignments x where x.org_id=p_org and x.id=p_id;
 when 'permission_overrides' then select x.person_id into person_id from core.permission_overrides x where x.org_id=p_org and x.id=p_id;
 when 'invitations' then select x.person_id into person_id from core.invitations x where x.org_id=p_org and x.id=p_id;
 when 'account_links' then select x.person_id into person_id from core.account_links x where x.org_id=p_org and x.id=p_id;
 when 'center_relationships' then select x.person_id into person_id from core.center_relationships x where x.org_id=p_org and x.id=p_id;
 when 'person_disciplines' then select d.name,x.person_id into title,person_id from core.person_disciplines x join core.disciplines d on d.org_id=x.org_id and d.id=x.discipline_id where x.org_id=p_org and x.id=p_id;
 when 'negative_limit_overrides' then select d.name,x.person_id into title,person_id from core.negative_limit_overrides x left join core.disciplines d on d.org_id=x.org_id and d.id=x.discipline_id where x.org_id=p_org and x.id=p_id;
 when 'lesson_requests' then select d.name,x.person_id into title,person_id from core.lesson_requests x left join core.disciplines d on d.org_id=x.org_id and d.id=x.discipline_id where x.org_id=p_org and x.id=p_id;
 when 'leads' then select x.person_id into person_id from core.leads x where x.org_id=p_org and x.id=p_id;
 when 'crm_activities' then select coalesce(x.person_id,l.person_id) into person_id from core.crm_activities x left join core.leads l on l.org_id=x.org_id and l.id=x.lead_id where x.org_id=p_org and x.id=p_id;
 when 'public_applications' then select coalesce(s.name,e.name),x.person_id into title,person_id from core.public_applications x left join core.publications p on p.org_id=x.org_id and p.id=x.publication_id
   left join core.events e on e.org_id=p.org_id and e.id=p.event_id
   left join lateral (select coalesce(c.name,d.name) name from core.sessions z left join core.classes c on c.org_id=z.org_id and c.id=z.class_id left join core.disciplines d on d.org_id=z.org_id and d.id=z.discipline_id
    where z.org_id=p.org_id and z.id=p.session_id) s on true where x.org_id=p_org and x.id=p_id;
 when 'credit_deficits' then select x.person_id into person_id from core.credit_deficits x where x.org_id=p_org and x.id=p_id;
 when 'merge_approvals' then select m.target_person_id into person_id from core.merge_approvals x join core.merge_requests m on m.org_id=x.org_id and m.id=x.merge_request_id where x.org_id=p_org and x.id=p_id;
 when 'disciplines' then select d.name into title from core.disciplines d where d.org_id=p_org and d.id=p_id;
 when 'center_disciplines' then select d.name into title from core.center_disciplines x join core.disciplines d on d.org_id=x.org_id and d.id=x.discipline_id where x.org_id=p_org and x.id=p_id;
 when 'policy_versions' then select x.key into title from core.policy_versions x where x.org_id=p_org and x.id=p_id;
 when 'automations' then select x.name into title from core.automations x where x.org_id=p_org and x.id=p_id;
 when 'segments' then select x.name into title from core.segments x where x.org_id=p_org and x.id=p_id;
 when 'content_templates' then select x.code into title from private.content_templates x where x.org_id=p_org and x.id=p_id;
 when 'settlement_requests' then select f.name||' / '||t.name into title from private.settlement_requests x join core.centers f on f.org_id=x.org_id and f.id=x.from_center_id join core.centers t on t.org_id=x.org_id and t.id=x.to_center_id where x.org_id=p_org and x.id=p_id;
 when 'availability_rules' then select r.name,case when r.id is null then x.resource_id end into title,person_id from core.availability_rules x left join core.rooms r on r.org_id=x.org_id and r.id=x.resource_id where x.org_id=p_org and x.id=p_id;
 when 'availability_exceptions' then select r.name,case when r.id is null then x.resource_id end into title,person_id from core.availability_exceptions x left join core.rooms r on r.org_id=x.org_id and r.id=x.resource_id where x.org_id=p_org and x.id=p_id;
 when 'report_jobs' then select x.report_kind into title from core.report_jobs x where x.org_id=p_org and x.id=p_id;
 when 'files' then title:=private.audit_file_name(p_org,p_id);
 when 'import_jobs' then select private.audit_file_name(p_org,x.file_id) into title from core.import_jobs x where x.org_id=p_org and x.id=p_id;
 when 'saas_change_requests','saas_payment_verifications','saas_quotes','saas_subscriptions','privacy_requests' then select o.name into title from core.organizations o where o.id=p_org;
 else return;
 end case;
 return next;
end$function$;

-- Files written before names were kept carry their own id as the name.
create function private.audit_file_name(p_org uuid,p_file uuid) returns text language sql stable security invoker set search_path='' as $$
 select n.name from core.files f cross join lateral (select x.filename name from private.p06_files x where x.file_id=f.id union all select y.name from private.p05_files y where y.file_id=f.id) n
 where f.org_id=p_org and f.id=p_file and n.name<>f.id::text limit 1
$$;

-- The time, version or role that tells two rows with the same name apart.
create function private.audit_subject_context(p_org uuid,p_table text,p_id uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare lesson uuid;event uuid;
begin
 lesson:=case p_table when 'sessions' then p_id
  when 'attendance_closures' then (select x.session_id from core.attendance_closures x where x.org_id=p_org and x.id=p_id)
  when 'reservations' then (select x.session_id from core.reservations x where x.org_id=p_org and x.id=p_id)
  when 'waitlist_entries' then (select x.session_id from core.waitlist_entries x where x.org_id=p_org and x.id=p_id)
  when 'seat_offers' then (select x.session_id from core.seat_offers x where x.org_id=p_org and x.id=p_id)
  when 'trial_offers' then (select x.session_id from core.trial_offers x where x.org_id=p_org and x.id=p_id)
  when 'session_assignments' then (select x.session_id from core.session_assignments x where x.org_id=p_org and x.id=p_id)
  when 'attendance_entries' then (select v.session_id from core.attendance_entries x join core.reservations v on v.org_id=x.org_id and v.id=x.reservation_id where x.org_id=p_org and x.id=p_id)
  when 'publications' then (select x.session_id from core.publications x where x.org_id=p_org and x.id=p_id) end;
 if lesson is not null then
  return (select jsonb_build_object('starts_at',s.starts_at,'ends_at',s.ends_at) from core.sessions s where s.org_id=p_org and s.id=lesson);
 end if;
 event:=case p_table when 'events' then p_id
  when 'event_registrations' then (select x.event_id from core.event_registrations x where x.org_id=p_org and x.id=p_id)
  when 'event_assignments' then (select x.event_id from core.event_assignments x where x.org_id=p_org and x.id=p_id)
  when 'event_payment_preparations' then (select x.event_id from core.event_payment_preparations x where x.org_id=p_org and x.id=p_id)
  when 'publications' then (select x.event_id from core.publications x where x.org_id=p_org and x.id=p_id) end;
 if event is not null then
  return (select jsonb_build_object('starts_at',e.starts_at,'ends_at',e.ends_at) from core.events e where e.org_id=p_org and e.id=event);
 end if;
 return case p_table
  when 'product_versions' then (select jsonb_build_object('version_label',(select count(*) from core.product_versions o where o.org_id=v.org_id and o.product_id=v.product_id and (o.created_at,o.id)<=(v.created_at,v.id))::text)
   from core.product_versions v where v.org_id=p_org and v.id=p_id)
  when 'document_versions' then (select jsonb_build_object('version_label',v.version_label) from core.document_versions v where v.org_id=p_org and v.id=p_id)
  when 'document_acceptances' then (select jsonb_build_object('version_label',v.version_label) from core.document_acceptances x join core.document_versions v on v.org_id=x.org_id and v.id=x.document_version_id where x.org_id=p_org and x.id=p_id)
  when 'role_assignments' then (select jsonb_build_object('role',x.role) from core.role_assignments x where x.org_id=p_org and x.id=p_id) end;
end$$;

-- A refused command names its subject by the most specific reference it carries.
drop function private.audit_attempt_subject(jsonb);
create function private.audit_attempt_subject(op text,r jsonb) returns table(subject_table text,subject_id uuid)
language sql immutable security invoker set search_path='' as $$
 select k.t,(v.j->>k.f)::uuid from (values (1,r),(2,case when jsonb_typeof(r->'change')='object' then r->'change' end),(3,case when jsonb_typeof(r->'resource')='object' then r->'resource' end)) v(m,j)
 cross join (values (1,'reservation_id','reservations'),(2,'registration_id','event_registrations'),(3,'entry_id','waitlist_entries'),
  (4,'offer_id',case when op like 'seat\_offer\_%' then 'seat_offers' when op like 'trial\_%' then 'trial_offers' when op like 'instructor\_offer\_%' then 'instructor_offers' end),
  (5,'lesson_request_id','lesson_requests'),(6,'session_id','sessions'),(7,'replaces_id','sessions'),(8,'freeze_id','freezes'),(9,'sale_id','sales'),(10,'previous_sale_id','sales'),
  (11,'assignment_id',case when op like 'event\_%' then 'event_assignments' else 'role_assignments' end),
  (12,'event_id','events'),(13,'class_id','classes'),(14,'product_id','products'),(15,'document_id','documents'),(16,'document_version_id','document_versions'),
  (17,'cash_movement_id','cash_movements'),(18,'debt_id','debts'),(19,'payment_id',case when op like 'instructor\_%' then 'instructor_payments' end),(20,'agreement_id','instructor_agreements'),
  (21,'activity_id','crm_activities'),(22,'lead_id','leads'),(23,'application_id','public_applications'),(24,'automation_id','automations'),(25,'segment_id','segments'),
  (26,'rule_id','availability_rules'),(27,'exception_id','availability_exceptions'),(28,'room_id','rooms'),(29,'file_id','files'),
  (30,'invitation_id','invitations'),(31,'link_id',case when op='account_link_remove_v1' then 'account_links' end),(32,'settlement_request_id','settlement_requests'),
  (33,'person_id','people'),(34,'target_id',case when op like 'person\_merge\_%' then 'people' end),(35,'discipline_id','disciplines')) k(n,f,t)
 where k.t is not null and jsonb_typeof(v.j->k.f)='string' and v.j->>k.f ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 order by v.m,k.n limit 1
$$;

-- An apply command carries only its preview, so a refusal reads the subject and
-- the kept request fields from the actor's own stored preview request.
do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.audit_attempt_record(text,jsonb,uuid,uuid,uuid,uuid,uuid,text,uuid)'::regprocedure);
 a:='declare target record;';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 attempt declaration anchor';end if;
 b:=replace(b,a,'declare target record;source jsonb;source_op text;');
 a:=' select * into target from private.audit_attempt_subject(r);';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 attempt subject anchor';end if;
 b:=replace(b,a,$n$ if jsonb_typeof(r->'preview')='object' and r#>>'{preview,id}' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  select c.request,c.operation into source,source_op from private.p06_previews c where c.org_id=p_org and c.account_id=p_account and c.preview_id=(r#>>'{preview,id}')::uuid;
 end if;
 select * into target from private.audit_attempt_subject(p_operation,r);
 if target.subject_id is null and source is not null then select * into target from private.audit_attempt_subject(source_op,source);end if;$n$);
 a:='private.audit_attempt_request_fields(r))';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 attempt fields anchor';end if;
 execute replace(b,a,'coalesce(private.audit_attempt_request_fields(r),private.audit_attempt_request_fields(source)))');
end
$patch$;

-- 'deleted' is a removed account, 'system' a worker; the person's name may remain.
create function private.audit_actor_state(p_account uuid,p_person uuid) returns text language sql stable security invoker set search_path='' as $$
 select case when p_account is null and p_person is null then 'system' when exists(select 1 from core.accounts a where a.id=p_account and a.state='deleted') then 'deleted' else 'active' end
$$;

CREATE OR REPLACE FUNCTION private.audit_discovery(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb; bounds private.offset_page_cursor; stamp timestamptz:=statement_timestamp(); descending boolean:=false; actions text[];
 results text[]; code_query text; org_reader boolean; manager boolean; finance boolean; imports boolean;
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;
 perform private.assert_center(p_org,p_center);

 if r->'export_csv'='true'::jsonb and not private.is_org_reader(p_org,p_actor)
  and not private.is_manager(p_org,p_actor,p_center) and not private.p06_granted(p_org,p_actor,p_center,'report.export')
 then perform private.fail('FORBIDDEN');end if;

 if not private.is_org_reader(p_org,p_actor) and not private.is_manager(p_org,p_actor,p_center) and not private.p06_granted(p_org,p_actor,p_center,'report.read') then perform private.fail('FORBIDDEN');end if;
 if r?'interval' and (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
 if r?'query_actions' then
  if r->>'query' is null or jsonb_typeof(r->'query_actions')<>'array' then perform private.fail('VALIDATION_FAILED');end if;
  select array_agg(x) into actions from jsonb_array_elements_text(r->'query_actions') x;
 end if;
 -- result keeps its recorded-only meaning; outcome selects attempts too.
 if r?'result' and r->>'result'<>'recorded' then perform private.fail('VALIDATION_FAILED');end if;
 if r?'outcome' and r->>'outcome' not in ('recorded','rejected','failed','all') then perform private.fail('VALIDATION_FAILED');end if;
 results:=case when r->'export_csv'='true'::jsonb then array['recorded'] when r->>'outcome'='all' then array['recorded','rejected','failed']
  else array[coalesce(r->>'outcome','recorded')] end;
 code_query:=lower(ltrim(btrim(r->>'query'),'#'));
 if code_query !~ '^[0-9a-f]{4,32}$' then code_query:=null;end if;
 org_reader:=private.is_org_reader(p_org,p_actor);
 manager:=private.is_manager(p_org,p_actor,p_center);
 finance:=org_reader or manager or private.p06_granted(p_org,p_actor,p_center,'finance.read');
 imports:=org_reader or manager or private.tracking_import_viewer(p_org,p_center,p_actor,false);
 if r->'export_csv' is distinct from 'true'::jsonb then
  descending:=private.audit_page_sort(r->'page')='created_at_desc';
  bounds:=private.offset_page_bounds((r->'page')-'sort',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,
   'request',case when descending then r-'page'-'request_id'||jsonb_build_object('sort','created_at_desc') else r-'page'-'request_id' end)::text,'sha256'),'hex'));
 end if;
 with events as materialized (
  select a.* from core.audit_events a where 'recorded'=any(results) and a.org_id=p_org and exists(select 1 from private.runtime_operations o where o.name=a.action)
  and (not r?'interval' or a.created_at>=(r#>>'{interval,starts_at}')::timestamptz and a.created_at<(r#>>'{interval,ends_at}')::timestamptz)
  and (r->>'module' is null or private.tracking_operation_module(a.action)=r->>'module')
 ), visible as materialized (
  select x.* from private.audit_visible_events(p_org,p_center,p_actor,(select array_agg(e.id) from events e)) x
 ), attempts as materialized (
  select t.* from private.audit_attempts t where t.org_id=p_org and t.center_id=p_center
   and private.audit_operation_visibility(t.action) is distinct from 'hidden'
   and t.created_at>=stamp-interval '90 days'
   and (case when t.error_code in ('INTEGRITY_VIOLATION','SERVICE_UNAVAILABLE') then 'failed' else 'rejected' end)=any(results)
   and (not r?'interval' or t.created_at>=(r#>>'{interval,starts_at}')::timestamptz and t.created_at<(r#>>'{interval,ends_at}')::timestamptz)
   and (r->>'module' is null or private.tracking_operation_module(t.action)=r->>'module')
 ), attempt_subjects as materialized (
  select s.subject_table,s.subject_id,x.relation from (select distinct t.subject_table,t.subject_id from attempts t where t.subject_id is not null) s
  cross join lateral private.audit_subject_scope(p_org,p_center,s.subject_table,s.subject_id) x
  where private.audit_scope_readable(x.relation,x.gate,org_reader,manager,finance,imports)
 ), candidates as materialized (
  select a.id,a.org_id,a.action,case when a.subject_table='product_drafts' then st.subject_table else a.subject_table end subject_table,
   case when a.subject_table='product_drafts' then st.subject_id else a.subject_id end subject_id,st.subject_table label_table,st.subject_id label_id,st.scope,st.deleted subject_deleted,coalesce(a.reason,a.diff#>>'{request,reason}') reason,a.diff,a.operation_id,a.actor_account_id,a.actor_person_id,
   a.created_at,'recorded'::text result,null::text error_code,null::text failure_reason,null::jsonb request_fields,st.settings_sections,
   actor_session.session_id,actor_session.account_id session_account_id,actor_session.audit_event_id is not null session_linked,
   actor_session.session_started_at,actor_session.device,
   private.session_location_view(actor_session.country,actor_session.city,actor_session.asn,actor_session.provider,actor_session.country_changed) location
  from events a join visible st on st.event_id=a.id
  left join private.audit_event_sessions actor_session on actor_session.audit_event_id=a.id and actor_session.org_id=a.org_id
  union all
  select t.id,t.org_id,t.action,case when z.subject_table in ('settlement_requests','instructor_offers') then 'centers' else coalesce(z.subject_table,'centers') end,case when z.subject_table in ('settlement_requests','instructor_offers') then p_center else coalesce(z.subject_id,p_center) end,coalesce(z.subject_table,'centers'),coalesce(z.subject_id,p_center),coalesce(z.relation,'center'),false,null,null,null,t.actor_account_id,t.actor_person_id,
   t.created_at,case when t.error_code in ('INTEGRITY_VIOLATION','SERVICE_UNAVAILABLE') then 'failed' else 'rejected' end,t.error_code,t.failure_reason,
   -- A refused money command keeps its amounts from readers without finance.read.
   case when finance then t.request_fields else (select jsonb_agg(x order by n) from jsonb_array_elements(t.request_fields) with ordinality f(x,n) where x->>'path' !~ '(^|[._])(minor|currency)$') end,null::jsonb,
   t.session_id,t.actor_account_id,t.session_id is not null,t.session_started_at,t.device,
   (select private.session_location_view(l.country,l.city,l.asn,l.provider,l.country_changed) from private.account_session_locations l
    where l.session_id=t.session_id and l.account_id=t.actor_account_id)
  from attempts t left join attempt_subjects z on z.subject_table=t.subject_table and z.subject_id=t.subject_id
 ), labels as materialized (
  select z.label_table,z.label_id,l.title,pp.display_name person_display
  from (select distinct c.label_table,c.label_id from candidates c) z left join lateral private.audit_subject_label(p_org,z.label_table,z.label_id) l on true
  left join core.people pp on pp.org_id=p_org and pp.id=private.p07_person_root(p_org,l.person_id)
 ), actor_names as materialized (
  select ids.actor_person_id,p.display_name from (select distinct actor_person_id from candidates) ids
  join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,ids.actor_person_id)
 ), listed as materialized (
  select a.created_at,a.id,a.label_table,a.label_id,item
 from candidates a join labels label using(label_table,label_id) left join actor_names p using(actor_person_id)
 left join core.operation_receipts receipt on receipt.org_id=a.org_id and receipt.id=a.operation_id
 left join private.account_session_labels session_label on session_label.session_id=a.session_id and session_label.account_id=a.session_account_id
 left join lateral(select jsonb_agg(jsonb_build_object('field',k,'old_value',null,'new_value',v) order by k) v from jsonb_each(coalesce(a.diff,'{}')) d(k,v)
  where k in ('state','version','progress_count','total_count') and jsonb_typeof(v) in ('string','number','boolean','null')) changes on true
 cross join lateral (select case when a.result='recorded' then private.audit_detail_changes(p_org,a.action,a.subject_table,a.subject_id,a.diff) end v) details
 cross join lateral (
  select a.id,a.action,jsonb_build_object('type',a.subject_table,'id',a.subject_id) subject,coalesce(p.display_name,'System') actor_display,
   a.created_at,a.reason,case when changes.v is not null or details.v is not null then jsonb_build_object('changes',coalesce(changes.v,'[]')||coalesce(details.v,'[]')) end diff,
   private.tracking_operation_module(a.action) module,a.result,a.operation_id,
   coalesce(label.title,label.person_display,a.subject_table) subject_title,label.person_display subject_person_display,receipt.state operation_state,
   case when a.session_linked then jsonb_build_object('device',a.device,'label',session_label.label,
    'started_at',a.session_started_at,'location',a.location,'active',a.session_id is not null and exists(select 1 from auth.sessions s
     where s.id=a.session_id and (s.not_after is null or s.not_after>now()))) end actor_session,
   upper(right(replace(a.id::text,'-',''),8)) record_code,a.settings_sections,a.error_code,a.failure_reason,a.request_fields,
   private.audit_actor_state(a.actor_account_id,a.actor_person_id) actor_state,a.scope,a.subject_deleted
 ) item
 where (r->>'query' is null or a.action ilike '%'||(r->>'query')||'%' or a.action=any(actions) or p.display_name ilike '%'||(r->>'query')||'%'
  or label.title ilike '%'||(r->>'query')||'%' or label.person_display ilike '%'||(r->>'query')||'%' or a.subject_table ilike '%'||(r->>'query')||'%' or a.subject_id::text=r->>'query'
  or (code_query is not null and replace(a.id::text,'-','') like '%'||code_query))
 ), ordered as materialized (
  select x.*,row_number() over(order by case when descending then x.created_at end desc,case when descending then x.id end desc,x.created_at,x.id) position from listed x
 ), selected as (
  select * from ordered x order by x.position limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from listed)
 select case when r->'export_csv'='true'::jsonb then
  (select private.audit_center_csv(coalesce(jsonb_agg(to_jsonb(x.item)-'subject_person_display'-'actor_session'-'record_code'-'settings_sections'-'error_code'-'failure_reason'-'request_fields' order by x.created_at,x.id),'[]'),p_org,p_center) from listed x)
 else private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item)||jsonb_build_object('subject_context',private.audit_subject_context(p_org,x.label_table,x.label_id)) order by x.position),'[]') from selected x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)),''::bytea order by x.position),''::bytea)),'hex') from ordered x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item) order by x.position),'[]')::text) from ordered x) end,stamp)
  ||jsonb_build_object('total_count',size.n,'retention',jsonb_build_object('recorded','until_organization_erasure','attempt_days',90)) end into data from size;
 return data;
end
$function$;

-- The person an account acts as in one organization.
create function private.tracking_actor_person(p_org uuid,p_account uuid) returns uuid language sql stable security invoker set search_path='' as $$
 select l.person_id from core.account_links l where l.org_id=p_org and l.account_id=p_account order by (l.state='active') desc,l.created_at desc,l.id desc limit 1
$$;

create function private.tracking_import_viewer(p_org uuid,p_center uuid,p_actor uuid,p_writing boolean) returns boolean language plpgsql stable security invoker set search_path='' as $$
begin
 perform private.p06_import_access(p_org,p_center,p_actor,p_writing);return true;
exception when sqlstate 'P0001' then
 if sqlerrm in ('FORBIDDEN','NOT_FOUND','PLAN_FEATURE_UNAVAILABLE','BILLING_OPERATION_RESTRICTED','SERVICE_UNAVAILABLE') then return false;end if;raise;
end$$;

-- A report that can no longer be repeated, whatever rule stops it, is a row
-- without a retry; it must not fail the list of everyone who sees the row.
do $patch$
declare b text:=pg_get_functiondef('private.tracking_job_result(private.p06_jobs,text,uuid)'::regprocedure);
 a text:=$a$if sqlerrm not in ('NOT_FOUND','FORBIDDEN','OPERATION_IN_PROGRESS','VERSION_CONFLICT') then raise;end if;$a$;
begin
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 report retry anchor';end if;
 execute replace(b,a,$n$if sqlerrm in ('INTEGRITY_VIOLATION','SERVICE_UNAVAILABLE') then raise;end if;$n$);
end
$patch$;

CREATE OR REPLACE FUNCTION private.tracking_directory(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid, p_auth uuid, p_session uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb;summary jsonb;stamp timestamptz:=statement_timestamp();bounds private.offset_page_cursor;descending boolean;manager boolean;starter boolean;shown text;
 org_reader boolean;center_viewer boolean;staff_reader boolean;finance boolean;import_viewer boolean:=false;import_writer boolean;actions text[];pattern text;code_query text;starts timestamptz;ends timestamptz;
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;perform private.assert_center(p_org,p_center);
 starts:=(r#>>'{interval,starts_at}')::timestamptz;ends:=(r#>>'{interval,ends_at}')::timestamptz;
 if r?'interval' and starts>=ends then perform private.fail('VALIDATION_FAILED');end if;
 if r?'query_actions' then
  if r->>'query' is null or jsonb_typeof(r->'query_actions')<>'array' then perform private.fail('VALIDATION_FAILED');end if;
  select array_agg(x) into actions from jsonb_array_elements_text(r->'query_actions') x;
 end if;
 pattern:='%'||(r->>'query')||'%';
 -- The short code a row is shown with is the end of its id.
 code_query:=lower(regexp_replace(btrim(r->>'query'),'^(#|op-)','','i'));
 if code_query !~ '^[0-9a-f]{4,32}$' then code_query:=null;end if;
 descending:=private.audit_page_sort(r->'page')='created_at_desc';
 manager:=private.is_manager(p_org,p_actor,p_center);
 org_reader:=private.is_org_reader(p_org,p_actor);
 -- Managers of the center and organization readers see every row of the center,
 -- staff with report.read the rows their grants cover, everyone else their own.
 center_viewer:=manager or org_reader;
 staff_reader:=not center_viewer and private.p06_granted(p_org,p_actor,p_center,'report.read');
 finance:=center_viewer or private.p06_granted(p_org,p_actor,p_center,'finance.read');
 if staff_reader then import_viewer:=private.tracking_import_viewer(p_org,p_center,p_actor,false);end if;
 import_writer:=private.tracking_import_viewer(p_org,p_center,p_actor,true);
 starter:=private.current_plan_name(p_org) is not distinct from 'starter';
 -- The summary counts the whole directory unless the caller asks only for its own kind.
 shown:=case when r->>'summary_scope'='kind' then coalesce(r->>'kind','all') else 'all' end;
 bounds:=private.offset_page_bounds((r->'page')-'sort',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,
  'request',case when descending then r-'page'-'request_id'||jsonb_build_object('sort','created_at_desc') else r-'page'-'request_id' end)::text,'sha256'),'hex'));
 with receipts as materialized (
  select q.id,q.created_at,q.state,q.result_expires_at,q.business_reference,c.operation,c.request,c.subject,c.account_id,
   a.id event_id,a.actor_person_id
  from private.p06_contexts c join core.operation_receipts q on q.id=c.receipt_id and q.org_id=c.org_id
  left join lateral (select e.id,e.actor_person_id from core.audit_events e where e.org_id=c.org_id and e.operation_id=c.receipt_id order by e.id limit 1) a on true
  where shown in ('all','operation') and c.org_id=p_org and (center_viewer or staff_reader or c.account_id=p_account)
   and private.audit_operation_visibility(c.operation) is distinct from 'hidden'
   and (not r?'interval' or q.created_at>=starts and q.created_at<ends)
 ), events as materialized (
  select x.* from private.audit_visible_events(p_org,p_center,p_actor,(select array_agg(q.event_id) from receipts q where q.event_id is not null)) x
 ), previews as materialized (
  select p.id,p.created_at,p.state,c.expires_at,c.operation,c.request,c.account_id,s.subject_table,s.subject_id
  from private.p06_previews c join core.previews p on p.org_id=c.org_id and p.id=c.preview_id
  left join lateral private.audit_attempt_subject(c.operation,c.request) s on true
  where shown in ('all','preview') and c.org_id=p_org and c.request->>'center_id'=p_center::text and (center_viewer or staff_reader or c.account_id=p_account)
   and private.audit_operation_visibility(c.operation) is distinct from 'hidden'
   and (not r?'interval' or p.created_at>=starts and p.created_at<ends)
 ), preview_scopes as materialized (
  select s.subject_table,s.subject_id,x.relation,x.gate from (select distinct p.subject_table,p.subject_id from previews p where p.subject_id is not null) s
  cross join lateral private.audit_subject_scope(p_org,p_center,s.subject_table,s.subject_id) x
 ), base as materialized (
  -- granted rows follow from the viewer's own scope; the rest are the caller's own
  -- records and still pass the original command's live authorization.
  select 'operation'::text kind,q.id,q.operation,q.request,q.account_id=p_account own,v.event_id is not null granted,
   coalesce(v.subject_table,q.subject) subject_table,coalesce(v.subject_id,q.business_reference) subject_id,coalesce(v.scope,'center') scope,coalesce(v.deleted,false) deleted,
   q.event_id audit_event_id,q.account_id,coalesce(q.actor_person_id,private.tracking_actor_person(p_org,q.account_id)) person_id
  from receipts q left join events v on v.event_id=q.event_id
  where v.event_id is not null or q.account_id=p_account and q.request->>'center_id'=p_center::text
  union all
  select 'preview',p.id,p.operation,p.request,p.account_id=p_account,case when p.operation='settings_reset_preview_v1' then center_viewer and (p.request->>'scope'='center' or org_reader and p.request->>'scope'='organization')
    else center_viewer or staff_reader and private.audit_scope_readable(s.relation,s.gate,false,false,finance,import_viewer) and (finance or p.operation not like 'sale\_%') end,
   p.subject_table,p.subject_id,case when p.request->>'scope'='organization' then 'organization' else 'center' end,false,null,p.account_id,private.tracking_actor_person(p_org,p.account_id)
  from previews p left join preview_scopes s on s.subject_table=p.subject_table and s.subject_id=p.subject_id
  union all
  select 'job',q.id,c.operation,null,c.account_id=p_account,center_viewer or staff_reader and import_viewer and c.operation='import_rows_process_v1',
   case when c.operation='report_build_v1' then 'report_jobs' else 'import_jobs' end,q.id,'center',false,null,c.account_id,coalesce(c.person_id,private.tracking_actor_person(p_org,c.account_id))
  from private.p06_jobs c join core.outbox_jobs q on q.org_id=c.org_id and q.id=c.job_id
  where shown in ('all','job') and c.org_id=p_org and c.center_id=p_center and (center_viewer or staff_reader or c.account_id=p_account)
   and (not r?'interval' or q.created_at>=starts and q.created_at<ends)
 ), named as materialized (
  -- A search reads the shown names; other pages name only the rows they return.
  select b.* from base b where (b.granted or b.own) and case when r->>'query' is null then true else
   b.operation ilike pattern or b.operation=any(actions) or b.id::text=r->>'query' or b.subject_id::text=r->>'query'
   or code_query is not null and replace(b.id::text,'-','') like '%'||code_query
   or exists(select 1 from core.people p where p.org_id=p_org and p.id=private.p07_person_root(p_org,b.person_id) and p.display_name ilike pattern)
   or exists(select 1 from private.audit_subject_label(p_org,b.subject_table,b.subject_id) l left join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,l.person_id)
    where l.title ilike pattern or p.display_name ilike pattern) end
 ), candidates as materialized (
  select b.kind,b.id,b.operation,b.request,private.tracking_authorization_scope(b.operation,b.request,manager,starter) scope from named b where not b.granted and b.kind in ('operation','preview')
 ), scopes as materialized (
  select distinct on (operation,scope) operation,scope,request from candidates order by operation,scope,id
 ), decisions as materialized (
  select operation,scope,private.tracking_original_allowed(operation,request,p_auth,p_session,ids) allowed from scopes
 ), authorized as materialized (
  select b.* from named b where b.granted
  union all
  select b.* from named b join candidates c on c.kind=b.kind and c.id=b.id join decisions d on d.operation=c.operation and d.scope=c.scope and d.allowed
  union all
  select b.* from named b where not b.granted and b.kind='job' and private.import_discovery_job_allowed(jsonb_build_object('job_id',b.id),p_org,p_center,p_actor,p_account)
 ), entries as (
  select q.id,q.created_at,'operation'::text kind,q.operation,
   case when q.result_expires_at<=stamp then 'result_expired' else q.state end state,q.state native_state,
   q.result_expires_at expires_at,null::bigint progress_count,null::bigint total_count,null::text safe_error_code,
   null::timestamptz next_attempt_at,case when q.business_reference is not null and q.result_expires_at>stamp then jsonb_build_object('type',q.subject,'id',q.business_reference) end result_reference,
   null::private.p06_jobs job,'{}'::jsonb details
  from receipts q where q.id in (select a.id from authorized a where a.kind='operation')
  union all
  select p.id,p.created_at,'preview',p.operation,case when p.state='current' and p.expires_at<=stamp then 'expired' else p.state end,p.state,
   p.expires_at,null,null,null,null,null,null,
   case when p.operation='import_preview_v1' then coalesce((select jsonb_build_object('import_source',s||jsonb_build_object('rerun_available',import_writer and p.account_id=p_account and (s->>'rerun_available')::boolean))
    from private.tracking_import_source(p_org,p_center,p.account_id,p.request) s),'{}') else '{}' end
  from previews p where p.id in (select a.id from authorized a where a.kind='preview')
  union all
  select q.id,q.created_at,'job',c.operation,q.state,q.state,null,c.progress_count,c.total_count,c.safe_error_code,
   case when q.state in ('pending','retry_wait') then q.next_attempt_at end,c.result_reference,c,
   jsonb_build_object('attempts',q.attempts,'max_attempts',3)
   ||case when c.failure_reason is not null then jsonb_build_object('failure_reason',c.failure_reason) else '{}' end
   ||case when c.operation='import_rows_process_v1' then coalesce((select jsonb_build_object('import_source',s||jsonb_build_object('rerun_available',import_writer and c.account_id=p_account and (s->>'rerun_available')::boolean))
     ||case when s->>'file_name' is not null then jsonb_build_object('file_name',s->'file_name') else '{}' end from private.tracking_import_source(p_org,p_center,c.account_id,c.request) s),'{}') else '{}' end
  from private.p06_jobs c join core.outbox_jobs q on q.org_id=c.org_id and q.id=c.job_id
  where c.org_id=p_org and c.job_id in (select a.id from authorized a where a.kind='job')
  union all
  -- Automation runs of this center, as its managers see them on the automation page.
  select x.id,x.created_at,'automation_run','automation_run_v1',x.item->>'state',x.item->>'state',null,
   ((x.item->>'succeeded_count')::bigint+(x.item->>'failed_count')::bigint+(x.item->>'cancelled_count')::bigint),(x.item->>'job_count')::bigint,null,null,
   jsonb_build_object('type','automations','id',x.item->'automation_id'),null,jsonb_build_object('automation_run',x.item)
  from (select g.id,g.created_at,private.automation_run_view(g) item from private.automation_job_runs g
   where shown in ('all','automation_run') and center_viewer and g.org_id=p_org and g.center_id=p_center and private.center_accessible(p_org,g.center_id) and g.created_at<=stamp
    and (not r?'interval' or g.created_at>=starts and g.created_at<ends)
   offset 0) x -- keeps the run view evaluated once per run
  where (x.item->>'job_count')::int>0 and (r->>'query' is null or 'automation_run_v1' ilike pattern or 'automation_run_v1'=any(actions) or x.id::text=r->>'query'
   or code_query is not null and replace(x.id::text,'-','') like '%'||code_query or x.item->>'automation_name' ilike pattern or x.item->>'initiator_display_name' ilike pattern)
 ), visible as materialized (
  select e.*,case when e.kind='job' then private.tracking_job_result(e.job,e.state,p_actor) else '{}'::jsonb end extra from entries e
 ), listed as materialized (
  select v.created_at,v.id,v.kind,item,v.extra||v.details extra,v.native_state,v.state shown_state,v.result_reference shown_reference,
   row_number() over(order by case when descending then v.created_at end desc,case when descending then v.id end desc,case when descending then v.kind end desc,v.created_at,v.id,v.kind) position
  from visible v cross join lateral (select v.kind,v.id,v.created_at,v.operation,v.state,v.expires_at,v.progress_count,v.total_count,v.safe_error_code,v.next_attempt_at,v.result_reference) item
  where (coalesce(r->>'kind','all')='all' or v.kind=r->>'kind') and (r->>'state' is null or v.state=r->>'state')
 ), selected as materialized (
  select * from listed x order by x.position limit bounds.page_limit offset bounds.page_offset
 ), described as (
  select x.position,to_jsonb(x.item)||x.extra||jsonb_build_object('recorded_state',x.native_state,'own',coalesce(b.own,false),'audit_event_id',b.audit_event_id,'scope',coalesce(b.scope,'center'),
    'subject',case when x.kind='automation_run' then x.shown_reference when f.subject_id is not null then jsonb_build_object('type',f.subject_table,'id',f.subject_id) end,
    'subject_title',case when x.kind='automation_run' then x.extra#>>'{automation_run,automation_name}' else l.title end,'subject_person_display',sp.display_name,'subject_deleted',coalesce(b.deleted,false),
    'subject_context',case when x.kind<>'automation_run' then private.audit_subject_context(p_org,b.subject_table,b.subject_id) end,
    'actor_display',case when x.kind='automation_run' then x.extra#>>'{automation_run,initiator_display_name}' else ap.display_name end,
    'actor_state',case when x.kind='automation_run' then case when x.extra#>>'{automation_run,initiator_person_id}' is null then 'system' else 'active' end else private.audit_actor_state(b.account_id,b.person_id) end,
    -- Reading another person's work never allows running it.
    'can_apply',x.kind='preview' and b.own and x.shown_state='current' and (not b.granted or private.tracking_original_allowed(b.operation,b.request,p_auth,p_session,ids)),
    'can_retry',case when x.kind='job' then b.own and (x.extra->>'retry_mode'='report_export' or x.shown_state='failed' and coalesce((x.extra#>>'{import_source,rerun_available}')::boolean,false))
     when x.kind='automation_run' then manager and (x.extra#>>'{automation_run,retry_available_count}')::int>0 else false end) item
  from selected x left join authorized b on b.kind=x.kind and b.id=x.id
  -- Offers and settlement requests keep the published subject their audit record names.
  left join lateral (select b.subject_table,b.subject_id where b.subject_table not in ('settlement_requests','instructor_offers')
   union all select e.subject_table,e.subject_id from core.audit_events e where b.subject_table in ('settlement_requests','instructor_offers') and e.org_id=p_org and e.id=b.audit_event_id) f on true
  left join lateral private.audit_subject_label(p_org,b.subject_table,b.subject_id) l on b.subject_id is not null
  left join core.people sp on sp.org_id=p_org and sp.id=private.p07_person_root(p_org,l.person_id)
  left join core.people ap on ap.org_id=p_org and ap.id=private.p07_person_root(p_org,b.person_id)
 ), size as (select count(*) n from listed)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(x.item order by x.position),'[]') from described x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)||pg_catalog.jsonb_send(x.extra)),''::bytea order by x.position),''::bytea)),'hex') from listed x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item)||x.extra order by x.position),'[]')::text) from listed x) end,stamp)||jsonb_build_object('total_count',size.n),
 (select jsonb_build_object('total',count(*),'previews',count(*) filter(where kind='preview'),'operations',count(*) filter(where kind='operation'),'jobs',count(*) filter(where kind='job'),
  'attention',count(*) filter(where kind='preview' and state='current'),'running',count(*) filter(where kind='job' and state in ('pending','running')),
  'retry',count(*) filter(where kind='job' and state='retry_wait'),'completed',count(*) filter(where kind in ('operation','job') and native_state='succeeded' or kind='preview' and native_state='applied'),
  'automation_runs',count(*) filter(where kind='automation_run'),
  'needs_attention',jsonb_build_object(
   'total',count(*) filter(where kind='preview' and state='current' or kind='job' and (extra#>>'{import_result,outcome}' in ('partial','not_applied') or extra->>'retry_mode'='report_export')
    or kind='automation_run' and state in ('failed','partial')),
   'previews',count(*) filter(where kind='preview' and state='current'),
   'partial_imports',count(*) filter(where kind='job' and extra#>>'{import_result,outcome}' in ('partial','not_applied')),
   'report_retries',count(*) filter(where kind='job' and extra->>'retry_mode'='report_export'),
   'automation_runs',count(*) filter(where kind='automation_run' and state in ('failed','partial')))) from visible)
 into data,summary from size;
 return data||jsonb_build_object('summary',summary);
end
$function$;

do $grants$
declare f regprocedure;
begin
 foreach f in array array['private.audit_operation_visibility(text)','private.audit_named_subject(text,text,uuid,jsonb)','private.audit_subject_scope(uuid,uuid,text,uuid)',
  'private.audit_scope_readable(text,text,boolean,boolean,boolean,boolean)','private.audit_visible_events(uuid,uuid,uuid,uuid[])','private.audit_file_name(uuid,uuid)','private.audit_subject_context(uuid,text,uuid)',
  'private.audit_attempt_subject(text,jsonb)','private.audit_actor_state(uuid,uuid)','private.tracking_actor_person(uuid,uuid)','private.tracking_import_viewer(uuid,uuid,uuid,boolean)']::regprocedure[] loop
  execute format('revoke all on function %s from public,anon,authenticated',f);
  execute format('grant execute on function %s to service_role',f);
 end loop;
end
$grants$;

commit;
