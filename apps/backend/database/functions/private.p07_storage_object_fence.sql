CREATE OR REPLACE FUNCTION private.p07_storage_object_fence()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare i private.p07_storage_erasure_intents;j private.p07_privacy_jobs;f core.files;
begin
 if tg_op<>'DELETE' then
  if exists(select 1 from private.p07_storage_erasure_intents x where x.bucket_id=new.bucket_id and x.object_key=new.name)
   or exists(select 1 from private.organization_managed_file_erasure_receipts e
    where e.org_id::text=lower(split_part(new.name,'/',1)))
   or (tg_op='UPDATE' and (
    exists(select 1 from private.p07_storage_erasure_intents x where x.bucket_id=old.bucket_id and x.object_key=old.name)
    or exists(select 1 from private.organization_managed_file_erasure_receipts e where e.org_id::text=lower(split_part(old.name,'/',1)))
   )) then
   perform private.fail('FORBIDDEN');
  end if;
  return new;
 end if;
 select * into i from private.p07_storage_erasure_intents where bucket_id=old.bucket_id and object_key=old.name;
 if i.file_id is null then
  perform private.organization_check_untracked_storage_delete(old.bucket_id,old.name);
  return old;
 end if;
 select * into j from private.p07_privacy_jobs where id=i.job_id for share;
 if j.id is null or j.request_id<>i.request_id or j.state<>'running'
  or j.operation_key is distinct from i.operation_key or j.lease_until is null or j.lease_until<=clock_timestamp()
  or i.object_id<>old.id or i.object_version is distinct from to_jsonb(old)->>'version'
  or not pg_has_role(i.db_role,'ftk_p07_privacy_worker','member')
  or not exists(select 1 from private.p07_privacy_worker_scopes s where s.db_role=i.db_role and s.org_id is not distinct from j.org_id for share)
  or not exists(select 1 from private.p07_storage_erasure_scopes s where s.db_role=i.db_role and s.request_id=i.request_id
   and s.file_id=i.file_id and s.instance_id=(pg_catalog.pg_control_system()).system_identifier::text for share) then
  perform private.fail('FORBIDDEN');
 end if;
 if j.org_id is not null then perform private.organization_require_erasure_fence(j.request_id,j.org_id);end if;
 f:=private.p07_managed_file_target(j,i.file_id);
 if (i.linked_import_attestation or exists(select 1 from core.import_jobs x where x.file_id=f.id))
  and (not i.linked_import_attestation or i.linked_import_lease_hash is distinct from j.lease_hash
   or i.linked_import_lease_hash is null or i.linked_import_acknowledged_at is not null
   or not exists(select 1 from private.p07_storage_erasure_scopes s where s.db_role=i.db_role
    and s.attestor_role=i.linked_import_attestor_role and s.request_id=i.request_id and s.file_id=i.file_id
    and s.provider_origin=i.linked_import_origin for share))
 then perform private.fail('FORBIDDEN');end if;
 if exists(
  select 1 from core.import_jobs x where x.file_id=f.id and x.org_id=f.org_id and x.mapping->>'kind'='crm_applications'
   and (i.crm_import_verified_lease_hash is distinct from j.lease_hash or i.crm_import_rows_sha256 is null
    or i.crm_import_rows_sha256 is distinct from private.p07_crm_import_source_fingerprint(x))
 ) then perform private.fail('FORBIDDEN');end if;
 if f.object_key<>i.object_key or f.size_bytes<>i.bytes or f.checksum<>i.checksum
  or private.p07_managed_file_held(f,old.id) or j.lease_until<=clock_timestamp() then perform private.fail('FORBIDDEN');end if;
 update private.p07_storage_erasure_intents set metadata_deleted_at=clock_timestamp() where file_id=i.file_id;
 return old;
end$function$;
