CREATE OR REPLACE FUNCTION private.p07_storage_erasure_confirm(r jsonb, target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j private.p07_privacy_jobs;i private.p07_storage_erasure_intents;
begin
 if not pg_has_role(session_user,'ftk_p07_storage_attestor','member') then perform private.fail('FORBIDDEN');end if;
 j:=private.p07_storage_erasure_job(r);
 perform 1 from private.p07_storage_erasure_scopes s
 where s.attestor_role=session_user and s.request_id=j.request_id and s.file_id=target
  and s.instance_id=(pg_catalog.pg_control_system()).system_identifier::text for share;
 if not found then perform private.fail('FORBIDDEN');end if;
 if exists(select 1 from private.p07_storage_erasures e where e.request_id=j.request_id and e.file_id=target) then
  return jsonb_build_object('state','completed');
 end if;
 select * into i from private.p07_storage_erasure_intents where file_id=target;
 if i.file_id is null or i.request_id<>j.request_id
  or not exists(select 1 from private.p07_storage_erasure_scopes s where s.db_role=i.db_role
   and s.attestor_role=session_user and s.request_id=i.request_id and s.file_id=i.file_id
   and (not i.linked_import_attestation or s.provider_origin=i.linked_import_origin)
   and s.instance_id=(pg_catalog.pg_control_system()).system_identifier::text for share)
  or j.state<>'running' or j.lease_until is null
  or i.operation_key is distinct from j.operation_key or i.metadata_deleted_at is null
  or (i.linked_import_attestation and i.linked_import_acknowledged_at is null)
  or exists(select 1 from storage.objects o where o.bucket_id=i.bucket_id and o.name=i.object_key)
  or j.lease_until<=clock_timestamp() then perform private.fail('RESULT_NOT_CONFIRMED');end if;
 insert into private.p07_storage_erasures(file_id,request_id,object_id,removed_bytes,checksum)
 values(i.file_id,i.request_id,i.object_id,i.bytes,i.checksum);
 return jsonb_build_object('state','completed');
end$function$;
