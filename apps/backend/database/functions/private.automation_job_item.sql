CREATE OR REPLACE FUNCTION private.automation_job_item(c private.p05_jobs, j core.outbox_jobs, a core.automations, x private.p05_configuration_scopes)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('id',j.id,'version',j.version,'center_id',c.center_id,'person_id',c.person_id,'state',j.state,'attempts',j.attempts,
  'next_attempt_at',j.next_attempt_at,'safe_error_code',c.safe_error_code,'result_reference',coalesce(c.domain_result,c.result#>'{data,result_reference}'),
  'retry_available',private.automation_job_retryable(c,j,a,x),
  'created_at',j.created_at,'automation_id',a.id,'automation_version',a.version,'automation_name',a.name,'configuration_creator_person_id',x.creator_person_id,
  'initiator_kind',case when r.kind='manual' then 'manual' else 'automation' end,'run_id',c.run_id,'initiator_person_id',r.initiator_person_id,
  'email_job',case when c.domain_result->>'type'='notifications' then private.transactional_email_status((c.domain_result->>'id')::uuid) end)
 from (values(1)) d(n) left join private.automation_job_runs r on r.org_id=c.org_id and r.id=c.run_id
$function$;
