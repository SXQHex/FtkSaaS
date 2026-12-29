CREATE OR REPLACE FUNCTION private.p06_jobs_claim(org uuid, ids uuid[], lim integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare claim_at timestamptz;j core.outbox_jobs;c private.p06_jobs;token text;result jsonb:='[]';idx int:=20;
begin
 perform private.p06_worker_scope(org);if lim not between 1 and 50 then perform private.fail('VALIDATION_FAILED');end if;
 perform 1 from core.organizations where id=org for share;
 perform private.lock_worker_binding(org,'p06');
 claim_at:=clock_timestamp();
 with expired as materialized (
  select j.id from core.outbox_jobs j join private.p06_jobs c on c.org_id=j.org_id and c.job_id=j.id
  where j.org_id=org and j.state='running' and j.lease_until<=claim_at and j.attempts>=3
  order by j.id for update of j skip locked
 ), failed as (
  update core.outbox_jobs j set state='failed',lease_until=null,version=j.version+1 from expired x where j.id=x.id returning j.id
 ), work as (
  update private.p06_jobs c set safe_error_code=coalesce(c.safe_error_code,'TEMPORARY_FAILURE') from failed f where c.org_id=org and c.job_id=f.id returning c.job_id,c.operation,c.request,c.account_id,c.person_id
 ), told as (
  insert into core.audit_events(id,org_id,actor_account_id,actor_person_id,action,subject_table,subject_id,diff)
  select (private.ops_uuid_bank(1))[1],org,w.account_id,w.person_id,w.operation,'report_jobs',w.job_id,private.organization_export_result('failed') from work w where w.request->>'report'='organization_data'
 ) update core.import_jobs i set state='failed',version=i.version+1 from work w
  where w.operation='import_rows_process_v1' and i.org_id=org and i.id=w.job_id and i.state<>'failed';



 for j in select j.* from core.outbox_jobs j where j.org_id=org and exists(select 1 from private.p06_jobs c where c.org_id=j.org_id and c.job_id=j.id offset 0) and j.attempts<3
   and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,'-infinity'::timestamptz)<=claim_at)
    or (j.state='running' and j.lease_until<=claim_at))
   order by j.created_at,j.id limit lim for update of j skip locked loop
  token:=encode(extensions.gen_random_bytes(32),'hex');
  update private.p06_jobs set operation_key=private.new_id(ids,idx),lease_hash=encode(extensions.digest(token,'sha256'),'hex'),payload_hash=null,result=null where job_id=j.id returning * into c;idx:=idx+1;
  update core.outbox_jobs set state='running',attempts=attempts+1,lease_until=clock_timestamp()+interval '60 seconds',version=version+1 where id=j.id;
  result:=result||jsonb_build_array(jsonb_build_object('operation',c.operation,'request',jsonb_build_object('client_api_version',1,'request_id',private.new_id(ids,idx),'org_id',org,'operation_key',c.operation_key,'job_id',j.id,'lease_token',token)));idx:=idx+1;
 end loop;return result;
end$function$;
