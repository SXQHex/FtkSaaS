CREATE OR REPLACE FUNCTION private.crm_application_access(r jsonb, org uuid, c uuid, actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 if private.is_org_reader(org,actor) then return;end if;
 if c is null then perform private.fail('FORBIDDEN');end if;
 perform private.assert_center(org,c);
 if private.is_manager(org,actor,c) then return;end if;
 if r->>'action' is null and private.staff_read_grant(org,actor,c,'crm.read') then return;end if;
 perform private.fail('FORBIDDEN');
end$function$;
