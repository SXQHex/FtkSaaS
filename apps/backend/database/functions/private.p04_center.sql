CREATE OR REPLACE FUNCTION private.p04_center(op text, r jsonb, org uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare actual uuid;c uuid:=(r->>'center_id')::uuid;
begin
 if op='crm_activity_save_v1' and r->>'person_id' is not null then if c is null then perform private.fail('VALIDATION_FAILED');end if;return c;end if;
 if op='crm_activity_save_v1' and r->>'directory'='followups' then return c;end if;
 if op in ('lead_save_v1','leads_list_v1','crm_followup_list_v1') and r->>'lead_id' is null then return c;end if;
 if op='public_application_review_v1' then
  if r->>'application_id' is null then return c;end if;
  select a.center_id into actual from core.public_applications a where a.org_id=org and a.id=(r->>'application_id')::uuid;
  if not found or (c is not null and c is distinct from actual) then perform private.fail('NOT_FOUND');end if;return actual;
 end if;
 if op='trial_registration_confirm_v1' then select center_id into actual from core.trial_offers where org_id=org and id=(r->>'offer_id')::uuid;
 elsif op='public_application_review_v1' then select center_id into actual from core.public_applications where org_id=org and id=(r->>'application_id')::uuid;
 elsif op='publication_set_v1' then
  if (r->>'session_id' is null)=(r->>'event_id' is null) then perform private.fail('VALIDATION_FAILED');end if;
  if r->>'session_id' is not null then select center_id into actual from core.sessions where org_id=org and id=(r->>'session_id')::uuid;
  else select center_id into actual from core.events where org_id=org and id=(r->>'event_id')::uuid;end if;
 else select center_id into actual from core.leads where org_id=org and id=(r->>'lead_id')::uuid;end if;
 if actual is null or (c is not null and c<>actual) then perform private.fail('NOT_FOUND');end if;
 return actual;
end$function$;
