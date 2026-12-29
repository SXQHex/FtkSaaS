CREATE OR REPLACE FUNCTION private.starter_basic_crm_request(op text, r jsonb, org uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare q jsonb:=r||coalesce(r#>'{selector,key}','{}'::jsonb);center uuid:=(r->>'center_id')::uuid;
begin
 if center is null then perform private.fail('VALIDATION_FAILED');end if;
 perform private.assert_center(org,center);
 if private.starter_scope_required(org) then perform private.fail_plan_limit('retained_resources');end if;
 if op='lead_save_v1' and r->>'operation' is null and q->>'source' not in ('manual','phone','whatsapp') then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 if op='crm_activity_save_v1' then
  -- Person-only student renewal/automation followups remain an advanced feature.
  if q->>'lead_id' is null then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
  if r->>'operation' is null and q->>'kind'='followup' and q->>'due_at' is null then perform private.fail('VALIDATION_FAILED');end if;
 end if;
end$function$;
