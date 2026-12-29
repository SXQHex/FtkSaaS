CREATE OR REPLACE FUNCTION private.p07_worker_execute(op text, r jsonb, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare org uuid:=(r->>'org_id')::uuid;j core.outbox_jobs;c private.p07_jobs;out_result jsonb;reference jsonb;receipt_id uuid:=private.new_id(ids,3);hash text:=encode(extensions.digest((r-'request_id')::text,'sha256'),'hex');code text;
begin
 perform private.p07_worker_scope(org);perform 1 from core.organizations where id=org for update;
 perform private.lock_worker_binding(org,'p07');
 select * into j from core.outbox_jobs where org_id=org and id=(r->>'job_id')::uuid for update;select * into c from private.p07_jobs where job_id=j.id and org_id=org;
 if c.job_id is null or c.operation<>op or c.operation_key is distinct from (r->>'operation_key')::uuid or c.lease_hash is distinct from encode(extensions.digest(r->>'lease_token','sha256'),'hex') or r->>'center_id' is not null then perform private.fail('FORBIDDEN');end if;
 if c.payload_hash is not null and c.payload_hash<>hash then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
 if c.result is not null then return c.result;end if;
 if j.state<>'running' or j.lease_until is null or j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 begin
  insert into core.operation_receipts(id,org_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at) values(receipt_id,org,'worker:p07:'||session_user,op,encode(extensions.digest(r->>'operation_key','sha256'),'hex'),hash,'in_progress',clock_timestamp()+interval '30 days');
  if op='subscription_boundary_apply_v1' then reference:=private.p07_boundary(org,c.subscription_id,receipt_id,ids);else perform private.fail('FORBIDDEN');end if;
  out_result:=jsonb_build_object('ok',true,'data',jsonb_build_object('job_id',j.id,'state','succeeded','result_reference',reference),'trace_id',private.new_id(ids,1));
  update core.operation_receipts set state='succeeded',result=out_result,business_reference=c.subscription_id where id=receipt_id;
  update core.outbox_jobs set state='succeeded',lease_until=null,version=version+1 where id=j.id;
  update private.p07_jobs set result=out_result,payload_hash=hash where job_id=j.id;
  set constraints all immediate;set constraints all deferred;return out_result;
 exception when lock_not_available then raise;
 when others then
  code:=case when SQLSTATE='P0001' and SQLERRM in ('VALIDATION_FAILED','NOT_FOUND','FORBIDDEN','POLICY_NOT_CONFIGURED') then SQLERRM when SQLSTATE in ('40001','40P01','55P03') then 'TEMPORARY_FAILURE' else 'INTEGRITY_VIOLATION' end;
  out_result:=jsonb_build_object('ok',false,'error',jsonb_build_object('code',code,'retryable',code='TEMPORARY_FAILURE','trace_id',private.new_id(ids,1)));return out_result;
 end;
exception when lock_not_available then raise;
 when others then
 code:=case when SQLSTATE='P0001' then SQLERRM when SQLSTATE in ('40001','40P01','55P03') then 'TEMPORARY_FAILURE' else 'INTEGRITY_VIOLATION' end;return jsonb_build_object('ok',false,'error',jsonb_build_object('code',code,'retryable',code in ('TEMPORARY_FAILURE','OPERATION_IN_PROGRESS'),'trace_id',private.new_id(ids,1)));
end$function$;
