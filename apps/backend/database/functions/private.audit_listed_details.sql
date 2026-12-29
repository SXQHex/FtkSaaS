CREATE OR REPLACE FUNCTION private.audit_listed_details(p_org uuid, p_id uuid, p_action text, p_subject uuid, p_known jsonb, p_finance boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET plan_cache_mode TO 'auto'
AS $function$
declare details jsonb;outcome jsonb;
begin
 -- An account event carries no value, only how many sessions it closed.
 if p_action not like '%\_v1' then
  return '{"diff":null,"amount":null,"effects":null,"job_result":null,"contains_personal_data":null}'::jsonb||jsonb_build_object('affected_session_count',
   (select e.affected_count from private.account_security_events e where e.id=p_id and e.action in ('session_revoked','other_sessions_revoked')));
 end if;
 if p_action='account_profile_update_v1' or p_action like 'calendar\_link\_%' then
  return jsonb_build_object('diff',nullif(p_known,'null'),'amount',null,'effects',null,'job_result',null,'contains_personal_data',null,'affected_session_count',null);
 end if;
 details:=private.audit_event_details(p_org,p_id,p_known,p_finance);
 outcome:=private.audit_job_outcome(p_org,p_action,p_subject);
 if p_action='audit_center_export_v1' then
  -- The row names its center; the file and its row count belong to the job.
  select outcome||jsonb_build_object('job_result',case q.state when 'succeeded' then 'complete' when 'failed' then 'failed' end),
   case when q.state='succeeded' then details||jsonb_build_object('effects',jsonb_build_object('rows_exported',c.progress_count)) else details end into outcome,details
  from (select 1) one left join core.audit_events e on e.org_id=p_org and e.id=p_id left join private.p06_jobs c on c.org_id=p_org and c.job_id=(e.diff->>'job_id')::uuid
  left join core.outbox_jobs q on q.org_id=p_org and q.id=c.job_id;
 end if;
 -- An unfinished import has no counts yet.
 if p_action='import_apply_v1' and outcome->>'job_result' is null then details:=details||'{"effects":null}';end if;
 return details||outcome||'{"affected_session_count":null}';
end$function$;
