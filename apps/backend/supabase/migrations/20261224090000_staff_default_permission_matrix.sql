-- The first staff assignment opens the accepted default permission matrix.
-- Area reads are separate grants; correction permissions stay with managers.
begin;

alter table core.permission_overrides drop constraint permission_overrides_permission_check,
 add constraint permission_overrides_permission_check check(permission=any(array[
  'account.self','org.read','org.manage','org.owner','center.manage','policy.manage','person.read','person.manage','person.activate','person.merge',
  'invite.student','invite.accept','schedule.read','schedule.manage','request.write','request.resolve','reservation.write','reservation.capacity_override',
  'attendance.draft','attendance.close','attendance.correct','attendance.block','product.read','product.manage','sale.write','sale.discount',
  'entitlement.correct','finance.read','finance.collect','finance.refund','earnings.read','earnings.manage','crm.read','crm.daily','crm.manage',
  'notification.self','report.read','report.export','import.execute','subscription.owner','saas.operator','event.manage','event.register',
  'event.attendance','event.close','document.manage','document.accept','public.apply','system.worker','platform.owner','center.manager.assign',
  'org.configuration','auth.recover'])) not valid;
alter table core.permission_overrides validate constraint permission_overrides_permission_check;

create or replace function private.settable_team_permissions() returns text[]
language sql immutable security invoker set search_path='' as $$
 select array['person.manage','person.activate','invite.student','reservation.write','attendance.draft',
  'sale.write','finance.collect','sale.discount','reservation.capacity_override','request.write','request.resolve','crm.daily',
  'person.read','schedule.read','crm.read','product.read']
$$;

-- These grants need the staff role; an instructor's own duties never use them.
create function private.staff_only_permissions() returns text[]
language sql immutable security invoker set search_path='' as $$
 select array['reservation.capacity_override','person.read','schedule.read','crm.read','product.read']
$$;

create function private.default_staff_permissions() returns text[]
language sql immutable security invoker set search_path='' as $$
 select array['person.read','person.manage','person.activate','invite.student','schedule.read','reservation.write',
  'request.write','request.resolve','attendance.draft','crm.read','crm.daily','product.read']
$$;

-- A write needs its area read. native_read marks writes whose gate already
-- opened that read before reads became separate grants.
create function private.staff_permission_reads() returns table(permission text,read_permission text,native_read boolean)
language sql immutable security invoker set search_path='' as $$
 values ('person.manage','person.read',true),('person.activate','person.read',false),('invite.student','person.read',false),
  ('reservation.write','person.read',true),('finance.collect','person.read',true),('sale.write','person.read',false),
  ('reservation.write','schedule.read',true),('attendance.draft','schedule.read',true),('request.write','schedule.read',false),
  ('request.resolve','schedule.read',false),('reservation.capacity_override','schedule.read',false),
  ('crm.daily','crm.read',true),
  ('sale.write','product.read',true),('sale.discount','product.read',false)
$$;

-- An explicit choice wins. Without one, staff keep the reads their writes gave them.
create function private.staff_read_grant(org uuid,person uuid,center uuid,read_perm text) returns boolean
language sql stable security invoker set search_path='' as $$
 select coalesce((select o.enabled from core.permission_overrides o
   where o.org_id=$1 and o.center_id=$3 and o.person_id=$2 and o.permission=$4),
  exists(select 1 from core.permission_overrides o
   where o.org_id=$1 and o.center_id=$3 and o.person_id=$2 and o.enabled
    and (o.permission in (select d.permission from private.staff_permission_reads() d where d.read_permission=$4 and d.native_read)
     or ($4='product.read' and o.permission in ('reservation.write','person.manage')))))
  and coalesce(private.staff_permission_effective(private.current_plan_name($1),private.has_role($1,$2,'staff',$3),true),false)
$$;

create function private.team_permission_applies(perm text,target_staff boolean,target_instructor boolean,target_manager boolean) returns boolean
language sql immutable security invoker set search_path='' as $$
 select $2 or ($3 and $1<>all(private.staff_only_permissions())) or ($4 and $1='sale.discount')
