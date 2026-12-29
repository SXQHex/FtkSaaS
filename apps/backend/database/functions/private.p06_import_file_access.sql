CREATE OR REPLACE FUNCTION private.p06_import_file_access(org uuid, center uuid, actor uuid, account uuid, fid uuid)
 RETURNS core.files
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare f core.files;
begin
 select x.* into f from core.files x join private.p06_files p on p.file_id=x.id and p.account_id=account where x.org_id=org and x.id=fid and x.purpose='import' and private.p07_same_person(org,x.owner_person_id,actor);
 if f.id is null or center is not null and center is distinct from f.center_id then perform private.fail('NOT_FOUND');end if;
 perform private.p06_import_access(org,f.center_id,actor);return f;
end$function$;
