CREATE OR REPLACE FUNCTION private.can_invite(org uuid, person uuid, center uuid, target uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select private.is_manager(org,person,center) or
 ((private.current_plan_name(org)<>'starter' and private.has_role(org,person,'staff',center)) and exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and kind='student' and state='active')
  and not exists(select 1 from core.permission_overrides where org_id=org and center_id=center and person_id=person and permission='invite.student' and not enabled)) or
 (private.has_role(org,person,'instructor',center) and exists(select 1 from core.permission_overrides where org_id=org and center_id=center and person_id=person and permission='invite.student' and enabled)
  and exists(select 1 from core.reservations r join core.session_assignments a on a.org_id=r.org_id and a.session_id=r.session_id where r.org_id=org and r.center_id=center and r.person_id=target and a.person_id=person and a.duty='instructor' and r.state='active'))
$function$;
