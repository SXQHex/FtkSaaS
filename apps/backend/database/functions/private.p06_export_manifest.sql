CREATE OR REPLACE FUNCTION private.p06_export_manifest(fid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare f core.files;x private.p06_export_files;r core.report_jobs;c private.p06_jobs;
begin
 select * into x from private.p06_export_files where file_id=fid;
 select * into f from core.files where id=fid;
 select * into r from core.report_jobs where id=x.job_id;
 select * into c from private.p06_jobs where job_id=x.job_id;
 if x.file_id is null or f.id is null or r.id is null or c.job_id is null
  or f.org_id is distinct from c.org_id or r.org_id is distinct from c.org_id
  or r.requester_account_id is distinct from c.account_id or r.file_id is distinct from f.id
  or f.owner_person_id is distinct from c.person_id or f.center_id is distinct from c.center_id
  or c.operation<>'report_build_v1' or c.phase<>'report' or r.state<>'succeeded'
  or f.purpose<>'export' or f.state<>'ready' or f.mime<>(case when r.report_kind='organization_data' then 'application/zip' else 'text/csv' end)
  or f.object_key is distinct from 'p06-db-export/'||f.org_id||'/'||f.id
  or f.expires_at is null or r.expires_at is null
  or f.size_bytes is distinct from octet_length(x.body)::bigint
  or f.checksum is distinct from encode(extensions.digest(x.body,'sha256'),'hex')
  or not exists(select 1 from core.people where org_id=c.org_id and id=c.person_id)
  or exists(select 1 from core.report_jobs where file_id=f.id and id<>r.id)
 then perform private.fail('INTEGRITY_VIOLATION');end if;
 return jsonb_build_object('file_id',f.id,'job_id',r.id,'org_id',f.org_id,'account_id',c.account_id,'removed_bytes',f.size_bytes,'checksum',f.checksum);
end$function$;
