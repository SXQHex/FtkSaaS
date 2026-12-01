begin;

-- The FIFO key remains created_at/id; due time filters visits to future and terminal rows.
create index outbox_ready_at on core.outbox_jobs(org_id,(coalesce(next_attempt_at,'-infinity'::timestamptz)),created_at,id)
 where state in ('pending','retry_wait') and attempts<3;
create index outbox_running_lease on core.outbox_jobs(org_id,lease_until,id) where state='running';
create index privacy_jobs_ready_at on private.p07_privacy_jobs(org_id,next_attempt_at,id)
 where state in ('pending','retry_wait') and attempts<3;
create index privacy_jobs_running_lease on private.p07_privacy_jobs(org_id,lease_until,id) where state='running';

-- Repair interrupted historical work once. Subsequent exhausted leases update their own contexts atomically.
update private.p05_jobs c set safe_error_code='TEMPORARY_FAILURE' from core.outbox_jobs j
 where j.org_id=c.org_id and j.id=c.job_id and j.state='failed' and c.safe_error_code is null;
update private.p06_jobs c set safe_error_code='TEMPORARY_FAILURE' from core.outbox_jobs j
 where j.org_id=c.org_id and j.id=c.job_id and j.state='failed' and c.safe_error_code is null;
update core.import_jobs i set state='failed',version=i.version+1 from core.outbox_jobs j join private.p06_jobs c on c.org_id=j.org_id and c.job_id=j.id
 where j.state='failed' and c.operation='import_rows_process_v1' and i.org_id=j.org_id and i.id=j.id and i.state<>'failed';

do $migration$
declare
 source text:=pg_get_functiondef('private.p01_jobs_claim'::regproc);
 prior text;
begin
 prior:=$prior$declare $prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p01_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$declare claim_at timestamptz;$updated$);
 prior:=$prior$ for job in select j.* from core.outbox_jobs j join private.p01_jobs c on c.job_id=j.id and c.org_id=p_org where j.org_id=p_org and j.attempts<3 and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,clock_timestamp())<=clock_timestamp()) or (j.state='running' and j.lease_until<=clock_timestamp())) order by j.created_at,j.id limit p_limit for update of j skip locked loop$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p01_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ for job in select j.* from core.outbox_jobs j where j.org_id=p_org and exists(select 1 from private.p01_jobs c where c.org_id=j.org_id and c.job_id=j.id offset 0) and j.attempts<3
   and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,'-infinity'::timestamptz)<=claim_at)
    or (j.state='running' and j.lease_until<=claim_at))
   order by j.created_at,j.id limit p_limit for update of j skip locked loop$updated$);
 prior:=$prior$ -- Exhausted crashed leases$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p01_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ claim_at:=clock_timestamp();
 -- Exhausted crashed leases$updated$);
 prior:=$prior$j.lease_until<=clock_timestamp() and j.attempts>=3$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p01_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$j.lease_until<=claim_at and j.attempts>=3$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p05_jobs_claim'::regproc);
 prior text;
begin
 prior:=$prior$declare $prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p05_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$declare claim_at timestamptz;$updated$);
 prior:=$prior$ for j in select j.* from core.outbox_jobs j join private.p05_jobs c on c.job_id=j.id where c.org_id=org and j.attempts<3 and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,clock_timestamp())<=clock_timestamp()) or (j.state='running' and j.lease_until<=clock_timestamp())) order by j.created_at,j.id limit lim for update of j skip locked loop$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p05_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ for j in select j.* from core.outbox_jobs j where j.org_id=org and exists(select 1 from private.p05_jobs c where c.org_id=j.org_id and c.job_id=j.id offset 0) and j.attempts<3
   and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,'-infinity'::timestamptz)<=claim_at)
    or (j.state='running' and j.lease_until<=claim_at))
   order by j.created_at,j.id limit lim for update of j skip locked loop$updated$);
 prior:=$prior$ update core.outbox_jobs j set state='failed',lease_until=null,version=version+1 from private.p05_jobs c where c.job_id=j.id and c.org_id=org and j.state='running' and j.lease_until<=clock_timestamp() and j.attempts>=3;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p05_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ claim_at:=clock_timestamp();
 with expired as materialized (
  select j.id from core.outbox_jobs j join private.p05_jobs c on c.org_id=j.org_id and c.job_id=j.id
  where j.org_id=org and j.state='running' and j.lease_until<=claim_at and j.attempts>=3
  order by j.id for update of j skip locked
 ), failed as (
  update core.outbox_jobs j set state='failed',lease_until=null,version=j.version+1 from expired x where j.id=x.id returning j.id
 ) update private.p05_jobs c set safe_error_code=coalesce(c.safe_error_code,'TEMPORARY_FAILURE') from failed f where c.org_id=org and c.job_id=f.id;$updated$);
 prior:=$prior$ update private.p05_jobs c set safe_error_code='TEMPORARY_FAILURE' from core.outbox_jobs j where j.id=c.job_id and c.org_id=org and j.state='failed' and c.safe_error_code is null;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p05_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p06_jobs_claim'::regproc);
 prior text;
