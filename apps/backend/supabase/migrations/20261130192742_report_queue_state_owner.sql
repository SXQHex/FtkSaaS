begin;

-- The report row records the export and its publication. Worker transitions belong to the outbox.
-- Keep the publication marker and older report rows intact for archived evidence and restore.
comment on column core.report_jobs.state is 'Export publication marker or historical status. Live worker state and lease belong to core.outbox_jobs.';

do $migration$
declare
 source text:=pg_get_functiondef('private.p06_jobs_claim'::regproc);
 prior text;
begin
 prior:=$prior$ update core.report_jobs x set state='failed',version=x.version+1 from core.outbox_jobs j where j.id=x.id and x.org_id=org and j.state='failed' and x.state<>'failed';$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p06_worker_execute'::regproc);
 prior text;
begin
 prior:=$prior$ update core.report_jobs x set state=q.state,version=x.version+1 from core.outbox_jobs q where q.id=j.id and x.id=q.id;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_worker_execute definition';
 end if;
 source:=replace(source,prior,$updated$$updated$);
 execute source;
end $migration$;

CREATE OR REPLACE FUNCTION private.p06_report_retry_source(job uuid, org uuid, center uuid, actor uuid, account uuid)
 RETURNS private.p06_jobs
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare source private.p06_jobs;queue_state text;
begin
 select p.* into source from private.p06_jobs p
 where p.job_id=job and p.org_id=org and p.account_id=account and p.operation='report_build_v1'
  and (center is null or p.center_id=center);
 if not found then perform private.fail('NOT_FOUND');end if;
 perform private.p06_report_scope(source.request,org,source.center_id,actor,true);
 select q.state into queue_state
 from core.report_jobs j join core.outbox_jobs q on q.org_id=j.org_id and q.id=j.id
 where j.org_id=org and j.id=job and j.requester_account_id=account and q.kind='p06.report';
 if not found then perform private.fail('NOT_FOUND');end if;
 if queue_state in ('pending','running','retry_wait') then
  perform private.fail('OPERATION_IN_PROGRESS');
 end if;
 if queue_state<>'failed'
  or (source.center_id is null and coalesce(jsonb_array_length(source.request#>'{filters,center_ids}'),0)=0) then
  perform private.fail('VERSION_CONFLICT');
 end if;
 return source;
end$function$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p06_management'::regproc);
 prior text;
begin
 prior:=$prior$select jsonb_build_object('state',state,'version',version,'at',created_at) into data from core.report_jobs where org_id=org and id=c.job_id$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_management definition';
 end if;
 source:=replace(source,prior,$updated$select jsonb_build_object('state',q.state,'version',greatest(q.version,j.version),'at',j.created_at) into data
   from core.report_jobs j join core.outbox_jobs q on q.org_id=j.org_id and q.id=j.id and q.kind='p06.report'
   where j.org_id=org and j.id=c.job_id$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p06_report'::regproc);
 prior text;
begin
 prior:=$prior$if j.state<>'succeeded' or f.id is null then$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_report definition';
 end if;
 source:=replace(source,prior,$updated$if f.id is null or not exists(select 1 from core.outbox_jobs q
   where q.org_id=org and q.id=j.id and q.kind='p06.report' and q.state='succeeded') then$updated$);
 execute source;
end $migration$;

commit;
