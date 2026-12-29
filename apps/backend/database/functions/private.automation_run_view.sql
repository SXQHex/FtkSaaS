CREATE OR REPLACE FUNCTION private.automation_run_view(r private.automation_job_runs)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('run_id',r.id,'automation_id',r.automation_id,'automation_name',a.name,
  'initiator_kind',case when r.kind='manual' then 'manual' else 'automation' end,'initiator_person_id',r.initiator_person_id,
  -- The surviving profile's name, so a later merge still shows one person.
  'initiator_display_name',case when r.initiator_person_id is not null then (select p.display_name from core.people p where p.org_id=r.org_id and p.id=private.p07_person_root(r.org_id,r.initiator_person_id)) end,
  'center_id',r.center_id,'automation_version',r.automation_version,'created_at',r.created_at,'target_count',r.target_count,
  'state',case when s.in_progress>0 then 'in_progress' when s.succeeded=s.total then 'succeeded' when s.cancelled=s.total then 'cancelled' when s.succeeded>0 then 'partial' else 'failed' end,
  'job_count',s.total,'succeeded_count',s.succeeded,'failed_count',s.failed,'cancelled_count',s.cancelled,'in_progress_count',s.in_progress,'retry_available_count',s.retry,
  'action_kind',case when a.version=r.automation_version then a.action->>'kind' else s.action_kind end,'failure_reasons',s.reasons,'email_accepted_count',s.accepted,'email_delivered_count',s.delivered)
 from core.automations a cross join lateral (
  select count(*) total,count(*) filter (where z.i->>'state'='succeeded') succeeded,count(*) filter (where z.i->>'state'='failed') failed,
   count(*) filter (where z.i->>'state'='cancelled') cancelled,count(*) filter (where z.i->>'state' in ('pending','running','retry_wait')) in_progress,
   count(*) filter (where (z.i->>'retry_available')::boolean) retry,
   min(case z.i#>>'{result_reference,type}' when 'crm_activities' then 'create_followup' when 'notifications' then 'send_reminder' end) action_kind,
   (select coalesce(jsonb_agg(jsonb_build_object('code',nullif(f.code,''),'count',f.n) order by f.n desc,f.code),'[]') from (select g.code,count(*) n from unnest(array_agg(coalesce(z.i->>'safe_error_code','')) filter (where z.i->>'state' in ('failed','cancelled'))) g(code) group by g.code) f) reasons,count(*) filter (where z.i#>>'{email_job,state}'='succeeded') accepted,
   count(*) filter (where z.i#>>'{email_job,email_delivery,state}'='delivered') delivered
  from (select private.automation_job_item(c,j,a,x) i from private.p05_jobs c join core.outbox_jobs j on j.org_id=c.org_id and j.id=c.job_id
   join private.p05_configuration_scopes x on x.org_id=a.org_id and x.entity_id=a.id
   where c.org_id=r.org_id and c.run_id=r.id offset 0) z) s
 where a.org_id=r.org_id and a.id=r.automation_id
$function$;
