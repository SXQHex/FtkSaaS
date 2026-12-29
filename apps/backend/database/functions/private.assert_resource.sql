CREATE OR REPLACE FUNCTION private.assert_resource(org uuid, center uuid, kind text, resource uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if kind='room' then
  if not exists(select 1 from core.rooms x where x.org_id=org and x.center_id=center and x.id=resource) then perform private.fail('NOT_FOUND');end if;
 elsif kind='person' then
  if not exists(select 1 from core.people x where x.org_id=org and x.id=resource and x.state='active') or not exists(select 1 from private.person_center_relationships x where x.org_id=org and x.center_id=center and x.person_id=resource and x.state='active') then perform private.fail('NOT_FOUND');end if;
 else perform private.fail('VALIDATION_FAILED');end if;
end$function$;