$$;

create or replace function private.team_permission_overrides(org uuid,center uuid,target uuid,target_staff boolean,target_instructor boolean,target_manager boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'permission',p.code,'override_exists',o.id is not null,'enabled',o.enabled,'override_version',o.version,
  'effective_staff_grant',case when p.code in (select d.read_permission from private.staff_permission_reads() d)
   then $4 and private.staff_read_grant($1,$3,$2,p.code)
   else coalesce(private.staff_permission_effective((select private.current_plan_name($1)),$4,o.enabled),false) end
 ) order by p.position),'[]'::jsonb)
 from unnest(private.settable_team_permissions()) with ordinality p(code,position)
 left join core.permission_overrides o on o.org_id=$1 and o.center_id=$2 and o.person_id=$3 and o.permission=p.code
 where private.team_permission_applies(p.code,$4,$5,$6)
$$;

create or replace function private.permission_target_check(org uuid,center uuid,target uuid,permission text) returns void
language plpgsql stable security invoker set search_path='' as $$
begin
  if not private.has_role(org,target,'staff',center) and not private.has_role(org,target,'instructor',center) and not (permission='sale.discount' and private.is_manager(org,target,center)) then perform private.fail('ACCOUNT_LINK_REQUIRED');end if;
  if permission=any(private.staff_only_permissions()) and not private.has_role(org,target,'staff',center) then perform private.fail('FORBIDDEN');end if;
  if (permission)<>all(private.settable_team_permissions()) then perform private.fail('FORBIDDEN');end if;
end $$;

-- Keep a staff member's reads and writes consistent with one manager command.
create function private.apply_linked_staff_permissions(p_org uuid,p_center uuid,p_person uuid,p_grants jsonb,p_ids uuid[],p_first integer) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare changed jsonb;
begin
 if not private.has_role(p_org,p_person,'staff',p_center) then return '[]'::jsonb;end if;
 if exists(select 1 from private.staff_permission_reads() d
  where p_grants@>jsonb_build_array(jsonb_build_object('permission',d.permission,'enabled',true))
   and p_grants@>jsonb_build_array(jsonb_build_object('permission',d.read_permission,'enabled',false))) then
  perform private.fail('VALIDATION_FAILED');
 end if;
 with linked as (
  select d.read_permission code,true enabled from private.staff_permission_reads() d
   where p_grants@>jsonb_build_array(jsonb_build_object('permission',d.permission,'enabled',true))
  union
  select d.permission,false from private.staff_permission_reads() d
   where p_grants@>jsonb_build_array(jsonb_build_object('permission',d.read_permission,'enabled',false))
 ), written as (
  insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled)
  select private.new_id(p_ids,p_first+(row_number() over(order by l.code))::integer-1),p_org,p_center,p_person,l.code,l.enabled from linked l
  on conflict(org_id,center_id,person_id,permission) do update
   set enabled=excluded.enabled,version=core.permission_overrides.version+1
   where core.permission_overrides.enabled is distinct from excluded.enabled
  returning permission,enabled
 )
 select coalesce(jsonb_agg(jsonb_build_object('permission',w.permission,'enabled',w.enabled) order by w.permission),'[]'::jsonb)
 into changed from written w;
 return changed;
end$$;

-- Only the first staff assignment in a center uses the defaults. Reassigned
-- staff and any choice a manager already stored stay as they are.
create function private.apply_default_staff_permissions(p_org uuid,p_center uuid,p_person uuid,p_assignment uuid,p_ids uuid[],p_first integer) returns void
language sql security invoker set search_path='' as $$
 insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled)
 select private.new_id(p_ids,p_first+c.position::integer-1),p_org,p_center,p_person,c.code,true
 from unnest(private.default_staff_permissions()) with ordinality c(code,position)
 where not exists(select 1 from core.role_assignments a where a.org_id=p_org and a.scope_center_id=p_center
   and a.person_id=p_person and a.role='staff' and a.id<>p_assignment)
 on conflict(org_id,center_id,person_id,permission) do nothing
$$;

