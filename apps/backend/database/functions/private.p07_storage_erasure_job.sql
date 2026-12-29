CREATE OR REPLACE FUNCTION private.p07_storage_erasure_job(r jsonb)
 RETURNS private.p07_privacy_jobs
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare j private.p07_privacy_jobs;org uuid:=(r->>'org_id')::uuid;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed'
 then perform private.fail('FORBIDDEN');end if;
 select * into j from private.p07_privacy_jobs
 where id=(r->>'job_id')::uuid and org_id is not distinct from org for update;
 if j.id is null or r->>'center_id' is not null or j.operation_key is distinct from (r->>'operation_key')::uuid
  or j.lease_hash is distinct from encode(extensions.digest(r->>'lease_token','sha256'),'hex') then perform private.fail('FORBIDDEN');end if;
 if org is not null then perform private.organization_require_erasure_fence(j.request_id,org);end if;
 return j;
end$function$;
