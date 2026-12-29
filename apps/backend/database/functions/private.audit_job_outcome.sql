CREATE OR REPLACE FUNCTION private.audit_job_outcome(p_org uuid, p_action text, p_subject uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare queue_state text;job private.p06_jobs;applied bigint;excluded bigint;outcome text;
begin
 if p_action='audit_center_export_v1' then return '{"job_result":null,"contains_personal_data":true}';end if;
 if p_action not in ('import_apply_v1','report_export_start_v1','organization_export_start_v1','report_build_v1') then return '{"job_result":null,"contains_personal_data":null}';end if;
 select * into job from private.p06_jobs c where c.org_id=p_org and c.job_id=p_subject;
 select q.state into queue_state from core.outbox_jobs q where q.org_id=p_org and q.id=p_subject;
 if p_action in ('report_export_start_v1','organization_export_start_v1','report_build_v1') then
  return jsonb_build_object('job_result',case queue_state when 'succeeded' then 'complete' when 'failed' then 'failed' end,
   'contains_personal_data',private.report_export_personal(job.request));
 end if;
 if queue_state in ('succeeded','failed') and job.phase='apply' then
  select count(*) filter(where x.state='applied'),count(*) filter(where x.state<>'applied') into applied,excluded
  from core.import_rows x where x.org_id=p_org and x.job_id=p_subject;
  outcome:=case when applied=0 and (excluded>0 or queue_state='failed') then 'not_applied' when excluded>0 then 'partial' else 'complete' end;
 end if;
 return jsonb_build_object('job_result',outcome,'contains_personal_data',null);
end$function$;
