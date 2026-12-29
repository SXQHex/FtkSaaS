CREATE OR REPLACE FUNCTION private.p05_person_activity_access(org uuid, center uuid, actor uuid, r jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 perform private.require_feature(org,'F23');
 if center is null or r->>'lead_id' is not null then perform private.fail('VALIDATION_FAILED');end if;
 if not private.is_manager(org,actor,center) then perform private.fail('FORBIDDEN');end if;
 if not exists(select 1 from core.people p join private.person_center_relationships x on x.org_id=p.org_id and x.person_id=p.id where p.org_id=org and p.id=(r->>'person_id')::uuid and p.state='active' and x.center_id=center and x.state='active') then perform private.fail('NOT_FOUND');end if;
end$function$;
