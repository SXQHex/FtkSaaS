CREATE OR REPLACE FUNCTION private.settlement_admin(org uuid, person uuid, op text, r jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare owner uuid;target uuid:=(r->>'person_id')::uuid;delegated boolean;
begin
 select owner_person_id into owner from core.organizations where id=org;
 delegated:=private.has_role(org,person,'org_manager') and exists(select 1 from private.settlement_grants g where g.org_id=org and g.person_id=person and g.center_id is null and g.granted);
 if op='settlement_delegation_set_v1' then
  if person<>owner then perform private.fail('FORBIDDEN');end if;
  if not private.has_role(org,target,'org_manager') then perform private.fail('NOT_FOUND');end if;
 elsif op='settlement_authority_set_v1' then
  if person<>owner and not delegated then perform private.fail('FORBIDDEN');end if;
  perform private.assert_center(org,(r->>'center_id')::uuid);
  if not private.has_role(org,target,'center_manager',(r->>'center_id')::uuid) then perform private.fail('NOT_FOUND');end if;
 else
  if not exists(select 1 from core.people p where p.org_id=org and p.id=target) then perform private.fail('NOT_FOUND');end if;
  if person<>owner and not delegated and not(person=target and exists(select 1 from core.role_assignments a where a.org_id=org and a.person_id=person and a.role='center_manager' and a.state='active')) then perform private.fail('FORBIDDEN');end if;
  if person<>owner and person<>target and not exists(select 1 from core.role_assignments a where a.org_id=org and a.person_id=target and a.role='center_manager' and a.state='active') then perform private.fail('FORBIDDEN');end if;
 end if;
end$function$;
