CREATE OR REPLACE FUNCTION private.p05_file_access(org uuid, center uuid, actor uuid, account uuid, fid uuid)
 RETURNS core.files
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare f core.files;
begin
 select x.* into f from core.files x join private.p05_files p on p.file_id=x.id where x.org_id=org and x.id=fid and p.account_id=account and private.p07_same_person(org,x.owner_person_id,actor);
 if f.id is null or (center is not null and f.center_id is distinct from center) then perform private.fail('NOT_FOUND');end if;
 if f.center_id is null then if not private.is_org_reader(org,actor) then perform private.fail('FORBIDDEN');end if;
 else perform private.assert_center(org,f.center_id);if not private.is_manager(org,actor,f.center_id) then perform private.fail('FORBIDDEN');end if;end if;
 if f.purpose<>'document' then perform private.fail('NOT_FOUND');end if;
 perform private.require_feature(org,'F30');return f;
end$function$;
