CREATE OR REPLACE FUNCTION private.starter_scope_required(org uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select private.current_plan_name(org)='starter' and private.starter_scope(org) is null and (
 (select count(*) from core.centers where org_id=org and state='active')>1 or
 (select count(*) from core.rooms where org_id=org and state='active')>1 or
 (select count(*) from core.disciplines where org_id=org and state='active')>1 or
 (select count(distinct person_id) from core.role_assignments where org_id=org and role='instructor' and state='active')>1 or
 (select count(distinct person_id) from private.person_center_relationships where org_id=org and kind='student' and state='active')>100)
$function$;
