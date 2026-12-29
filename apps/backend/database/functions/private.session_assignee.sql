CREATE OR REPLACE FUNCTION private.session_assignee(org uuid, actor uuid, session uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select exists(select 1 from core.sessions s where s.org_id=org and s.id=session and (
 exists(select 1 from core.session_assignments a where a.org_id=org and a.center_id=s.center_id and a.session_id=s.id and private.p07_same_person(org,a.person_id,actor) and a.state='active' and private.has_role(org,actor,a.duty,s.center_id))
 or (s.assignment_mode='legacy' and exists(select 1 from core.class_assignments a where a.org_id=org and a.center_id=s.center_id and a.class_id=s.class_id and not a.requires_session_offer and private.p07_same_person(org,a.person_id,actor) and a.state='active' and private.has_role(org,actor,a.duty,s.center_id)))
 ))
$function$;
