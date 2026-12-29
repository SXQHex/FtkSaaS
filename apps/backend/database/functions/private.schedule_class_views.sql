CREATE OR REPLACE FUNCTION private.schedule_class_views(org uuid, class uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'person_id',a.person_id,'subscriber_number',private.subscriber_number(org,a.person_id),'duty',a.duty,'state',a.state,'version',a.version) order by a.person_id,a.duty),'[]'::jsonb)
 from core.class_assignments a where a.org_id=org and a.class_id=class
$function$;
