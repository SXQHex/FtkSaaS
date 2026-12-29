CREATE OR REPLACE FUNCTION private.require_feature(org uuid, feature text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 if private.current_plan_name(org)='starter' then
  if feature='F21' then return;end if;
  if feature in ('F05','F12','F17','F18','F20','F21','F22','F23','F24','F27','F29') then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
  if feature in ('F11','F13','F16','F25') then return;end if;
 end if;
 if not exists(select 1 from core.saas_subscriptions s join core.saas_plan_versions p on p.id=s.plan_version_id where s.org_id=org and feature=any(p.features) and s.id=(select id from core.saas_subscriptions where org_id=org order by created_at desc,id desc limit 1)) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
end$function$;