create function private.new_staff_permissions(p_org uuid,p_center uuid,p_person uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('default_permissions',jsonb_agg(o.permission order by o.permission))
 from core.permission_overrides o where o.org_id=p_org and o.center_id=p_center and o.person_id=p_person
  and o.enabled and o.version=1 and o.created_at=transaction_timestamp()
 having count(*)>0
$$;

create or replace function private.center_manager_permissions() returns text[]
language sql immutable security invoker set search_path='' as $$
 select array['center.manage','policy.manage','person.read','person.manage','person.activate','invite.student',
  'schedule.read','schedule.manage','request.write','request.resolve','reservation.write','reservation.capacity_override',
  'attendance.draft','attendance.close','attendance.correct','attendance.block','product.read','product.manage','sale.write',
  'entitlement.correct','finance.read','finance.collect','finance.refund','earnings.read','earnings.manage',
  'crm.read','crm.daily','crm.manage','report.read','report.export','import.execute',
  'event.manage','event.register','event.attendance','event.close','document.manage']
$$;

create or replace function private.center_permissions(org uuid,person uuid,center uuid) returns text[]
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
  union
  select distinct d.read_permission from authority a cross join private.staff_permission_reads() d
  where a.staff and private.staff_read_grant(org,person,center,d.read_permission)
 ), effective as(
  select g.code from granted g
  union
  select 'event.register' from granted g where g.code='reservation.write'
 )
 select coalesce(array_agg(e.code order by e.code),'{}'::text[]) from effective e
$$;

