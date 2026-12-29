CREATE OR REPLACE FUNCTION private.p07_revoke(op text, r jsonb, org uuid, center uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare target jsonb;target_id uuid;ver bigint;pid uuid;
begin
 target:=private.p07_revoke_access(op,r,org,center,actor);target_id:=(target->>'id')::uuid;
 if (target->>'version')::bigint is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 if op='account_access_revoke_v1' then
  if target->>'state'<>'pending' or exists(select 1 from core.invitations x where x.org_id=org and x.id=target_id and x.expires_at<=clock_timestamp()) then perform private.fail('INVITATION_UNAVAILABLE');end if;
  update core.invitations x set state='revoked',version=x.version+1 where x.org_id=org and x.id=target_id returning x.version into ver;
 else
  if target->>'state'<>'active' then perform private.fail('ACCOUNT_LINK_REQUIRED');end if;
  select x.person_id into pid from core.account_links x where x.org_id=org and x.id=target_id;
  if exists(select 1 from core.organizations x where x.id=org and x.owner_person_id=pid) then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
  update core.account_links x set state='revoked',version=x.version+1 where x.org_id=org and x.id=target_id returning x.version into ver;
  update core.role_assignments x set state=case when x.role='instructor' then 'active' else 'inactive' end,
   account_link_id=case when x.role='instructor' then null else x.account_link_id end,version=x.version+1
   where x.org_id=org and x.account_link_id=target_id and x.state='active';
  -- Person-based grants must never revive when a new account link is accepted.
  update core.permission_overrides x set enabled=false,version=x.version+1 where x.org_id=org and x.person_id=pid and x.enabled;
  update private.settlement_grants x set granted=false,version=x.version+1 where x.org_id=org and x.person_id=pid and x.granted;
 end if;
 return jsonb_build_object('primary_id',target_id,'version',ver,'subject',target->'type');
end$function$;
