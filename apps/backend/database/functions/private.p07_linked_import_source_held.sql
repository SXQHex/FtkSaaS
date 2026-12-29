CREATE OR REPLACE FUNCTION private.p07_linked_import_source_held(f core.files)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select exists(
  select 1 from core.import_jobs i where i.org_id=f.org_id and i.file_id=f.id and i.mapping->>'kind'='crm_applications'
   and (exists(select 1 from private.p06_held_crm_import_rows(i.org_id,i.id))
    or exists(select 1 from private.p07_crm_import_source_rows(i) x where x.intake->'consents' is distinct from '[]'::jsonb))
 ) or exists(
  select 1 from core.import_jobs i join core.retention_holds h on h.org_id=i.org_id
  where i.org_id=f.org_id and i.file_id=f.id and (
   h.subject_id in (i.id,i.preview_id,i.requester_account_id)
   or exists(select 1 from private.organization_import_source_erasure_approvals a
    where a.org_id=i.org_id and a.import_job_id=i.id and h.subject_id in (a.request_id,a.approval_id))
   or (h.subject_table in ('person_contacts','core.person_contacts') and not exists(
    select 1 from core.person_contacts c where c.org_id=i.org_id and c.id=h.subject_id))
   or exists(select 1 from private.organization_import_rejected_row_evidence e
    where e.org_id=i.org_id and e.import_job_id=i.id and e.file_id=f.id and e.file_checksum=f.checksum
     and (private.organization_import_reference_hash(e.request_id,h.subject_id::text)
       in (e.person_reference_sha256,e.product_reference_sha256)
      or exists(select 1 from core.person_contacts c where c.org_id=i.org_id and c.id=h.subject_id
       and private.organization_import_reference_hash(e.request_id,c.person_id::text)=e.person_reference_sha256)))
   or exists(select 1 from core.operation_receipts op
    where op.org_id=i.org_id and op.business_reference=i.id and h.subject_id=op.id)
   or exists(
    select 1 from core.import_rows r
    left join private.p06_sources s on s.org_id=r.org_id and s.center_id=r.center_id
     and s.source_namespace=r.source_namespace and s.source_key=r.source_key
    where r.org_id=i.org_id and r.job_id=i.id and
     (h.subject_id in (r.id,s.operation_id,s.person_id) or h.subject_id=any(r.created_references)
      or exists(select 1 from core.person_contacts c where c.org_id=r.org_id and c.person_id=s.person_id and c.id=h.subject_id))
   )
  )
 )
$function$;
