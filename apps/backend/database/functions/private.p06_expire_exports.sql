CREATE OR REPLACE FUNCTION private.p06_expire_exports(org uuid, lim integer DEFAULT 100)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare fid uuid;n int:=0;
begin
 perform private.p06_worker_scope(org);
 if lim not between 1 and 500 then perform private.fail('VALIDATION_FAILED');end if;
 perform 1 from core.organizations where id=org for no key update;
 lock table core.retention_holds in share mode;
 for fid in select f.id from core.files f join private.p06_export_files x on x.file_id=f.id
  where f.org_id=org and f.expires_at<=clock_timestamp() and not private.p06_export_held(f.id)
  order by f.expires_at,f.id limit lim loop
  perform private.p06_export_purge(fid,'expired');n:=n+1;
 end loop;
 return n;
end$function$;
