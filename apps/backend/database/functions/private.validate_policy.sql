CREATE OR REPLACE FUNCTION private.validate_policy(k text, v jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare expected text;
begin
 if k='attendance_window' then
  if v->>'kind' is distinct from 'attendance_window' or (v->>'opens_minutes_before')::numeric is null
   or (v->>'closes_minutes_after')::numeric is null
   or (v->>'opens_minutes_before')::numeric not between 0 and 525600
   or (v->>'closes_minutes_after')::numeric not between 0 and 525600
   or (v->>'opens_minutes_before')::numeric<>trunc((v->>'opens_minutes_before')::numeric)
   or (v->>'closes_minutes_after')::numeric<>trunc((v->>'closes_minutes_after')::numeric)
   then perform private.fail('VALIDATION_FAILED');end if;
  return;
 end if;

 if k='sale_discount_percent_upper' then
  if v->>'kind' is distinct from 'integer' or v->>'value' is null or (v->>'value')::numeric<>trunc((v->>'value')::numeric) or (v->>'value')::numeric not between 0 and 100 then perform private.fail('VALIDATION_FAILED');end if;
  return;
 end if;
 expected:=case
 when k in ('student_cancel_private','student_cancel_group') then 'cancellation'
 when k in ('reservation_window','request_window') then 'window'
 when k in ('debt_booking','debt_participation','freeze_default') then 'boolean'
 when k='participation_block_credit' then 'blocked_credit'
 when k='negative_valuation' then 'valuation'
 when k='mandatory_document' then 'documents'
 when k in ('negative_default','negative_upper','waitlist_offer_minutes','class_reminder_hours','entitlement_reminder_days','trial_repeat_limit','inactive_student_days','sensitive_money_upper','sensitive_credit_upper') then 'integer' end;
 if expected is null or v->>'kind' is distinct from expected then perform private.fail('VALIDATION_FAILED');end if;
 if k='waitlist_offer_minutes' and (coalesce((v->>'value')::numeric,0) not between 1 and 2147483647
   or (v->>'value')::numeric <> trunc((v->>'value')::numeric)) then perform private.fail('VALIDATION_FAILED');end if;
 if expected='window' and coalesce((v->>'closed')::boolean,false) is distinct from
    ((v->>'opens_minutes_before')::bigint=(v->>'closes_minutes_before')::bigint) then perform private.fail('VALIDATION_FAILED');end if;
 if expected='window' and (v->>'opens_minutes_before')::bigint<(v->>'closes_minutes_before')::bigint then perform private.fail('VALIDATION_FAILED');end if;
end$function$;
