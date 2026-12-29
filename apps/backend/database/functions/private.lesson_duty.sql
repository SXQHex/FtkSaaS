CREATE OR REPLACE FUNCTION private.lesson_duty(org uuid, person uuid, session uuid, closing boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select exists(select 1 from core.sessions s where s.org_id=org and s.id=session and (
 exists(select 1 from core.session_assignments a where a.org_id=org and a.session_id=s.id and private.p07_same_person(org,a.person_id,person) and a.state='active' and (not closing or a.duty='instructor') and private.has_role(org,person,a.duty,s.center_id))
 or exists(select 1 from core.class_assignments a where s.assignment_mode='legacy' and not a.requires_session_offer and a.org_id=org and a.center_id=s.center_id and a.class_id=s.class_id and private.p07_same_person(org,a.person_id,person) and a.state='active' and (not closing or a.duty='instructor') and private.has_role(org,person,a.duty,s.center_id))))
$function$;
