CREATE OR REPLACE FUNCTION private.organization_signed_document_storage_fence()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare e private.organization_signed_document_objects;j private.p07_privacy_jobs;a private.organization_signed_document_erasures;src jsonb;
begin
 if tg_op<>'DELETE' and new.bucket_id='ftksaas-documents' and exists(
  select 1 from private.organization_signed_document_objects where object_key=new.name
 ) then perform private.fail('FORBIDDEN');end if;
 if tg_op='INSERT' then return new;end if;
 if old.bucket_id='ftksaas-documents' then
  select * into e from private.organization_signed_document_objects where object_key=old.name;
 end if;
 if e.file_id is null then
  if tg_op='DELETE' then return old;end if;
  return new;
 end if;
 if tg_op<>'DELETE' then perform private.fail('FORBIDDEN');end if;

 select * into j from private.p07_privacy_jobs where request_id=e.request_id and org_id=e.org_id for share;
 select * into a from private.organization_signed_document_erasures where request_id=e.request_id and org_id=e.org_id for share;
 select * into e from private.organization_signed_document_objects where file_id=e.file_id for update;
 if e.file_id is null or a.request_id is null or a.completed_at is not null or j.state is distinct from 'running'
  or j.lease_until is null or j.lease_until<=clock_timestamp() or a.retain_until<=clock_timestamp()
  or e.authorized_lease_hash is distinct from j.lease_hash or e.metadata_deleted_at is not null
  or e.object_id<>old.id or e.descriptor->>'object_version' is distinct from to_jsonb(old)->>'version'
  or a.instance_id<>(pg_catalog.pg_control_system()).system_identifier::text
  or not pg_has_role(a.worker_role,'ftk_p07_privacy_worker','member')
  or not pg_has_role(a.attestor_role,'ftk_p07_storage_attestor','member')
  or not exists(select 1 from private.p07_privacy_worker_scopes s where s.db_role=a.worker_role and s.org_id=e.org_id for share)
 then perform private.fail('FORBIDDEN');end if;

 perform private.organization_require_erasure_fence(j.request_id,j.org_id);
 perform 1 from core.organizations where id=e.org_id and state='deletion_pending' for share;
 if not found then perform private.fail('FORBIDDEN');end if;
 lock table core.retention_holds,core.operation_receipts,core.account_links,
  core.documents,core.document_versions,core.document_requirements,core.document_acceptances,core.files,
  private.p05_document_protections,private.purchase_documents,private.p05_files,
  private.digital_document_contents,private.digital_document_acceptances,private.document_presentations,
  private.rendered_documents,private.content_templates,private.content_retirements,private.content_invalidations
  in share mode nowait;
 src:=private.organization_signed_document_archive_source(e.request_id,e.org_id);
 if src->>'state' is distinct from 'ready' or src->>'source_fingerprint' is distinct from a.source_fingerprint
  or not (src->'storage_files') @> jsonb_build_array(e.descriptor)
  or j.lease_until<=clock_timestamp() or a.retain_until<=clock_timestamp()
 then perform private.fail('FORBIDDEN');end if;

 update private.organization_signed_document_objects set metadata_deleted_at=clock_timestamp() where file_id=e.file_id;
 return old;
end$function$;
