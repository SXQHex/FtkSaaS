CREATE OR REPLACE FUNCTION private.starter_student_count(org uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select count(distinct person_id) from private.person_center_relationships r where r.org_id=org and r.kind='student' and r.state='active' and (private.current_plan_name(org)<>'starter' or (private.starter_selected(org,'student',r.person_id) and private.center_accessible(org,r.center_id)))
$function$;
