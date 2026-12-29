CREATE OR REPLACE FUNCTION private.calendar_person_matches(p_org uuid, p_center uuid, p_id uuid, p_type text, p_person uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select exists (
  select 1 from core.resource_bookings b
  where b.org_id=p_org and b.center_id=p_center and b.resource_kind='person' and b.resource_id=p_person
   and b.state='active' and case when p_type='session' then b.session_id=p_id else b.event_id=p_id end
 ) or case when p_type='session' then
  exists (select 1 from core.session_assignments a
   where a.org_id=p_org and a.center_id=p_center and a.session_id=p_id and a.person_id=p_person and a.state='active')
  or exists (select 1 from core.sessions s join core.class_assignments a
   on a.org_id=s.org_id and a.center_id=s.center_id and a.class_id=s.class_id
   where s.org_id=p_org and s.center_id=p_center and s.id=p_id and s.assignment_mode='legacy' and not a.requires_session_offer
    and a.person_id=p_person and a.state='active')
 else exists (select 1 from core.event_assignments a
  where a.org_id=p_org and a.center_id=p_center and a.event_id=p_id and a.person_id=p_person) end
$function$;
