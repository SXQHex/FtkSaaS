CREATE OR REPLACE FUNCTION private.event_consumes(org uuid, center uuid, result text, terms jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare p jsonb;
begin
 if terms->>'package_usage'='eligibility_only' and result in ('attended','no_show','blocked') then return false;end if;
 if result='attended' then return true;end if;
 if result='no_show' then return terms#>>'{cancellation,no_show}'='consume';end if;
 if result<>'blocked' then perform private.fail('ATTENDANCE_INCOMPLETE');end if;
 select x.value into p from private.policy_at(org,center,'participation_block_credit',clock_timestamp()) x;
 if p is null or p->>'kind'<>'blocked_credit' then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 return p->>'effect'='consume';
end$function$;
