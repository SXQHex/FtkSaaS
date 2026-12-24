-- XREQ-106: a signed-in person reads their own live permissions per center.
-- Managers and staff share one permission list; a role is only its source.
begin;

-- Center permissions every live center manager already holds in the command gates.
-- sale.discount is absent: it needs an explicit grant even for a manager.
create function private.center_manager_permissions() returns text[]
language sql immutable security invoker set search_path='' as $$
 select array['center.manage','policy.manage','person.read','person.manage','person.activate','invite.student',
  'schedule.read','schedule.manage','request.write','request.resolve','reservation.write','reservation.capacity_override',
  'attendance.draft','attendance.close','attendance.correct','attendance.block','product.manage','sale.write',
  'entitlement.correct','finance.read','finance.collect','finance.refund','earnings.read','earnings.manage',
  'crm.daily','crm.manage','report.read','report.export','import.execute',
  'event.manage','event.register','event.attendance','event.close','document.manage']
$$;

-- An unknown or ungranted permission stays absent, so a missed case is closed.
create function private.center_permissions(org uuid,person uuid,center uuid) returns text[]
language sql stable security invoker set search_path='' as $$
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
  where c.enabled and (a.staff or (a.manager and c.permission='sale.discount'))
  union
  -- Staff invite existing students unless a manager turned it off.
  select 'invite.student' from authority a
  where a.staff and not exists(select 1 from choices c where c.permission='invite.student' and not c.enabled)
 ), effective as(
  select g.code from granted g
  union
  -- Reads and event registration follow the grants their native gates accept.
  select d.code from (values
   ('person.read','person.manage'),('person.read','reservation.write'),('person.read','finance.collect'),
   ('schedule.read','reservation.write'),('schedule.read','attendance.draft'),
   ('event.register','reservation.write')
  ) d(code,source) join granted g on g.code=d.source
 )
 select coalesce(array_agg(e.code order by e.code),'{}'::text[]) from effective e
$$;

-- The caller passes the session's own live self_context; no person is accepted.
create function private.account_self_center_permissions(p_org uuid,p_self jsonb,p_access_mode text) returns jsonb
language sql stable security invoker set search_path='' as $$
 select case when p_access_mode in ('normal','grace') then (
  select jsonb_agg(jsonb_build_object('center_id',s.center,'center_manager',s.manager,'staff',s.staff,
   'permissions',to_jsonb(private.center_permissions(p_org,s.person,s.center))) order by s.center)
  from (
   select (c.value->>'center_id')::uuid center,(p_self->>'person_id')::uuid person,
    private.is_manager(p_org,(p_self->>'person_id')::uuid,(c.value->>'center_id')::uuid) manager,
    coalesce(private.current_plan_name(p_org)<>'starter'
     and private.has_role(p_org,(p_self->>'person_id')::uuid,'staff',(c.value->>'center_id')::uuid),false) staff
   from jsonb_array_elements(p_self->'centers') c
  ) s where s.manager or s.staff
 ) end
$$;

revoke all on function private.center_manager_permissions(),private.center_permissions(uuid,uuid,uuid),
 private.account_self_center_permissions(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function private.center_manager_permissions(),private.center_permissions(uuid,uuid,uuid),
 private.account_self_center_permissions(uuid,jsonb,text) to service_role;

do $patch$
declare
 target regprocedure:='private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure;
 body text:=pg_get_functiondef(target);
 anchor text:=$a$ if p_operation='organizations_list_v1' and r->'include_self_management_scope'='true'::jsonb then$a$;
begin
 if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Self center permission anchor drift';end if;
 execute replace(body,anchor,$b$ if p_operation='organizations_list_v1' and r->'include_self_center_permissions'='true'::jsonb then
  out:=jsonb_set(out,'{items}',coalesce((
   select jsonb_agg(x||jsonb_build_object('self_center_permissions',
    private.account_self_center_permissions((x->>'id')::uuid,x->'self_context',x->>'access_mode')) order by n)
   from jsonb_array_elements(out->'items') with ordinality e(x,n)
  ),'[]'::jsonb));
 end if;
$b$||anchor);
end$patch$;

notify pgrst,'reload schema';
commit;
