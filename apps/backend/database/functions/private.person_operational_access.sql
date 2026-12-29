CREATE OR REPLACE FUNCTION private.person_operational_access(org uuid, actor uuid, center uuid, target uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
 manager boolean;
 permitted boolean;
begin
 if center is null then return false;end if;
 manager:=private.is_manager(org,actor,center);
 permitted:=manager or private.staff_read_grant(org,actor,center,'person.read');
 if not permitted then return false;end if;
 return permitted and private.person_operational_scope_matches(org,center,target,manager);
end$function$;
