CREATE OR REPLACE FUNCTION private.apply_team_invitation_roles(inv core.invitations, link_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare planned record; grantor uuid;
begin
 for planned in
  select * from private.pending_team_invitation_roles p where p.invitation_id=inv.id order by p.role
 loop
  select private.person_for(inv.org_id,a.id) into grantor
   from core.accounts a where a.id=planned.assigned_by_account_id and a.state='active';
  if private.access_mode(inv.org_id) is distinct from 'normal'
   or not exists(select 1 from core.people p where p.org_id=inv.org_id and p.id=inv.person_id and p.state='active')
   or grantor is null
   or (planned.role='center_manager' and grantor is distinct from (select o.owner_person_id from core.organizations o where o.id=inv.org_id))
   or (planned.role<>'center_manager' and not private.is_manager(inv.org_id,grantor,inv.center_id))
  then perform private.fail('INVITATION_UNAVAILABLE');end if;
  if planned.role='staff' then perform private.require_feature(inv.org_id,'F05');end if;

  -- The explicit assignment may have selected an existing offline instructor.
  update core.role_assignments a set account_link_id=link_id,version=a.version+1
   where a.id=planned.assignment_id and a.org_id=inv.org_id and a.person_id=inv.person_id
    and a.scope_center_id=inv.center_id and a.role='instructor' and planned.role='instructor'
    and a.account_link_id is null and a.state='active';
  if not found then
   insert into core.role_assignments(id,org_id,person_id,role,scope_center_id,state,account_link_id)
   values(planned.assignment_id,inv.org_id,inv.person_id,planned.role,inv.center_id,'active',link_id)
   on conflict do nothing;
   if not found then perform private.fail('INVALID_STATE_TRANSITION');end if;
  end if;
  if planned.role='instructor' and planned.requested_classes is not null then
   perform private.invitation_classes_apply(inv,planned.requested_classes);
  end if;
 end loop;
end$function$;
