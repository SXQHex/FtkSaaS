begin;

-- Expand only the already-authorized page and only from its exact invitation IDs.
create function private.pending_invitation_roles_page(data jsonb, p_org uuid, p_center uuid, p_actor uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 items jsonb;
 read_at timestamptz:=clock_timestamp();
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;
 if not private.is_manager(p_org,p_actor,p_center) then perform private.fail('FORBIDDEN');end if;

 select coalesce(jsonb_agg(item||jsonb_build_object('pending_team_roles',coalesce((
  select jsonb_agg(jsonb_build_object('assignment_id',planned.assignment_id,'role',planned.role,'state','pending')
   order by planned.role)
  from core.invitations i
  join core.people p on p.org_id=i.org_id and p.id=i.person_id and p.state='active' and p.merged_into_id is null
  join private.pending_team_invitation_roles planned on planned.invitation_id=i.id
  where i.id=(item#>>'{entity,id}')::uuid and i.org_id=p_org and i.center_id=p_center
   and i.state='pending' and i.expires_at>read_at
   and not exists(select 1 from core.account_links l where l.org_id=i.org_id and l.person_id=i.person_id and l.state='active')
 ),'[]'::jsonb)) order by position),'[]'::jsonb)
 into items from jsonb_array_elements(data->'items') with ordinality a(item,position);
 return jsonb_set(data,'{items}',items);
end$$;

revoke all on function private.pending_invitation_roles_page(jsonb,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.pending_invitation_roles_page(jsonb,uuid,uuid,uuid) to service_role;

do $patch$
declare
 body text:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 anchor text:=$old$   terms:=private.p07_revoke_management(r,org,center,person);$old$;
begin
 if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Pending invitation roles projection anchor drift';end if;
 execute replace(body,anchor,anchor||$new$
   if r->>'operation'='account_access_revoke_v1' and r#>'{selector,key,include_pending_team_roles}'='true'::jsonb then
    terms:=jsonb_set(terms,'{data}',private.pending_invitation_roles_page(terms->'data',org,center,person));
   end if;$new$);
end$patch$;

commit;
