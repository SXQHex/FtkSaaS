CREATE OR REPLACE FUNCTION private.session_needs_instructor(org uuid, sid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select exists(
  select 1 from core.sessions s
  where s.org_id=org and s.id=sid and s.state='planned' and s.attendance_state='open' and (s.actual_started_at is null or private.current_plan_name(org)<>'starter')
  and not exists(
   select 1 from core.session_assignments a where a.org_id=s.org_id and a.session_id=s.id and a.state='active' and a.duty='instructor'
  )
  and not (s.assignment_mode='legacy' and exists(
   select 1 from core.class_assignments a where a.org_id=s.org_id and a.class_id=s.class_id and not a.requires_session_offer and a.state='active' and a.duty='instructor'
  ))
 )
$function$;
