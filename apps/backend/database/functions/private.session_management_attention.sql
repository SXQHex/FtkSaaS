CREATE OR REPLACE FUNCTION private.session_management_attention(org uuid, sid uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select case when exists(select 1 from core.sessions s where s.org_id=org and s.id=sid and private.center_grant(org,actor,s.center_id,'schedule.manage')) and private.session_needs_instructor(org,sid)
 then jsonb_build_object('management_attention','instructor_required') else '{}'::jsonb end
$function$;
