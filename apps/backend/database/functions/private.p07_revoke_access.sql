CREATE OR REPLACE FUNCTION private.p07_revoke_access(op text, r jsonb, org uuid, center uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare inv core.invitations;lnk core.account_links;c uuid;mode text;scopes uuid[];global_grant boolean;
begin
 if org is null or actor is null then perform private.fail('NOT_FOUND');end if;
 mode:=private.access_mode(org);
 if mode='bootstrap' then perform private.fail('SUBSCRIPTION_NOT_STARTED');end if;
 if mode='closed' then perform private.fail('SERVICE_UNAVAILABLE');end if;
 if op='account_access_revoke_v1' then
  select * into inv from core.invitations x where x.org_id=org and x.id=(r->>'invitation_id')::uuid;
  if not found then perform private.fail('NOT_FOUND');end if;
  if center is not null and center<>inv.center_id then perform private.fail('NOT_FOUND');end if;
  if not private.can_invite(org,actor,inv.center_id,inv.person_id) then perform private.fail('FORBIDDEN');end if;
  return jsonb_build_object('id',inv.id,'version',inv.version,'state',inv.state,'type','invitations');
 elsif op='account_link_remove_v1' then
  if mode='grace' then perform private.fail('BILLING_OPERATION_RESTRICTED');end if;
  select * into lnk from core.account_links x where x.org_id=org and x.id=(r->>'link_id')::uuid;
  if not found then perform private.fail('NOT_FOUND');end if;
  if center is not null and not private.is_manager(org,actor,center) then perform private.fail('FORBIDDEN');end if;
  global_grant:=exists(select 1 from core.role_assignments x where x.org_id=org and x.person_id=lnk.person_id and x.scope_center_id is null)
   or exists(select 1 from private.settlement_grants x where x.org_id=org and x.person_id=lnk.person_id and x.center_id is null);
  select array_agg(distinct s.center_id) into scopes from (
   select x.center_id from private.person_center_relationships x where x.org_id=org and x.person_id=lnk.person_id
   union select x.scope_center_id from core.role_assignments x where x.org_id=org and x.person_id=lnk.person_id and x.scope_center_id is not null
   union select x.center_id from core.permission_overrides x where x.org_id=org and x.person_id=lnk.person_id
   union select x.center_id from private.settlement_grants x where x.org_id=org and x.person_id=lnk.person_id and x.center_id is not null
   union select x.id from core.centers x where x.org_id=org and global_grant
  ) s;
  foreach c in array coalesce(scopes,'{}'::uuid[]) loop
   if not private.is_manager(org,actor,c) then perform private.fail('FORBIDDEN');end if;
  end loop;
  if coalesce(cardinality(scopes),0)=0 and center is null and not exists(select 1 from core.centers x where x.org_id=org and private.is_manager(org,actor,x.id)) then perform private.fail('FORBIDDEN');end if;
  return jsonb_build_object('id',lnk.id,'version',lnk.version,'state',lnk.state,'type','account_links');
 end if;
 perform private.fail('FORBIDDEN');
end$function$;
