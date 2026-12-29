CREATE OR REPLACE FUNCTION private.starter_schedule_write_guard(org uuid, rows_data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare d jsonb;ses uuid;
begin
 if private.current_plan_name(org) is distinct from 'starter' then return;end if;
 for d in select value from jsonb_array_elements(rows_data) loop
  if not coalesce((d->>'_touch')::boolean,true) then continue;end if;ses:=(d->>'id')::uuid; perform private.starter_schedule_guard(org,d);
  if exists(select 1 from core.sessions where org_id=org and id=ses) and (not private.starter_session_allowed(org,ses,false) or exists(select 1 from core.reservations q where q.org_id=org and q.session_id=ses and q.state='active' and not coalesce(private.starter_selected(org,'student',q.person_id),false))) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 end loop;
end$function$;