begin
 prior:=$prior$declare $prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$declare claim_at timestamptz;$updated$);
 prior:=$prior$ for j in select j.* from core.outbox_jobs j join private.p06_jobs c on c.job_id=j.id where c.org_id=org and j.attempts<3 and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,clock_timestamp())<=clock_timestamp()) or (j.state='running' and j.lease_until<=clock_timestamp())) order by j.created_at,j.id limit lim for update of j skip locked loop$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ for j in select j.* from core.outbox_jobs j where j.org_id=org and exists(select 1 from private.p06_jobs c where c.org_id=j.org_id and c.job_id=j.id offset 0) and j.attempts<3
   and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,'-infinity'::timestamptz)<=claim_at)
    or (j.state='running' and j.lease_until<=claim_at))
   order by j.created_at,j.id limit lim for update of j skip locked loop$updated$);
 prior:=$prior$ update core.outbox_jobs j set state='failed',lease_until=null,version=version+1 from private.p06_jobs c where c.job_id=j.id and c.org_id=org and j.state='running' and j.lease_until<=clock_timestamp() and j.attempts>=3;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ claim_at:=clock_timestamp();
 with expired as materialized (
  select j.id from core.outbox_jobs j join private.p06_jobs c on c.org_id=j.org_id and c.job_id=j.id
  where j.org_id=org and j.state='running' and j.lease_until<=claim_at and j.attempts>=3
  order by j.id for update of j skip locked
 ), failed as (
  update core.outbox_jobs j set state='failed',lease_until=null,version=j.version+1 from expired x where j.id=x.id returning j.id
 ), work as (
  update private.p06_jobs c set safe_error_code=coalesce(c.safe_error_code,'TEMPORARY_FAILURE') from failed f where c.org_id=org and c.job_id=f.id returning c.job_id,c.operation
 ) update core.import_jobs i set state='failed',version=i.version+1 from work w
  where w.operation='import_rows_process_v1' and i.org_id=org and i.id=w.job_id and i.state<>'failed';$updated$);
 prior:=$prior$ update private.p06_jobs c set safe_error_code='TEMPORARY_FAILURE' from core.outbox_jobs j where j.id=c.job_id and c.org_id=org and j.state='failed' and c.safe_error_code is null;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$$updated$);
 prior:=$prior$ update core.import_jobs x set state='failed',version=x.version+1 from core.outbox_jobs j where j.id=x.id and x.org_id=org and j.state='failed' and x.state<>'failed';$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p07_jobs_claim'::regproc);
 prior text;
begin
 prior:=$prior$declare $prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p07_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$declare claim_at timestamptz;$updated$);
 prior:=$prior$ for j in select j.* from core.outbox_jobs j join private.p07_jobs c on c.job_id=j.id where c.org_id=org and c.operation='subscription_boundary_apply_v1' and j.attempts<3 and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,clock_timestamp())<=clock_timestamp()) or (j.state='running' and j.lease_until<=clock_timestamp())) order by j.created_at,j.id limit lim for update of j skip locked loop$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p07_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ for j in select j.* from core.outbox_jobs j where j.org_id=org and exists(select 1 from private.p07_jobs c where c.org_id=j.org_id and c.job_id=j.id and c.operation='subscription_boundary_apply_v1' offset 0) and j.attempts<3
   and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,'-infinity'::timestamptz)<=claim_at)
    or (j.state='running' and j.lease_until<=claim_at))
   order by j.created_at,j.id limit lim for update of j skip locked loop$updated$);
 prior:=$prior$ update core.outbox_jobs j set state='failed',lease_until=null,version=version+1 from private.p07_jobs c where c.job_id=j.id and c.org_id=org and j.state='running' and j.lease_until<=clock_timestamp() and j.attempts>=3;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p07_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ claim_at:=clock_timestamp();
 with expired as materialized (
  select j.id from core.outbox_jobs j join private.p07_jobs c on c.org_id=j.org_id and c.job_id=j.id
  where j.org_id=org and j.state='running' and j.lease_until<=claim_at and j.attempts>=3
  order by j.id for update of j skip locked
 ) update core.outbox_jobs j set state='failed',lease_until=null,version=j.version+1 from expired x where j.id=x.id;$updated$);
 execute source;
end $migration$;

CREATE OR REPLACE FUNCTION private.p07_privacy_claim(org uuid, ids uuid[], lim integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare claim_at timestamptz;j private.p07_privacy_jobs;token text;idx int:=20;out_result jsonb:='[]';
begin
 perform private.p07_privacy_scope(org);if lim not between 1 and 50 then perform private.fail('VALIDATION_FAILED');end if;
 claim_at:=clock_timestamp();
 with exhausted as materialized (
  select x.id from private.p07_privacy_jobs x
  where ((org is null and x.org_id is null) or x.org_id=org) and x.state='running' and x.lease_until<=claim_at and x.attempts>=3
   and (org is null or private.organization_erasure_fence_ready(x.request_id,org))
  order by x.id for update of x skip locked
 ) update private.p07_privacy_jobs x set state='failed',lease_until=null from exhausted e where x.id=e.id;
 for j in select x.* from private.p07_privacy_jobs x
  where ((org is null and x.org_id is null) or x.org_id=org) and x.attempts<3
   and ((x.state in ('pending','retry_wait') and x.next_attempt_at<=claim_at) or (x.state='running' and x.lease_until<=claim_at))
   and (org is null or private.organization_erasure_fence_ready(x.request_id,org))
  order by x.next_attempt_at,x.id limit lim for update of x skip locked loop
  token:=encode(extensions.gen_random_bytes(32),'hex');
  update private.p07_privacy_jobs set state='running',attempts=attempts+1,operation_key=private.new_id(ids,idx),lease_hash=encode(extensions.digest(token,'sha256'),'hex'),lease_until=clock_timestamp()+interval '60 seconds',result=null,payload_hash=null where id=j.id returning * into j;idx:=idx+1;
  out_result:=out_result||jsonb_build_array(jsonb_build_object('operation','privacy_execute_v1','request',jsonb_build_object('client_api_version',1,'request_id',private.new_id(ids,idx),'org_id',org,'job_id',j.id,'operation_key',j.operation_key,'lease_token',token)));idx:=idx+1;
 end loop;return out_result;
end$function$;

commit;
