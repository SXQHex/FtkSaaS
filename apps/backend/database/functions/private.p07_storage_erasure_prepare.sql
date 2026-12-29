CREATE OR REPLACE FUNCTION private.p07_storage_erasure_prepare(r jsonb, target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j private.p07_privacy_jobs;f core.files;o storage.objects;i private.p07_storage_erasure_intents;origin text;target_bucket text;linked boolean;
begin
 perform private.p07_privacy_scope((r->>'org_id')::uuid);
 j:=private.p07_storage_erasure_job(r);
 select s.provider_origin into origin from private.p07_storage_erasure_scopes s
 where s.db_role=session_user and s.request_id=j.request_id and s.file_id=target
  and s.instance_id=(pg_catalog.pg_control_system()).system_identifier::text for share;
 if origin is null then return jsonb_build_object('state','unbound');end if;
 if exists(select 1 from private.p07_storage_erasures e where e.request_id=j.request_id and e.file_id=target) then
  return jsonb_build_object('state','completed');
 end if;
 if j.state<>'running' or j.lease_until is null or j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 f:=private.p07_managed_file_target(j,target);
 linked:=f.purpose='import' and exists(select 1 from core.import_jobs x where x.file_id=f.id);
 target_bucket:=case f.purpose when 'import' then 'ftksaas-imports' else 'ftksaas-documents' end;
 if not exists(select 1 from storage.buckets b where b.id=target_bucket and not b.public
  and coalesce(to_jsonb(b)->>'versioning_status','DISABLED')='DISABLED') then perform private.fail('INTEGRITY_VIOLATION');end if;
 select * into o from storage.objects where bucket_id=target_bucket and name=f.object_key;
 select * into i from private.p07_storage_erasure_intents where file_id=target;
 if i.file_id is not null and i.request_id<>j.request_id then perform private.fail('FORBIDDEN');end if;
 if o.id is null and linked and i.linked_import_acknowledged_at is not null
  and i.job_id=j.id and i.bucket_id=target_bucket and i.linked_import_origin=origin
  and i.object_key=f.object_key and i.checksum=f.checksum and i.bytes=f.size_bytes
  and not exists(select 1 from storage.objects old where old.id=i.object_id)
  and not private.p07_managed_file_held(f,i.object_id) and j.lease_until>clock_timestamp() then
  update private.p07_storage_erasure_intents set operation_key=j.operation_key,db_role=session_user where file_id=f.id;
  return jsonb_build_object('state','readback','provider_origin',origin,'object_key',f.object_key,
   'bucket_id',target_bucket,'mime',f.mime,'bytes',f.size_bytes,'checksum',f.checksum,'linked_import_attestation',true);
 end if;
 if o.id is null then return jsonb_build_object('state',case when i.file_id is null then 'absent' else 'unconfirmed' end);end if;
 if private.p07_managed_file_held(f,o.id) then return jsonb_build_object('state','held');end if;
 if (i.file_id is not null and (i.bucket_id is distinct from target_bucket or i.object_id is distinct from o.id or i.object_version is distinct from to_jsonb(o)->>'version'
  or i.bytes<>f.size_bytes or i.checksum<>f.checksum))
  or exists(select 1 from storage.objects x where x.bucket_id=o.bucket_id and x.name=o.name and x.id<>o.id)
  or (coalesce(to_jsonb(o)->>'owner_id',to_jsonb(o)->>'owner') is not null
   and coalesce(to_jsonb(o)->>'owner_id',to_jsonb(o)->>'owner') is distinct from
    (select a.auth_user_id::text from core.accounts a where a.id=private.p07_managed_file_owner(f))) then
  perform private.fail('INTEGRITY_VIOLATION');
 end if;
 if j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 insert into private.p07_storage_erasure_intents(file_id,request_id,object_id,object_key,object_version,bytes,checksum,job_id,operation_key,db_role,bucket_id,linked_import_attestation)
 values(f.id,j.request_id,o.id,f.object_key,to_jsonb(o)->>'version',f.size_bytes,f.checksum,j.id,j.operation_key,session_user,target_bucket,linked)
 on conflict(file_id) do update set job_id=excluded.job_id,operation_key=excluded.operation_key,db_role=excluded.db_role,linked_import_attestation=excluded.linked_import_attestation;
 return jsonb_build_object('state','ready','provider_origin',origin,'object_key',f.object_key,'bucket_id',target_bucket,'mime',f.mime,'bytes',f.size_bytes,'checksum',f.checksum,'linked_import_attestation',linked)
  ||coalesce((select jsonb_build_object('crm_import_mapping',x.mapping)
   from core.import_jobs x where x.file_id=f.id and x.org_id=f.org_id and x.mapping->>'kind'='crm_applications'),'{}'::jsonb);
end$function$;
