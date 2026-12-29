CREATE OR REPLACE FUNCTION private.organization_directory_erasure_stage(r jsonb, phase text, archive_digest text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j private.p07_privacy_jobs;a private.organization_directory_erasures;src jsonb;selection jsonb;erased_ids uuid[];
begin
 if phase is null or phase not in ('prepare','confirm') then perform private.fail('FORBIDDEN');end if;
 j:=private.p07_storage_erasure_job(r);
 if phase='prepare' then perform private.p07_privacy_scope(j.org_id);
 elsif not pg_has_role(session_user,'ftk_p07_storage_attestor','member') then perform private.fail('FORBIDDEN');end if;

 select * into a from private.organization_directory_erasures where request_id=j.request_id and org_id=j.org_id
  and instance_id=(pg_catalog.pg_control_system()).system_identifier::text for update;
 if a.request_id is null and phase='prepare' then return jsonb_build_object('state','unbound');end if;
 if a.request_id is null or (phase='prepare' and a.worker_role<>session_user)
  or (phase='confirm' and (a.attestor_role<>session_user or archive_digest is distinct from a.archive_sha256))
  or not pg_has_role(a.worker_role,'ftk_p07_privacy_worker','member') or not pg_has_role(a.attestor_role,'ftk_p07_storage_attestor','member')
  or not exists(select 1 from private.p07_privacy_worker_scopes where db_role=a.worker_role and org_id=j.org_id for share)
 then perform private.fail('FORBIDDEN');end if;
 if a.completed_at is not null then return jsonb_build_object('state','completed','archive_sha256',a.archive_sha256);end if;
 if j.state<>'running' or j.lease_until is null or j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 if a.retain_until<=clock_timestamp() then perform private.fail('FORBIDDEN');end if;

 if phase='confirm' then
  if a.prepared_lease_hash is distinct from j.lease_hash then perform private.fail('FORBIDDEN');end if;
  perform 1 from core.privacy_requests p where p.id=j.request_id and p.org_id=j.org_id and p.kind='organization_delete'
   and p.state in ('requested','running','partial')
   and p.scope=jsonb_build_object('kind','organization','org_id',j.org_id,'account_id',null,'all_data',true) for share;
  if not found then perform private.fail('FORBIDDEN');end if;
  perform 1 from core.organizations where id=j.org_id and state='deletion_pending' for update;
  if not found then perform private.fail('FORBIDDEN');end if;
  begin
   lock table core.retention_holds,core.people,core.accounts,core.sales,core.documents,core.saas_subscriptions,
    core.saas_payment_verifications,private.platform_invoices,private.p06_contexts,private.frontend_settings_previews in share mode nowait;
   lock table storage.objects,private.p07_storage_erasures,private.p07_storage_erasure_intents,
    private.organization_import_source_erasure_approvals,private.organization_import_rejected_row_evidence,
    core.public_applications,private.p06_previews,private.preview_payloads,private.p06_export_files,private.p06_export_purges in share mode nowait;
   lock table core.import_jobs,core.import_rows,core.previews,core.files,core.report_jobs,private.p06_files,private.p06_jobs,
    private.p06_sources,private.p06_configuration,private.p06_worker_scopes in share row exclusive mode nowait;
   lock table private.p05_jobs,core.account_links,core.audit_events,core.operation_receipts,core.notifications,core.outbox_jobs,
    core.availability_rules,core.center_disciplines,core.center_relationships,core.centers,core.classes,core.disciplines,
    core.role_assignments,core.rooms,private.center_preparation_origins,private.person_origins,private.frontend_settings,
    private.frontend_settings_history,private.p05_upload_configuration,private.subscriber_numbers,private.subscriber_counters
    in share row exclusive mode nowait;
  exception when lock_not_available then
   return jsonb_build_object('state','retry_wait');
  end;
 end if;

 src:=private.organization_directory_archive_source(j.request_id,j.org_id);
 if src->>'state'<>'ready' then return src;end if;
 if src->>'source_fingerprint' is distinct from a.source_fingerprint then perform private.fail('ORGANIZATION_DIRECTORY_ARCHIVE_SOURCE_CHANGED');end if;
 if phase='prepare' then
  update private.organization_directory_erasures set prepared_lease_hash=j.lease_hash where request_id=j.request_id;
  return (src-'selected')||jsonb_build_object(
  'source_project_ref',a.source_project_ref,'approval_id',a.approval_id,'retain_until',a.retain_until,
  'archive_scope_sha256',a.archive_scope_sha256,'archive_sha256',a.archive_sha256);
 end if;
 if j.lease_until<=clock_timestamp() or a.retain_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;

 selection:=src->'selected';
 erased_ids:=array(select distinct id::uuid from jsonb_each(selection) s cross join lateral jsonb_array_elements_text(s.value) id
  where s.key not in ('person_origins','settings','uploads','subscriber_numbers','subscriber_counter','import_sources','import_config','import_worker_scopes') order by id::uuid);
 update private.organization_directory_erasures set permit_transaction=pg_catalog.pg_current_xact_id(),permit_rows=selection where request_id=j.request_id;
 delete from private.p06_sources where org_id=j.org_id and (selection->'import_sources')?j.org_id::text;
 delete from core.import_rows where org_id=j.org_id and (selection->'import_rows')?id::text;
 delete from core.import_jobs where org_id=j.org_id and (selection->'import_jobs')?id::text;
 delete from core.previews where org_id=j.org_id and (selection->'import_previews')?id::text;
 delete from private.p06_jobs where org_id=j.org_id and ((selection->'import_workers')?job_id::text or (selection->'export_workers')?job_id::text);
 update core.report_jobs set filters='{}',version=version+1 where org_id=j.org_id and (selection->'export_jobs')?id::text;
 delete from private.p06_configuration where org_id=j.org_id and (selection->'import_config')?org_id::text;
 delete from private.p06_worker_scopes where org_id=j.org_id and (selection->'import_worker_scopes')?db_role::text;
 delete from private.p06_files using core.files f where p06_files.file_id=f.id and f.org_id=j.org_id
  and (selection->'import_upload_owners')?f.id::text;
 update core.files set center_id=null,owner_person_id=null,version=version+1 where org_id=j.org_id
  and ((selection->'import_files')?id::text or (selection->'export_files')?id::text);
 delete from private.p05_jobs c where c.org_id=j.org_id and (selection->'jobs')?c.job_id::text and private.unclaimed_in_app_context(c);
 delete from core.outbox_jobs where org_id=j.org_id and (selection->'jobs')?id::text;
 delete from core.notifications where org_id=j.org_id and (selection->'notices')?id::text;
 delete from core.audit_events where org_id=j.org_id and (selection->'events')?id::text;
 delete from private.frontend_settings_history where (selection->'settings_history')?id::text and (selection->'settings')?scope_key;
 delete from private.frontend_settings where (selection->'settings')?scope_key;
 delete from core.operation_receipts where org_id=j.org_id and (selection->'operations')?id::text;

 delete from core.availability_rules where org_id=j.org_id and (selection->'availability')?id::text;
 delete from core.role_assignments where org_id=j.org_id and (selection->'roles')?id::text;
 delete from core.account_links where org_id=j.org_id and (selection->'links')?id::text;
 delete from core.center_relationships where org_id=j.org_id and (selection->'relationships')?id::text;
 delete from private.person_origins where org_id=j.org_id and (selection->'person_origins')?person_id::text;
 delete from private.center_preparation_origins where org_id=j.org_id and (selection->'center_origins')?center_id::text;
 delete from private.p05_upload_configuration where org_id=j.org_id and (selection->'uploads')?org_id::text;
 delete from core.classes where org_id=j.org_id and (selection->'classes')?id::text;
 delete from core.rooms where org_id=j.org_id and (selection->'rooms')?id::text;
 delete from core.center_disciplines where org_id=j.org_id and (selection->'center_disciplines')?id::text;
 delete from core.disciplines where org_id=j.org_id and (selection->'disciplines')?id::text;
 delete from core.centers where org_id=j.org_id and (selection->'centers')?id::text;
 update private.subscriber_numbers set person_id=null where org_id=j.org_id and person_id is not null and (selection->'subscriber_numbers')?number::text;
 set constraints all immediate;

 if exists(select 1 from core.outbox_jobs where id=any(erased_ids))
  or exists(select 1 from core.import_rows where org_id=j.org_id)
  or exists(select 1 from core.import_jobs where org_id=j.org_id)
  or exists(select 1 from core.previews where id=any(erased_ids))
  or exists(select 1 from private.p06_sources where org_id=j.org_id)
  or exists(select 1 from private.p06_jobs where org_id=j.org_id)
  or exists(select 1 from core.report_jobs where org_id=j.org_id and filters<>'{}')
  or ((selection?'import_jobs' or selection?'export_jobs') and (exists(select 1 from private.p06_configuration where org_id=j.org_id)
      or exists(select 1 from private.p06_worker_scopes where org_id=j.org_id)))
  or exists(select 1 from private.p06_files where (selection->'import_files')?file_id::text)
  or exists(select 1 from core.files where ((selection->'import_files')?id::text or (selection->'export_files')?id::text)
      and (center_id is not null or owner_person_id is not null))
  or exists(select 1 from core.notifications where id=any(erased_ids))
  or exists(select 1 from core.audit_events where id=any(erased_ids))
  or exists(select 1 from private.frontend_settings_history where (selection->'settings')?scope_key)
  or exists(select 1 from private.frontend_settings where (selection->'settings')?scope_key)
  or exists(select 1 from core.operation_receipts where id=any(erased_ids))
  or exists(select 1 from core.availability_rules where org_id=j.org_id)
  or exists(select 1 from core.role_assignments where org_id=j.org_id)
  or exists(select 1 from core.account_links where id=any(erased_ids))
  or exists(select 1 from core.center_relationships where org_id=j.org_id)
  or exists(select 1 from private.person_origins where org_id=j.org_id)
  or exists(select 1 from private.center_preparation_origins where org_id=j.org_id)
  or exists(select 1 from private.p05_upload_configuration where org_id=j.org_id)
  or exists(select 1 from core.classes where org_id=j.org_id)
  or exists(select 1 from core.rooms where org_id=j.org_id)
  or exists(select 1 from core.center_disciplines where org_id=j.org_id)
  or exists(select 1 from core.disciplines where org_id=j.org_id)
  or exists(select 1 from core.centers where org_id=j.org_id)
  or exists(select 1 from private.subscriber_numbers where org_id=j.org_id and person_id is not null)
 then perform private.fail('INTEGRITY_VIOLATION');end if;
 if j.lease_until<=clock_timestamp() or a.retain_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 update private.organization_directory_erasures set completed_at=clock_timestamp(),erased_subject_ids=erased_ids,
  permit_transaction=null,permit_rows=null,prepared_lease_hash=null where request_id=j.request_id;
 return jsonb_build_object('state','completed','archive_sha256',a.archive_sha256);
end$function$;
