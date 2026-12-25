-- The organization's Owner manages every center without a separate assignment.
-- Settlement keeps its own explicit grant chain and still needs a manager role.
begin;

create function private.is_center_owner(org uuid,person uuid,center uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select exists(
  select 1 from core.organizations o
  join core.centers c on c.org_id=o.id and c.id=$3
  join core.account_links l on l.org_id=o.id and l.person_id=o.owner_person_id
   and l.state='active' and l.verified_at is not null
  where o.id=$1 and o.owner_person_id=$2
 )
$$;
revoke all on function private.is_center_owner(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.is_center_owner(uuid,uuid,uuid) to service_role;

create or replace function private.is_manager(org uuid,person uuid,center uuid) returns boolean
language sql stable set search_path='' as $$
 select private.has_role(org,person,'center_manager',center) or private.is_center_owner(org,person,center)
$$;

do $patch$
declare b text;a text;
begin
 -- A second factor required from center managers also covers the Owner's center work.
 b:=pg_get_functiondef('private.organization_security_assert(text,jsonb,uuid,uuid,uuid,uuid,jsonb)'::regprocedure);
 a:=$a$(x='owner' and exists($a$;
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Owner second factor anchor drift';end if;
 execute replace(b,a,$a$(x in ('owner','center_manager') and exists($a$);

 -- Settlement authority is granted only to a person holding the manager role.
 b:=pg_get_functiondef('private.settlement_admin(uuid,uuid,text,jsonb)'::regprocedure);
 a:=$a$if not private.is_manager(org,target,(r->>'center_id')::uuid) then$a$;
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Settlement grant target anchor drift';end if;
 execute replace(b,a,$a$if not private.has_role(org,target,'center_manager',(r->>'center_id')::uuid) then$a$);
 b:=pg_get_functiondef('private.settlement_dispatch(text,jsonb,uuid,uuid,uuid,uuid,uuid[])'::regprocedure);
 a:=$a$coalesce(g.granted,false) and private.is_manager(org,target,c.id)$a$;
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Settlement grant projection anchor drift';end if;
 execute replace(b,a,$a$coalesce(g.granted,false) and private.has_role(org,target,'center_manager',c.id)$a$);

 -- Dropping the Owner's own manager role takes nothing away from the Owner.
 b:=pg_get_functiondef('private.center_manager_revoke_impact(core.role_assignments)'::regprocedure);
 a:='select private.role_account_access_granted(a.org_id,a.id) as manages,';
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Manager revoke authority anchor drift';end if;
 b:=replace(b,a,$a$select private.role_account_access_granted(a.org_id,a.id)
    and not private.is_center_owner(a.org_id,a.person_id,a.scope_center_id) as manages,$a$);
 a:=$a$   coalesce(private.staff_grant(a.org_id,a.person_id,a.scope_center_id,'crm.daily'),false)
    and exists($a$;
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Manager revoke lead anchor drift';end if;
 execute replace(b,a,$a$   private.is_center_owner(a.org_id,a.person_id,a.scope_center_id)
    or coalesce(private.staff_grant(a.org_id,a.person_id,a.scope_center_id,'crm.daily'),false)
    and exists($a$);

 -- The Owner can take over open leads without holding a role row.
 b:=pg_get_functiondef('private.team_role_revoke_work(uuid,uuid,uuid,boolean)'::regprocedure);
 a:='and exists(select 1 from core.role_assignments r';
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Lead recipient anchor drift';end if;
 b:=replace(b,a,'and (private.is_center_owner($1,p.id,$2) or exists(select 1 from core.role_assignments r');
 a:='and private.role_account_access_granted($1,r.id))';
 if array_length(string_to_array(b,a),1)<>2 then raise exception 'Lead recipient access anchor drift';end if;
 execute replace(b,a,'and private.role_account_access_granted($1,r.id)))');
end$patch$;

notify pgrst,'reload schema';
commit;
