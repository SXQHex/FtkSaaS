CREATE OR REPLACE FUNCTION private.p06_import_copy_candidates(target_org uuid, target_request uuid)
 RETURNS TABLE(kind text, copy_id uuid, held boolean, unproved boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with terminal as materialized (
  select j.id,j.requester_account_id,j.center_id,j.file_id,j.preview_id,j.source_namespace,
   exists (
    select 1 from core.retention_holds h
    cross join lateral (values
     ('organizations',j.org_id),('import_jobs',j.id),('outbox_jobs',j.id),('p06_jobs',j.id),
     ('accounts',j.requester_account_id),('accounts',a.account_id),('people',f.owner_person_id),('people',w.person_id),
     ('centers',j.center_id),('files',j.file_id),('p06_files',j.file_id),('previews',j.preview_id)
    ) ref(kind,id)
    where h.subject_id=ref.id and h.subject_table in(ref.kind,'core.'||ref.kind,'private.'||ref.kind)
     and (ref.kind='accounts' or h.org_id=j.org_id)
   ) or exists (
    select 1 from core.retention_holds h join storage.objects o on o.id=h.subject_id
    where h.org_id=j.org_id and h.subject_table in ('objects','storage.objects')
     and o.bucket_id='ftksaas-imports' and o.name=f.object_key
   ) hold_job
  from core.import_jobs j
  join core.outbox_jobs o on o.id=j.id and o.org_id=j.org_id and o.kind='p06.import'
  join private.p06_jobs w on w.job_id=j.id and w.org_id=j.org_id and w.center_id=j.center_id
   and w.account_id=j.requester_account_id and w.operation='import_rows_process_v1' and w.request->>'file_id'=j.file_id::text
  join core.files f on f.id=j.file_id and f.org_id=j.org_id and f.center_id=j.center_id
   and f.purpose='import' and f.checksum=j.file_checksum
  join private.p06_files a on a.file_id=f.id
  left join core.previews p on p.id=j.preview_id and p.org_id=j.org_id and p.actor_account_id=j.requester_account_id
   and p.operation='import_apply_v1'
  where j.org_id=target_org and o.lease_until is null and j.state=o.state
   and (j.state in ('failed','cancelled') or (j.state='succeeded' and w.phase='apply' and p.state='applied'))
   and (j.preview_id is null or (p.id is not null and not exists(
    select 1 from core.import_jobs q where q.org_id=j.org_id and q.preview_id=p.id and q.id<>j.id
   )))
 ), crm_held_rows as materialized (
  select held.row_id from terminal j cross join lateral private.p06_held_crm_import_rows(target_org,j.id) held(row_id)
 ), staged_rows as materialized (
  select x.id,x.job_id,x.payload<>'{}'::jsonb has_payload,
   (x.payload='{}'::jsonb and x.state='invalid' and x.version=1
    and cardinality(x.created_references)=0
    and exists(select 1 from core.import_jobs i where i.id=x.job_id and i.org_id=x.org_id
      and i.source_namespace=x.source_namespace and coalesce(i.mapping->>'kind','students')='students')
    and not exists(select 1 from private.organization_import_rejected_row_evidence e where e.request_id=target_request
      and e.import_row_id=x.id)) pristine_invalid,j.hold_job or exists(select 1 from crm_held_rows c where c.row_id=x.id) or exists (
   select 1 from core.retention_holds h
   where h.org_id=x.org_id and (
    (h.subject_table in ('import_rows','core.import_rows') and h.subject_id=x.id)
    or h.subject_id=any(x.created_references)
    or h.subject_id::text in (lower(x.payload->>'person_ref'),lower(x.payload->>'product_version_ref'))
    or exists(select 1 from core.person_contacts c where c.id=h.subject_id and c.org_id=x.org_id
     and c.person_id::text=lower(x.payload->>'person_ref'))
    or (h.subject_table in ('operation_receipts','core.operation_receipts') and h.subject_id=s.operation_id)
   )
  ) hold_row,
  case when x.payload='{}'::jsonb then false
   when x.source_namespace is distinct from j.source_namespace then true
   when x.state='applied' then s.payload_hash is distinct from encode(extensions.digest(x.payload::text,'sha256'),'hex')
   or x.created_references is distinct from array(select (ref->>'id')::uuid from jsonb_array_elements(s.created_references) ref)
   else cardinality(x.created_references)<>0 or exists(
    select 1 from core.public_applications a where a.org_id=x.org_id and a.import_row_id=x.id
   )
  end unproved
  from core.import_rows x join terminal j on j.id=x.job_id
  left join private.p06_sources s on s.org_id=x.org_id and s.source_namespace=x.source_namespace
   and s.source_key=x.source_key and s.center_id=x.center_id
  where x.org_id=target_org and x.center_id=j.center_id
 ), protected_jobs as materialized (
  select j.*,j.hold_job or exists(select 1 from staged_rows x where x.job_id=j.id and x.hold_row)
   or exists(select 1 from core.retention_holds h where h.org_id=target_org and h.subject_id=j.preview_id
    and h.subject_table in ('p06_previews','private.p06_previews','preview_payloads','private.preview_payloads')) hold_artifacts,
   exists(select 1 from staged_rows x where x.job_id=j.id and x.unproved) unproved_rows
  from terminal j
 )
 select 'row',x.id,x.hold_row,x.unproved from staged_rows x where x.has_payload
 union all
 select 'row_evidence',x.id,x.hold_row,x.unproved from staged_rows x where x.pristine_invalid
 union all
 select 'preview',p.preview_id,j.hold_artifacts,j.unproved_rows
 from protected_jobs j join private.p06_previews p on p.preview_id=j.preview_id
  and p.org_id=target_org and p.account_id=j.requester_account_id and p.operation='import_preview_v1'
  and p.request->>'file_id'=j.file_id::text
 union all
 select 'preview_payload',p.preview_id,j.hold_artifacts,j.unproved_rows
 from protected_jobs j join private.preview_payloads p on p.preview_id=j.preview_id
  and p.payload->>'job_id'=j.id::text and p.payload->>'center_id'=j.center_id::text
 union all
 select 'context',c.receipt_id,j.hold_artifacts or exists(
  select 1 from core.retention_holds h where h.org_id=target_org and h.subject_id=c.receipt_id
   and h.subject_table in ('operation_receipts','core.operation_receipts','p06_contexts','private.p06_contexts')
 ),j.unproved_rows
 from protected_jobs j join core.operation_receipts r on r.org_id=target_org and r.business_reference=j.id
  and r.actor_account_id=j.requester_account_id and r.state='succeeded'
 join private.p06_contexts c on c.receipt_id=r.id and c.org_id=target_org and c.account_id=j.requester_account_id
  and c.operation=r.operation and c.operation in ('import_preview_v1','import_apply_v1')
$function$;
