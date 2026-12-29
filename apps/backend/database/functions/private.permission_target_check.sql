CREATE OR REPLACE FUNCTION private.permission_target_check(org uuid, center uuid, target uuid, permission text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if not private.has_role(org,target,'staff',center) and not private.has_role(org,target,'instructor',center) and not (permission='sale.discount' and private.is_manager(org,target,center)) then perform private.fail('ACCOUNT_LINK_REQUIRED');end if;
  if permission=any(private.staff_only_permissions()) and not private.has_role(org,target,'staff',center) then perform private.fail('FORBIDDEN');end if;
  if (permission)<>all(private.settable_team_permissions()) or (permission='sale.discount' and not private.is_manager(org,target,center)) then perform private.fail('FORBIDDEN');end if;
end $function$;
