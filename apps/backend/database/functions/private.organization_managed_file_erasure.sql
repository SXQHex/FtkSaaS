CREATE OR REPLACE FUNCTION private.organization_managed_file_erasure(target_request uuid, target_org uuid, receipt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare lease timestamptz;source jsonb;media_result jsonb;unknown_files bigint;live_objects bigint;unconfirmed_deletions bigint;live_exports bigint;
 live_import_copies bigint;live_previews bigint;live_contexts bigint;live_org_media bigint;unarchived_invoices bigint;
 invoice_purges bigint;pending_invoice_purges bigint;invoice_archives_sha256 text; contexts_removed int;payloads_removed int;observed_objects bigint;unproved_observations bigint;
begin
 perform private.p07_privacy_scope(target_org);
 perform 1 from private.organization_managed_file_erasure_scopes s where s.db_role=session_user and s.request_id=target_request
  and s.instance_id=(pg_catalog.pg_control_system()).system_identifier::text for share;
 if not found then return jsonb_build_object('state','unbound');end if;
 select j.lease_until into lease from private.p07_privacy_jobs j
 where j.request_id=target_request and j.org_id=target_org and j.state='running' for update;
 if lease is null or lease<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 perform 1 from core.privacy_requests p where p.id=target_request and p.org_id=target_org and p.kind='organization_delete'
  and p.state in ('requested','running','partial') and p.scope->>'org_id'=target_org::text and p.scope->'all_data'='true'::jsonb for share;
 if not found then perform private.fail('FORBIDDEN');end if;
 perform 1 from core.organizations where id=target_org and state='deletion_pending' for no key update;
 if not found then perform private.fail('FORBIDDEN');end if;
 lock table core.retention_holds in share mode;
 begin
  -- Do not wait behind a provider DELETE whose row fence needs this job lease.
  lock table storage.objects in share mode nowait;
 exception when lock_not_available then
  return jsonb_build_object('state','retry_wait');
 end;

 media_result:=private.organization_media_erase(target_request,target_org,receipt);

 -- Retain the provenance identifiers and digest, but clear an upload name
 -- once its exact immutable byte receipt exists and no retention hold applies.
 with verified as materialized (
  select f.id,f.purpose from private.p07_confirmed_file_metadata(target_request,target_org) f
 ), documents as (
  update private.p05_files p set name=p.file_id::text from verified f
   where f.id=p.file_id and f.purpose='document' and p.name<>p.file_id::text
 )
 update private.p06_files p set filename=p.file_id::text from verified f
  where f.id=p.file_id and f.purpose='import' and p.filename<>p.file_id::text;

 -- Import copies use their separate terminal-job and source fingerprint
 -- policy. Other temporary tracking and settled preview copies have exact
 -- immutable parent rows that survive this transaction.
 with available as (
  select c.receipt_id from private.p06_contexts c join core.operation_receipts r on r.id=c.receipt_id
  where c.org_id=target_org and r.org_id=target_org and c.account_id=r.actor_account_id and c.operation=r.operation
   and r.state in ('succeeded','failed_final','result_expired') and c.operation not in ('import_preview_v1','import_apply_v1')
   and not exists(select 1 from core.retention_holds h where
    (h.subject_table in ('accounts','core.accounts') and h.subject_id=c.account_id)
    or (h.org_id=target_org and (
     (h.subject_table in ('organizations','core.organizations') and h.subject_id=target_org)
     or (h.subject_table in ('operation_receipts','core.operation_receipts','p06_contexts','private.p06_contexts') and h.subject_id=c.receipt_id)
     or h.subject_id=r.business_reference
    )))
  order by c.receipt_id limit 100
 )
 delete from private.p06_contexts using available where p06_contexts.receipt_id=available.receipt_id;
 get diagnostics contexts_removed=row_count;
 with available as (
  select q.preview_id from private.preview_payloads q join core.previews p on p.id=q.preview_id
  where p.org_id=target_org and p.operation<>'import_apply_v1'
   and (p.state in ('applied','expired','invalidated') or q.expires_at<=clock_timestamp())
   and not exists(select 1 from core.retention_holds h where
    (h.subject_table in ('accounts','core.accounts') and h.subject_id=p.actor_account_id)
    or (h.org_id=target_org and (
     (h.subject_table in ('organizations','core.organizations') and h.subject_id=target_org)
     or (h.subject_table in ('previews','core.previews','preview_payloads','private.preview_payloads') and h.subject_id=p.id)
    )))
  order by q.preview_id limit 100
 )
 delete from private.preview_payloads using available where preview_payloads.preview_id=available.preview_id;
 get diagnostics payloads_removed=row_count;
 if contexts_removed+payloads_removed>0 then
  insert into private.organization_file_copy_erasure_receipts(operation_id,request_id,org_id,removed_contexts,removed_preview_payloads)
  values(receipt,target_request,target_org,contexts_removed,payloads_removed);
 end if;
 if lease<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;

 select count(*) into live_objects from storage.objects o
 where lower(split_part(o.name,'/',1))=target_org::text;
 insert into private.organization_managed_storage_census(request_id,object_id,bucket_id,object_key_hash)
 select target_request,o.id,o.bucket_id,encode(extensions.digest(o.name,'sha256'),'hex')
 from storage.objects o where lower(split_part(o.name,'/',1))=target_org::text
 on conflict(request_id,object_id) do nothing;
 select count(*),count(*) filter(where not exists(
  select 1 from private.p07_storage_erasures e join private.p07_storage_erasure_intents i on i.file_id=e.file_id
  where e.request_id=target_request and e.object_id=c.object_id and i.bucket_id=c.bucket_id
   and encode(extensions.digest(i.object_key,'sha256'),'hex')=c.object_key_hash
 ) and not exists(
  select 1 from private.organization_invoice_erasures a where a.request_id=target_request and a.org_id=target_org
   and a.object_id=c.object_id and a.completed_at is not null and c.bucket_id='ftksaas-invoices'
   and encode(extensions.digest(a.object_key,'sha256'),'hex')=c.object_key_hash
 ) and not exists(
  select 1 from private.organization_signed_document_objects e where e.request_id=target_request and e.org_id=target_org
   and e.object_id=c.object_id and e.provider_deleted_at is not null and c.bucket_id='ftksaas-documents'
   and encode(extensions.digest(e.object_key,'sha256'),'hex')=c.object_key_hash
 )) into observed_objects,unproved_observations
 from private.organization_managed_storage_census c where c.request_id=target_request;
 select count(*) into unknown_files from core.files f where f.org_id=target_org and not (
  (f.purpose='export' and exists(
   select 1 from private.p06_export_purges e where e.file_id=f.id and e.checksum=f.checksum and e.removed_bytes=f.size_bytes
    and (e.request_id is not distinct from target_request or e.reason='expired')
  ))
  or (f.purpose in ('import','document') and exists(
   select 1 from private.p07_storage_erasures e join private.p07_storage_erasure_intents i on i.file_id=e.file_id
   where e.file_id=f.id and e.request_id=target_request and i.request_id=e.request_id
    and e.object_id=i.object_id and e.checksum=f.checksum and e.removed_bytes=f.size_bytes
    and i.object_key=f.object_key and i.bucket_id=case f.purpose when 'import' then 'ftksaas-imports' else 'ftksaas-documents' end
    and not exists(select 1 from storage.objects o where o.id=e.object_id)
  ))
 );
 select count(*) into unconfirmed_deletions from private.p07_storage_erasure_intents i join core.files f on f.id=i.file_id
 where f.org_id=target_org and not exists(
  select 1 from private.p07_storage_erasures e where e.file_id=i.file_id and e.request_id=target_request and e.object_id=i.object_id
 );
 select count(*) into live_exports from private.p06_organization_export_candidates(target_org);
 select count(*) into live_import_copies from core.import_rows where org_id=target_org and payload<>'{}'::jsonb;
 select (select count(*) from private.p06_previews where org_id=target_org)
  +(select count(*) from private.preview_payloads q join core.previews p on p.id=q.preview_id where p.org_id=target_org)
  into live_previews;
 select count(*) into live_contexts from private.p06_contexts c left join core.operation_receipts r on r.id=c.receipt_id
 where c.org_id=target_org or r.org_id=target_org;
 select (select count(*) from private.settings_media_assets m where m.scope_key='organization:'||target_org)
  +(select count(*) from private.settings_media_current m where m.scope_key='organization:'||target_org)
  +(select count(*) from private.settings_media_history m where m.scope_key='organization:'||target_org)
 into live_org_media;
 select count(*) into unarchived_invoices from private.platform_invoices where org_id=target_org;
 select count(*) filter(where a.completed_at is not null),count(*) filter(where a.completed_at is null),
  encode(extensions.digest(jsonb_agg(jsonb_build_array(a.invoice_id,a.object_id,a.source_fingerprint,a.archive_receipt_sha256,
   a.blob_sha256,a.removed_bytes) order by a.invoice_id) filter(where a.completed_at is not null)::text,'sha256'),'hex')
 into invoice_purges,pending_invoice_purges,invoice_archives_sha256 from private.organization_invoice_erasures a
 where a.request_id=target_request and a.org_id=target_org;
 source:=jsonb_build_object('live_objects',live_objects,'unproved_file_records',unknown_files,
  'unconfirmed_deletions',unconfirmed_deletions,'live_exports',live_exports,'live_import_copies',live_import_copies,
  'live_previews',live_previews,'live_contexts',live_contexts,'live_org_media',live_org_media,'unarchived_invoices',unarchived_invoices,
  'observed_objects',observed_objects,'unproved_storage_observations',unproved_observations);
 source:=source||coalesce((
  select jsonb_build_object('published_document_storage_purges',count(*),
   'published_document_storage_sha256',encode(extensions.digest(
    jsonb_agg(jsonb_build_array(e.file_id,e.object_id,e.descriptor->>'checksum',e.descriptor->'bytes') order by e.file_id)::text,'sha256'),'hex'))
  from private.organization_signed_document_objects e
  join private.organization_signed_document_erasures a on a.request_id=e.request_id and a.org_id=e.org_id and a.completed_at is not null
  where e.request_id=target_request and e.org_id=target_org and e.provider_deleted_at is not null having count(*)>0
 ),'{}'::jsonb);
 if invoice_purges+pending_invoice_purges>0 then source:=source||jsonb_build_object(
  'archived_invoice_purges',invoice_purges,'pending_invoice_purges',pending_invoice_purges,'invoice_archives_sha256',invoice_archives_sha256);end if;
 if media_result is not null then source:=source||jsonb_build_object('organization_media',media_result);end if;
 if live_objects+unknown_files+unconfirmed_deletions+live_exports+live_import_copies+live_previews+live_contexts+live_org_media
  +unarchived_invoices+unproved_observations+pending_invoice_purges>0
  or (media_result is not null and media_result->>'state'<>'completed') then
  return jsonb_build_object('state','blocked_residual','inventory',source);
 end if;
 if lease<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 insert into private.organization_managed_file_erasure_receipts(request_id,org_id,operation_id,inventory)
 values(target_request,target_org,receipt,source) on conflict(request_id) do nothing;
 return jsonb_build_object('state','completed','inventory',source);
end$function$;
