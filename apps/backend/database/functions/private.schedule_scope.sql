CREATE OR REPLACE FUNCTION private.schedule_scope(org uuid, actor uuid, center uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select private.center_accessible(org,center) and (
 private.schedule_center_reader(org,actor,center)
 or private.has_role(org,actor,'instructor',center) or private.has_role(org,actor,'assistant',center)
 or exists(select 1 from private.person_center_relationships c where c.org_id=org and c.center_id=center and c.person_id=actor and c.kind='student')
 )
$function$;
