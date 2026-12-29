CREATE OR REPLACE FUNCTION private.event_assignee(org uuid, person uuid, event uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select exists(select 1 from core.event_assignments a where a.org_id=org and a.event_id=event and private.p07_same_person(org,a.person_id,person) and a.duty in ('instructor','assistant') and private.has_role(org,person,a.duty,a.center_id))
$function$;
