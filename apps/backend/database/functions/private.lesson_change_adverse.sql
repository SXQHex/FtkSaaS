CREATE OR REPLACE FUNCTION private.lesson_change_adverse(org uuid, center uuid, target uuid, discipline uuid, change jsonb, change_center uuid DEFAULT NULL::uuid, reservation uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare l jsonb:=private.lesson_limits(org,center,target,discipline);old_lim bigint;new_lim bigint;used bigint;p core.policy_versions;
begin
 if change->>'kind'='policy' and change_center is null and not coalesce((change->>'mandatory')::bool,false) then
  select * into p from private.policy_at(org,center,change->>'key',(change->>'effective_at')::timestamptz);
  if p.scope_center_id is not null then return false;end if;
 end if;
 old_lim:=(l->>'effective_limit')::bigint;used:=(l->>'reserved_deficit')::bigint+(l->>'consumed_deficit')::bigint;
 if change->>'kind'='negative_limit' then new_lim:=(change->>'allowed_negative_credits')::bigint;
 elsif change->>'key'='negative_default' then new_lim:=coalesce((l->>'override')::bigint,(change#>>'{value,value}')::bigint);
 elsif change->>'key'='negative_upper' then new_lim:=least(coalesce((l->>'override')::bigint,(l->>'default_limit')::bigint),(change#>>'{value,value}')::bigint);
 elsif change->>'key'='debt_participation' then
  select * into p from private.policy_at(org,center,'debt_participation',clock_timestamp());
  return coalesce((change#>>'{value,value}')::bool,false) and not coalesce((p.value->>'value')::bool,false)
  and exists(select 1 from core.debts d where d.org_id=org and private.p07_same_person(org,d.person_id,target) and private.debt_remaining(org,d.id)>0);
 else return false;end if;
 if change->>'key' is distinct from 'negative_upper' and l->>'upper_limit' is not null then new_lim:=least(new_lim,(l->>'upper_limit')::bigint);end if;
 return old_lim is not null and new_lim<old_lim and used>new_lim and (used<=old_lim or (reservation is not null and private.lesson_protected(org,reservation,'credit_limit_exceeded')));
end$function$;
