CREATE OR REPLACE FUNCTION private.p06_job_authorize(j private.p06_jobs)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare actor uuid;
begin
 if not exists(select 1 from core.accounts a join auth.users u on u.id=a.auth_user_id where a.id=j.account_id and a.state='active' and u.deleted_at is null and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<clock_timestamp())) then perform private.fail('FORBIDDEN');end if;
 actor:=private.person_for(j.org_id,j.account_id);if actor is null or actor is distinct from j.person_id then perform private.fail('FORBIDDEN');end if;
 if private.access_mode(j.org_id) not in ('normal','grace') then perform private.fail('SERVICE_UNAVAILABLE');end if;
 if j.operation='report_build_v1' then perform private.p06_report_scope(j.request,j.org_id,j.center_id,actor,true);else if j.request#>>'{mapping,kind}'='crm_applications' then perform private.crm_import_access(j.org_id,j.center_id,actor);else perform private.p06_import_access(j.org_id,j.center_id,actor);end if;end if;
end$function$;