create or replace function private.schedule_staff(org uuid,actor uuid,center uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select private.staff_read_grant(org,actor,center,'schedule.read')
$$;

create or replace function private.catalog_center_access(org uuid,actor uuid,center uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select private.center_accessible(org,center) and (
 private.is_org_reader(org,actor) or private.is_manager(org,actor,center)
 or private.staff_read_grant(org,actor,center,'product.read')
 or exists(select 1 from private.person_center_relationships c where c.org_id=org and c.center_id=center and c.person_id=actor and c.kind='student' and c.state='active'))
$$;

-- Staff with the program read see every announced event, not its participants or drafts.
create function private.staff_event_readable(org uuid,actor uuid,center uuid,event_state text) returns boolean
language sql stable security invoker set search_path='' as $$
 select $4<>'draft' and private.schedule_staff($1,$2,$3)
$$;

revoke all on function private.staff_only_permissions(),private.default_staff_permissions(),private.staff_permission_reads(),
 private.staff_read_grant(uuid,uuid,uuid,text),private.team_permission_applies(text,boolean,boolean,boolean),
 private.apply_linked_staff_permissions(uuid,uuid,uuid,jsonb,uuid[],integer),private.apply_default_staff_permissions(uuid,uuid,uuid,uuid,uuid[],integer),
 private.new_staff_permissions(uuid,uuid,uuid),private.staff_event_readable(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function private.staff_only_permissions(),private.default_staff_permissions(),private.staff_permission_reads(),
 private.staff_read_grant(uuid,uuid,uuid,text),private.team_permission_applies(text,boolean,boolean,boolean),
 private.apply_linked_staff_permissions(uuid,uuid,uuid,jsonb,uuid[],integer),private.apply_default_staff_permissions(uuid,uuid,uuid,uuid,uuid[],integer),
 private.new_staff_permissions(uuid,uuid,uuid),private.staff_event_readable(uuid,uuid,uuid,text) to service_role;

do $patch$
declare change record;target regprocedure;body text;
begin
 for change in select * from (values
  ('person_operational_access',
   $a$private.staff_grant(org,actor,center,'person.manage')
  or private.staff_grant(org,actor,center,'reservation.write') or private.staff_grant(org,actor,center,'finance.collect')$a$,
   $b$private.staff_read_grant(org,actor,center,'person.read')$b$),
  ('people_list_read',
   $a$private.staff_grant(org,person,center,'person.manage')
  or private.staff_grant(org,person,center,'reservation.write') or private.staff_grant(org,person,center,'finance.collect')$a$,
   $b$private.staff_read_grant(org,person,center,'person.read')$b$),
  ('permission_management_page',
   $a$permission_code='reservation.capacity_override' and not target_staff$a$,
   $b$permission_code=any(private.staff_only_permissions()) and not target_staff$b$),
  ('staff_revoke_impact',
   $a$     else private.staff_grant($1,$3,$2,p.code)$a$,
   $b$     when 'person.read' then private.staff_read_grant($1,$3,$2,p.code)
     when 'schedule.read' then private.staff_read_grant($1,$3,$2,p.code)
     when 'crm.read' then private.staff_read_grant($1,$3,$2,p.code)
     when 'product.read' then private.staff_read_grant($1,$3,$2,p.code)
     else private.staff_grant($1,$3,$2,p.code)$b$),
  ('center_manager_revoke_impact',
   $a$     when 'finance.read' then not org_reader$a$,
   $b$     when 'person.read' then not org_reader and not private.staff_read_grant(a.org_id,a.person_id,a.scope_center_id,p.code)
     when 'schedule.read' then not org_reader and not private.staff_read_grant(a.org_id,a.person_id,a.scope_center_id,p.code)
     when 'finance.read' then not org_reader$b$),
  ('event_directory_scope',
   $a$private.is_manager(org,actor,e.center_id) or e.published$a$,
   $b$private.is_manager(org,actor,e.center_id) or private.staff_event_readable(org,actor,e.center_id,e.state) or e.published$b$),
  ('execute_operation',
   $a$private.is_manager(org,person,e.center_id) or e.published or exists$a$,
   $b$private.is_manager(org,person,e.center_id) or private.staff_event_readable(org,person,e.center_id,e.state) or e.published or exists$b$),
  ('execute_operation',
   $a$not private.event_assignee(org,person,e.id) and not e.published and$a$,
   $b$not private.event_assignee(org,person,e.id) and not private.staff_event_readable(org,person,e.center_id,e.state) and not e.published and$b$),
  ('execute_people_operation',
   $a$  perform private.apply_team_invitation_roles(inv,record_id);
$a$,
   $b$  perform private.apply_team_invitation_roles(inv,record_id);
  select p.assignment_id into selected from private.pending_team_invitation_roles p where p.invitation_id=inv.id and p.role='staff';
  if found then
   perform private.apply_default_staff_permissions(org,inv.center_id,inv.person_id,selected,p_ids,idx);
   audit_delta:=private.new_staff_permissions(org,inv.center_id,inv.person_id);
  end if;
$b$),
  ('execute_people_operation',
   $a$values(record_id,org,target,role_name,center,'active',linked);
$a$,
   $b$values(record_id,org,target,role_name,center,'active',linked);
   if role_name='staff' then
    perform private.apply_default_staff_permissions(org,center,target,record_id,p_ids,idx);
    audit_delta:=private.new_staff_permissions(org,center,target);
   end if;
$b$),
  ('execute_people_operation',
   $a$  if r?'grants' then record_id:=target;subject:='people';audit_delta:=jsonb_build_object('grants',terms);
  else subject:='permission_overrides';end if;
$a$,
   $b$  if r?'grants' then record_id:=target;subject:='people';audit_delta:=jsonb_build_object('grants',terms);
  else subject:='permission_overrides';end if;
  terms:=private.apply_linked_staff_permissions(org,center,target,terms,p_ids,idx);
  if terms<>'[]'::jsonb then audit_delta:=coalesce(audit_delta,'{}'::jsonb)||jsonb_build_object('linked_grants',terms);end if;
$b$)
 ) v(name,anchor,replacement) loop
  select p.oid::regprocedure into strict target from pg_proc p where p.pronamespace='private'::regnamespace and p.proname=change.name;
  body:=pg_get_functiondef(target);
  if cardinality(string_to_array(body,change.anchor))<>2 then raise exception 'Staff permission anchor drift: %',change.name;end if;
  execute replace(body,change.anchor,change.replacement);
 end loop;
end$patch$;

notify pgrst,'reload schema';
commit;
