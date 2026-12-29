CREATE OR REPLACE FUNCTION private.lesson_impact_authorize(org uuid, center uuid, person uuid, change jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 if change->>'kind'='policy' then
  if center is null then if not private.is_org_reader(org,person) then perform private.fail('FORBIDDEN');end if;
  elsif not private.is_manager(org,person,center) and not private.is_org_reader(org,person) then perform private.fail('FORBIDDEN');end if;
 elsif change->>'kind'='negative_limit' then
  if change ? 'allowed_negative_credits' and not private.personal_negative_limits_enabled(org) then perform private.fail('FORBIDDEN');end if;
  if center is null or not private.is_manager(org,person,center) then perform private.fail('FORBIDDEN');end if;
  if not exists(select 1 from core.people p join private.person_center_relationships c on c.org_id=p.org_id and c.person_id=p.id where p.org_id=org and p.id=(change->>'person_id')::uuid and p.state='active' and c.center_id=center and c.state='active')
   or not exists(select 1 from core.center_disciplines d where d.org_id=org and d.center_id=center and d.discipline_id=(change->>'discipline_id')::uuid and d.state='active') then perform private.fail('NOT_FOUND');end if;
 elsif change->>'kind' in ('credit_adjust','entitlement_extend') then
  if center is null or not private.is_manager(org,person,center) then perform private.fail('FORBIDDEN');end if;
  if not exists(select 1 from core.sales s where s.org_id=org and s.center_id=center and s.id=(change->>'sale_id')::uuid) then perform private.fail('NOT_FOUND');end if;
 else perform private.fail('POLICY_NOT_CONFIGURED');end if;
end$function$;
