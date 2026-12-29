CREATE OR REPLACE FUNCTION private.notification_channel_guard(r jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 if r->>'channel'='email' then
  if (r->>'purpose' not in ('transactional','reminder') or (r->>'purpose'='reminder' and not private.reminder_email_ready((r->>'org_id')::uuid))) or not private.transactional_email_ready((r->>'org_id')::uuid) then perform private.fail('SERVICE_UNAVAILABLE');end if;
 elsif not private.notification_channel_ready(r->>'channel') then perform private.fail('SERVICE_UNAVAILABLE');end if;
end$function$;
