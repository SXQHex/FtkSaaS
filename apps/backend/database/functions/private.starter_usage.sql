CREATE OR REPLACE FUNCTION private.starter_usage(org uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('entries',jsonb_build_array(
 jsonb_build_object('key','centers','value',(select count(*) from core.centers where org_id=org and private.center_accessible(org,id))),
 jsonb_build_object('key','rooms','value',(select count(*) from core.rooms where org_id=org and state='active' and private.center_accessible(org,center_id) and private.starter_selected(org,'room',id))),
 jsonb_build_object('key','disciplines','value',(select count(*) from core.disciplines where org_id=org and state='active' and private.starter_selected(org,'discipline',id))),
 jsonb_build_object('key','instructors','value',(select count(distinct person_id) from core.role_assignments where org_id=org and state='active' and role='instructor' and private.center_accessible(org,scope_center_id) and private.starter_selected(org,'instructor',person_id))),
 jsonb_build_object('key','active_students','value',private.starter_student_count(org))))
$function$;
