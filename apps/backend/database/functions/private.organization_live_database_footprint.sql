CREATE OR REPLACE FUNCTION private.organization_live_database_footprint(qualified text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select case qualified
  when 'core.organizations' then 'r.id=$2 and r.org_id=$2 and r.owner_person_id=$3'
  when 'core.people' then 'r.org_id=$2 and (r.id=$3 or r.id=any($4))'
  when 'core.account_links' then 'r.org_id=$2 and r.person_id=$3 and r.account_id=$5 and r.state=''active'' and r.verified_at is not null'
  when 'core.privacy_requests' then 'r.id=$6 and r.org_id=$2'
  when 'core.operation_receipts' then 'r.org_id=$2 and r.id=any($8)'
  when 'core.saas_subscriptions' then
   'r.org_id=$2 and r.state=''pending_payment'' and r.cancel_at_period_end and r.starts_at is null and r.period_end is null and r.grace_until is null'
  when 'core.policy_versions' then
   'r.org_id=$2 and r.id=any($11)'
  when 'core.audit_events' then
   'r.org_id=$2 and r.operation_id=any($8) and (
      (r.action=''organization_create_v1'' and r.subject_table=''organizations'' and r.subject_id=$2 and r.reason is null and r.diff is not distinct from $12)
      or (r.action=''organization_delete_apply_v1'' and r.subject_table=''privacy_requests'' and r.subject_id=$6 and r.reason is null
       and r.diff=jsonb_build_object(''after'',jsonb_build_object(''job_id'',$7,''state'',''pending''),''physical_erasure_complete'',false))
    )'
  when 'core.notifications' then 'r.org_id=$2 and r.id=any($10)'
  when 'core.outbox_jobs' then
   'r.org_id=$2 and r.kind=''in_app'' and r.notification_id=any($10) and r.lease_until is null and r.provider_reference is null
    and exists(select 1 from unnest($8) id where r.dedupe_key=id::text)'
  when 'private.operation_centers' then 'r.org_id=$2 and r.receipt_id=any($8)'
  when 'private.audit_event_sessions' then
   'r.org_id=$2 and exists(select 1 from core.audit_events e where e.org_id=$2 and e.id=r.audit_event_id and e.operation_id=any($8))'
  when 'private.p05_jobs' then
   'r.org_id=$2 and private.unclaimed_in_app_context(r) and exists(
    select 1 from core.outbox_jobs q where q.id=r.job_id and q.org_id=$2 and q.notification_id=any($10)
     and exists(select 1 from unnest($8) id where q.dedupe_key=id::text))'
  when 'private.p06_contexts' then
   'r.org_id=$2 and r.account_id=$5 and r.receipt_id=any($8) and r.operation=''organization_delete_apply_v1'' and r.subject=''privacy_requests''
    and r.request->>''org_id''=$2::text and r.request->>''reason''=$2::text and r.request->''all_data''=''true''::jsonb
    and (r.request-array[''org_id'',''reason'',''all_data'',''operation_key'',''request_id'',''client_api_version'',''preview''])=''{}''::jsonb
    and ((r.request->''preview'')-''id''::text)=''{}''::jsonb'
  when 'private.p07_lifecycle_previews' then
   'r.org_id=$2 and r.account_id=$5 and r.operation=''organization_delete_apply_v1'' and r.used
    and r.payload=jsonb_build_object(''client_api_version'',1,''org_id'',$2,''all_data'',true)'
  when 'private.p07_privacy_jobs' then 'r.id=$7 and r.org_id=$2 and r.request_id=$6'
  when 'private.p07_privacy_manifests' then 'r.request_id=$6'
  when 'private.erasure_deadline_emails' then 'r.request_id=$6'
  when 'private.p07_lifecycle_events' then
   'r.operation_id=any($8) and r.action in (''organization_delete_apply_v1'',''privacy_execute_v1'') and (r.detail->>''request_id''=$6::text or r.detail->>''privacy_request_id''=$6::text)'
  when 'private.organization_contact_erasures' then 'r.request_id=$6 and r.org_id=$2'
  when 'private.organization_operational_erasures' then 'r.request_id=$6 and r.org_id=$2'
  when 'private.organization_delivery_erasures' then 'r.request_id=$6 and r.org_id=$2'
  when 'private.organization_projected_contact_erasures' then 'r.request_id=$6 and r.org_id=$2'
  when 'core.files' then 'r.org_id=$2 and r.id=any($9) and r.center_id is null and (r.owner_person_id is null or r.owner_person_id=$3) and r.object_key=case r.purpose when ''export'' then ''p06-db-export/'' else '''' end||$2::text||''/''||r.id::text'
  when 'core.report_jobs' then 'r.org_id=$2 and r.filters=''{}''::jsonb and (r.file_id is null or r.file_id=any($9)) and exists(
   select 1 from private.organization_directory_erasures a where a.org_id=$2 and a.request_id=$6 and a.completed_at is not null and r.id=any(a.erased_subject_ids))'
  when 'private.p06_export_purges' then 'r.file_id=any($9) and exists(select 1 from core.report_jobs j where j.id=r.job_id and j.org_id=$2 and j.file_id=r.file_id)'
  when 'private.organization_export_erasure_scopes' then
   'r.request_id=$6 and r.db_role=session_user and r.instance_id=(pg_catalog.pg_control_system()).system_identifier::text'
  when 'private.p05_files' then 'r.file_id=any($9) and r.account_id=$5 and r.name=r.file_id::text'
  when 'private.p06_files' then 'r.file_id=any($9) and r.account_id=$5 and r.filename=r.file_id::text'
  when 'private.p07_storage_erasure_scopes' then 'r.request_id=$6 and r.file_id=any($9)'
  when 'private.p07_storage_erasure_intents' then 'r.request_id=$6 and r.job_id=$7 and r.file_id=any($9)'
  when 'private.p07_storage_erasures' then 'r.request_id=$6 and r.file_id=any($9)'
  when 'private.organization_managed_file_erasure_receipts' then 'r.request_id=$6 and r.org_id=$2 and r.operation_id=any($8)'
  when 'private.organization_file_copy_erasure_receipts' then 'r.request_id=$6 and r.org_id=$2 and r.operation_id=any($8)'
  when 'private.organization_managed_file_erasure_scopes' then
   'r.request_id=$6 and r.db_role=session_user and r.instance_id=(pg_catalog.pg_control_system()).system_identifier::text'
  when 'private.organization_managed_storage_census' then
   'r.request_id=$6 and exists(
     select 1 from private.p07_storage_erasures e join core.files f on f.id=e.file_id
     where e.request_id=$6 and e.object_id=r.object_id and f.id=any($9)
      and r.bucket_id=case f.purpose when ''document'' then ''ftksaas-documents'' when ''import'' then ''ftksaas-imports'' end
      and r.object_key_hash=encode(extensions.digest(f.object_key,''sha256''),''hex'')
   ) or r.request_id=$6 and exists(
    select 1 from private.organization_invoice_erasures a where a.request_id=$6 and a.org_id=$2
     and a.object_id=r.object_id and a.completed_at is not null and r.bucket_id=''ftksaas-invoices''
     and encode(extensions.digest(a.object_key,''sha256''),''hex'')=r.object_key_hash
   ) or r.request_id=$6 and exists(
    select 1 from private.organization_signed_document_objects e where e.request_id=$6 and e.org_id=$2
     and e.object_id=r.object_id and e.provider_deleted_at is not null and r.bucket_id=''ftksaas-documents''
     and encode(extensions.digest(e.object_key,''sha256''),''hex'')=r.object_key_hash
   )'
  when 'private.organization_media_erasures' then 'r.request_id=$6 and r.org_id=$2 and r.completed_at is not null'
  when 'private.organization_signed_document_objects' then 'r.request_id=$6 and r.org_id=$2 and r.provider_deleted_at is not null'
  when 'private.organization_import_copy_erasure_scopes' then
   'r.request_id=$6 and r.db_role=session_user and r.instance_id=(pg_catalog.pg_control_system()).system_identifier::text'
  when 'private.organization_import_copy_erasures' then 'r.request_id=$6 and r.org_id=$2 and r.operation_id=any($8)'
  when 'private.organization_import_rejected_row_evidence' then
   'r.request_id=$6 and r.org_id=$2 and r.file_id=any($9)'
  when 'private.organization_import_source_erasure_approvals' then
   'r.request_id=$6 and r.org_id=$2 and r.file_id=any($9)
    and r.instance_id=(pg_catalog.pg_control_system()).system_identifier::text'
  when 'private.organization_r2_erasure_bindings' then 'r.request_id=$6 and r.org_id=$2
    and r.instance_id=(pg_catalog.pg_control_system()).system_identifier::text'
  when 'private.organization_directory_erasures' then 'r.request_id=$6 and r.org_id=$2 and r.completed_at is not null'
  when 'private.subscriber_counters' then 'r.org_id=$2 and r.last_number>=1000 and exists(
   select 1 from private.organization_directory_erasures a where a.org_id=$2 and a.request_id=$6 and a.completed_at is not null
  )'
  when 'private.subscriber_numbers' then 'r.org_id=$2 and r.person_id is null and exists(
   select 1 from private.subscriber_counters c where c.org_id=r.org_id and c.last_number>=r.number
  ) and exists(select 1 from private.organization_directory_erasures a where a.org_id=$2 and a.request_id=$6 and a.completed_at is not null)'
  when 'private.organization_sale_erasures' then 'r.request_id=$6 and r.org_id=$2 and r.completed_at is not null'
  when 'private.organization_signed_document_erasures' then 'r.request_id=$6 and r.org_id=$2 and r.completed_at is not null'
  when 'private.organization_billing_history_erasures' then 'r.request_id=$6 and r.org_id=$2 and r.completed_at is not null'
  when 'private.organization_billing_erasures' then 'r.request_id=$6 and r.org_id=$2 and r.completed_at is not null'
  when 'private.organization_invoice_erasures' then 'r.request_id=$6 and r.org_id=$2 and r.completed_at is not null'
  when 'private.organization_live_database_erasure_receipts' then 'r.request_id=$6 and r.org_id=$2'
  when 'private.organization_live_database_erasure_scopes' then 'r.request_id=$6 and r.org_id=$2'
  when 'private.p07_privacy_worker_scopes' then 'r.org_id=$2'
  when 'private.p01_worker_scopes' then 'r.org_id=$2'
  when 'private.p05_worker_scopes' then 'r.org_id=$2'
  when 'private.p06_worker_scopes' then 'r.org_id=$2'
  when 'private.p07_worker_scopes' then 'r.org_id=$2'
  when 'private.ops_due' then 'r.org_id=$2'
  when 'private.ops_due_sweeps' then 'r.org_id=$2'
  when 'private.organization_contact_erasure_scopes' then 'r.org_id=$2'
  when 'private.organization_operational_erasure_scopes' then 'r.org_id=$2'
  when 'private.organization_projected_contact_erasure_scopes' then 'r.org_id=$2'
  when 'private.ops_worker_health' then
   'r.last_org=$2 and lower((to_jsonb(r)-''last_org'')::text)!~$1'
  else 'false'
 end
$function$;
