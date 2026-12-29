CREATE OR REPLACE FUNCTION private.p06_report_retry_source(job uuid, org uuid, center uuid, actor uuid, account uuid)
 RETURNS private.p06_jobs
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare source private.p06_jobs;queue_state text;
begin
 select p.* into source from private.p06_jobs p
 where p.job_id=job and p.org_id=org and p.operation='report_build_v1' and (p.account_id=account
   or p.center_id is not null and (private.is_manager(org,actor,p.center_id) or private.is_org_reader(org,actor)))
  and (center is null or p.center_id=center);
 if not found then perform private.fail('NOT_FOUND');end if;
 perform private.p06_report_scope(source.request,org,source.center_id,actor,true);
 select q.state into queue_state
 from core.report_jobs j join core.outbox_jobs q on q.org_id=j.org_id and q.id=j.id
 where j.org_id=org and j.id=job and j.requester_account_id=source.account_id and q.kind='p06.report';
 if not found then perform private.fail('NOT_FOUND');end if;
 if queue_state in ('pending','running','retry_wait') then
  perform private.fail('OPERATION_IN_PROGRESS');
 end if;
 if queue_state<>'failed'
  or (source.center_id is null and private.work_export_kind(source.request) is null and coalesce(jsonb_array_length(source.request#>'{filters,center_ids}'),0)=0) then
  perform private.fail('VERSION_CONFLICT');
 end if;
 return source;
end$function$;
