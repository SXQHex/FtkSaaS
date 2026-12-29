CREATE OR REPLACE FUNCTION private.center_permissions(org uuid, person uuid, center uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with authority as materialized(
  select private.is_manager(org,person,center) manager,
   coalesce(private.current_plan_name(org)<>'starter' and private.has_role(org,person,'staff',center),false) staff
 ), choices as materialized(
  select o.permission,o.enabled from core.permission_overrides o
  where o.org_id=org and o.center_id=center and o.person_id=person and o.permission=any(private.settable_team_permissions())
 ), granted as(
  select p.code from authority a cross join lateral unnest(private.center_manager_permissions()) p(code) where a.manager
  union
  select c.permission from authority a cross join choices c
  where c.enabled and case when c.permission='sale.discount' then a.manager else a.staff end
  union
  -- Staff invite existing students unless a manager turned it off.
  select 'invite.student' from authority a
  where a.staff and not exists(select 1 from choices c where c.permission='invite.student' and not c.enabled)
  union
  select distinct d.read_permission from authority a cross join private.staff_permission_reads() d
  where a.staff and private.staff_read_grant(org,person,center,d.read_permission)
 ), effective as(
  select g.code from granted g
  union
  select 'event.register' from granted g where g.code='reservation.write'
 )
 select coalesce(array_agg(e.code order by e.code),'{}'::text[]) from effective e
$function$;
