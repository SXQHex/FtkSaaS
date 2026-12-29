CREATE OR REPLACE FUNCTION private.reminder_email_not_before(n core.notifications)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare settings jsonb;ctx jsonb;quiet timestamptz;
begin
 if n.kind not in ('reminder','automation_email') then return clock_timestamp();end if;
 ctx:=private.transactional_email_context(n);if ctx is null then return null;end if;
 settings:=private.reminder_email_user_settings(n.org_id,n.recipient_person_id);
 if n.kind='automation_email' then return private.reminder_quiet_until(settings,clock_timestamp());end if;
 quiet:=private.reminder_quiet_until(settings,greatest(clock_timestamp(),(ctx->>'due_at')::timestamptz));
 if quiet is null or quiet>=(ctx->>'expires_at')::timestamptz then return null;end if;return quiet;
end$function$;
