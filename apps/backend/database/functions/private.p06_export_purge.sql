CREATE OR REPLACE FUNCTION private.p06_export_purge(fid uuid, why text, request uuid DEFAULT NULL::uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare info jsonb;n bigint;
begin
 info:=private.p06_export_manifest(fid);
 if private.p06_export_held(fid) then perform private.fail('INTEGRITY_VIOLATION');end if;
 insert into private.p06_export_purges(file_id,job_id,account_id,request_id,reason,policy_version,removed_bytes,checksum)
 values(fid,(info->>'job_id')::uuid,(info->>'account_id')::uuid,request,why,1,(info->>'removed_bytes')::bigint,info->>'checksum');
 delete from private.p06_export_files where file_id=fid;get diagnostics n=row_count;
 if n<>1 then perform private.fail('INTEGRITY_VIOLATION');end if;
 update private.p06_jobs j set report_purged_at=p.purged_at from private.p06_export_purges p
 where p.file_id=fid and p.job_id=j.job_id and p.account_id=j.account_id and j.operation='report_build_v1';
 return (info->>'removed_bytes')::bigint;
end$function$;
