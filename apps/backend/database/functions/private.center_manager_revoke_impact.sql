CREATE OR REPLACE FUNCTION private.center_manager_revoke_impact(a core.role_assignments)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with target as (
  select private.role_account_access_granted(a.org_id,a.id)
    and not private.is_center_owner(a.org_id,a.person_id,a.scope_center_id) as manages,
   private.is_org_reader(a.org_id,a.person_id) as org_reader,
   private.is_center_owner(a.org_id,a.person_id,a.scope_center_id)
    or coalesce(private.staff_grant(a.org_id,a.person_id,a.scope_center_id,'crm.daily'),false)
    and exists(select 1 from core.role_assignments r
     where r.org_id=a.org_id and r.scope_center_id=a.scope_center_id and r.person_id=a.person_id and r.role='staff'
      and private.role_account_access_granted(a.org_id,r.id)) as retains_crm,
   exists(select 1 from core.permission_overrides o
    where o.org_id=a.org_id and o.center_id=a.scope_center_id and o.person_id=a.person_id
     and o.permission='sale.discount' and o.enabled) as discount_granted
 ), plan_permissions as (
  select distinct op.permission from private.runtime_operations op
  where exists(select 1 from core.saas_subscriptions s join core.saas_plan_versions v on v.id=s.plan_version_id
   where s.org_id=a.org_id and op.features<@v.features)
 ), readable_permissions as (
  select permission from plan_permissions
  union select 'crm.read' from plan_permissions where permission='crm.daily'
  union select 'product.read' from plan_permissions where permission='product.manage'
 ), center_permissions as (
  select distinct unnest(private.settable_team_permissions()||array['reservation.capacity_override',
   'center.manage','policy.manage','schedule.manage','attendance.close','attendance.correct','attendance.block',
   'product.manage','entitlement.correct','finance.read','finance.refund','earnings.read','earnings.manage',
   'crm.manage','report.read','report.export','import.execute','event.manage','event.register','event.close',
   'event.attendance','document.manage','person.merge'
  ]) as code
 )
 select private.team_role_revoke_work(a.org_id,a.scope_center_id,a.person_id,retains_crm)
  ||jsonb_build_object('lost_permissions',coalesce((
   select jsonb_agg(p.code order by p.code) from center_permissions p
   where manages
    and (exists(select 1 from readable_permissions allowed where allowed.permission=p.code)
     or (p.code='sale.discount' and discount_granted and exists(select 1 from plan_permissions allowed where allowed.permission='sale.write')))
    and case p.code
     when 'invite.student' then not (private.current_plan_name(a.org_id)<>'starter'
      and private.has_role(a.org_id,a.person_id,'staff',a.scope_center_id)
      and not exists(select 1 from core.permission_overrides o where o.org_id=a.org_id
       and o.center_id=a.scope_center_id and o.person_id=a.person_id and o.permission=p.code and not o.enabled))
     when 'sale.discount' then true
     when 'event.register' then not private.staff_grant(a.org_id,a.person_id,a.scope_center_id,'reservation.write')
     when 'crm.daily' then not retains_crm
     when 'person.read' then not org_reader and not private.staff_read_grant(a.org_id,a.person_id,a.scope_center_id,p.code)
     when 'schedule.read' then not org_reader and not private.staff_read_grant(a.org_id,a.person_id,a.scope_center_id,p.code)
     when 'crm.read' then not private.staff_read_grant(a.org_id,a.person_id,a.scope_center_id,p.code)
     when 'product.read' then not private.staff_read_grant(a.org_id,a.person_id,a.scope_center_id,p.code)
     when 'finance.read' then not org_reader
     when 'earnings.read' then not org_reader
     when 'report.read' then not org_reader
     when 'report.export' then not org_reader
     when 'policy.manage' then not org_reader
     else not coalesce(private.staff_grant(a.org_id,a.person_id,a.scope_center_id,p.code),false)
    end
  ),'[]'::jsonb))
 from target
$function$;
