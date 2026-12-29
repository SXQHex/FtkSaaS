CREATE OR REPLACE FUNCTION private.p07_privacy_execute(r jsonb, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare
 org uuid := (r->>'org_id')::uuid;
 j private.p07_privacy_jobs;
 p core.privacy_requests;
 h text := encode(extensions.digest((r-'request_id')::text,'sha256'),'hex');
 scopes jsonb;
 previous_scopes jsonb;
 confirmed_storage bigint;
 confirmed_imports bigint;
 previous_storage bigint;
 native_auth_erased boolean;
 progressed boolean;
 closed boolean:=false;
 auth_stage text;
 out_result jsonb;
 code text;
 receipt_id uuid := private.new_id(ids,3);
begin
 perform private.p07_privacy_scope(org);
 select * into j from private.p07_privacy_jobs where id=(r->>'job_id')::uuid and org_id is not distinct from org for update;
 if j.id is null or j.operation_key is distinct from (r->>'operation_key')::uuid
  or j.lease_hash is distinct from encode(extensions.digest(r->>'lease_token','sha256'),'hex')
  or r->>'center_id' is not null then perform private.fail('FORBIDDEN');end if;
 if j.payload_hash is not null and j.payload_hash<>h then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
 if j.result is not null then return j.result;end if;
 if j.state<>'running' or j.lease_until<=clock_timestamp() or j.lease_until is null then perform private.fail('OPERATION_IN_PROGRESS');end if;
 select * into p from core.privacy_requests where id=j.request_id and org_id is not distinct from org for update;
 if p.id is null or (org is null and (p.kind<>'account_delete' or p.scope->>'kind'<>'account'
   or p.scope->>'account_id' is distinct from p.requester_account_id::text))
  or (org is not null and (p.kind<>'organization_delete' or p.scope->>'kind'<>'organization'
   or p.scope->>'org_id' is distinct from org::text)) then perform private.fail('FORBIDDEN');end if;
 if org is not null then
  perform private.organization_require_erasure_fence(p.id,org);
  if exists(select 1 from core.operation_receipts existing where existing.id=receipt_id) then
   perform private.fail('INTEGRITY_VIOLATION');
  end if;
  set constraints private.privacy_stage_receipt_fk deferred;
  update private.p07_privacy_jobs set stage_receipt_id=receipt_id,stage_worker=session_user,stage_xid=pg_current_xact_id() where id=j.id;
 end if;

 if org is null and p.state='requested' and j.cancellable_until>clock_timestamp() then
  out_result:=jsonb_build_object('ok',true,'data',jsonb_build_object('state','retry_wait','job_id',j.id,
   'result_reference',jsonb_build_object('type','privacy_requests','id',p.id)),'trace_id',private.new_id(ids,1));
  update private.p07_privacy_jobs set attempts=greatest(0,attempts-1),state='retry_wait',next_attempt_at=cancellable_until,
   lease_until=null,payload_hash=h,result=out_result where id=j.id;
  return out_result;
 end if;
 if org is null then
  perform private.account_erasure_authorize(p.id);
  auth_stage:=private.account_auth_erasure_dispatch(r);
  -- The lease stays open for the provider step; the next lease reads its proof.
  if auth_stage='dispatched' then
   return jsonb_build_object('ok',true,'data',jsonb_build_object('job_id',j.id,'state','running',
    'result_reference',jsonb_build_object('type','privacy_requests','id',p.id)),'trace_id',private.new_id(ids,1));
  end if;
 end if;

 scopes:=jsonb_build_object(
  'database',jsonb_build_object('state','pending','reason','retention policy, legal holds and scoped purge proof required'),
  'auth',jsonb_build_object('state',case when org is null then 'pending' else 'not_applicable' end,
   'reason',case when org is null then 'native Auth identity/session erasure proof required' else 'shared global accounts must be preserved' end),
  'storage',jsonb_build_object('state','pending','reason','private object deletion and absence proof required'),
  'exports',jsonb_build_object('state','pending','reason','DB exports, source uploads and temporary copies need verified purge'),
  'backups',jsonb_build_object('state','pending','reason','backup inventory/expiry and restore non-resurrection proof required'));
 if org is null then
  scopes:=jsonb_set(scopes,'{database,profile}',private.account_profile_erasure(p.id));
  select exists(select 1 from private.account_auth_erasures e where e.request_id=p.id) into native_auth_erased;
  if native_auth_erased then
   scopes:=jsonb_set(scopes,'{auth,principal_erasure}',jsonb_build_object('state','completed','evidence','native_delete_transaction'));
   scopes:=jsonb_set(scopes,'{auth,residue_erasure}',private.account_auth_residue_erasure(p.id,session_user,false));
  end if;
  if not native_auth_erased and auth_stage is not null then
   scopes:=jsonb_set(scopes,'{auth,principal_erasure}',jsonb_build_object('state',auth_stage));
  end if;
  scopes:=jsonb_set(scopes,'{exports,database_exports}',private.account_export_erasure(p.id));
  if native_auth_erased then
   scopes:=jsonb_set(scopes,'{database,security_history}',private.account_security_history_minimize(p.id));
  end if;
 else
  scopes:=jsonb_set(scopes,'{database,organization_contacts}',private.organization_contact_erasure(p.id,org,receipt_id));
  perform private.organization_work_record_erasure(org);
 end if;

 select count(*),count(*) filter(where i.bucket_id='ftksaas-imports') into confirmed_storage,confirmed_imports
 from private.p07_storage_erasures e left join private.p07_storage_erasure_intents i on i.file_id=e.file_id
 where e.request_id=p.id;
 if confirmed_storage>0 then
  scopes:=jsonb_set(scopes,'{storage,import_uploads}',jsonb_build_object('confirmed_objects',confirmed_imports));
 end if;
 if org is not null then
  scopes:=jsonb_set(scopes,'{exports,organization_database_exports}',private.organization_export_erasure(p.id,org));
  scopes:=jsonb_set(scopes,'{database,organization_operational}',private.organization_operational_erasure(p.id,org,receipt_id));
  scopes:=jsonb_set(scopes,'{database,organization_deliveries}',private.organization_delivery_erasure(p.id,org,receipt_id));
  scopes:=jsonb_set(scopes,'{exports,import_processing_copies}',private.organization_import_copy_erasure(p.id,org,receipt_id));
  scopes:=jsonb_set(scopes,'{database,organization_contact_projections}',private.organization_projected_contact_erasure(p.id,org,receipt_id));
  scopes:=jsonb_set(scopes,'{exports,managed_file_erasure}',private.organization_managed_file_erasure(p.id,org,receipt_id));
  scopes:=jsonb_set(scopes,'{database,live_database}',private.organization_live_database_erasure(p.id,org,receipt_id));
  if scopes#>>'{database,live_database,state}'='completed' then
   scopes:=jsonb_set(scopes,'{database,state}','"completed"'::jsonb);
  end if;
 end if;

 if org is null then
  scopes:=private.account_erasure_surfaces(p.id,scopes);
  closed:=not exists(select 1 from jsonb_each(scopes) s where s.value->>'state' is distinct from 'completed');
 end if;

 select m.scopes,m.confirmed_storage_objects into previous_scopes,previous_storage
 from private.p07_privacy_manifests m where m.request_id=p.id;
 progressed := p.state is distinct from 'partial'
  or confirmed_storage is distinct from previous_storage
  or private.p07_privacy_progress(previous_scopes) is distinct from private.p07_privacy_progress(scopes)
  or coalesce((scopes#>>'{database,security_history,pass_rows}')::bigint,0)>0
  or exists(select 1 from jsonb_each_text(scopes#>'{auth,residue_erasure,pass_rows}') v where v.value::bigint>0);

 if org is not null and not progressed then
  -- A second equal-sized batch may produce the exact same manifest as the first.
  select exists(
   select 1 from private.organization_contact_erasures where operation_id=receipt_id
   union all select 1 from private.organization_operational_erasures where operation_id=receipt_id
   union all select 1 from private.organization_delivery_erasures where operation_id=receipt_id
   union all select 1 from private.organization_import_copy_erasures where operation_id=receipt_id
   union all select 1 from private.organization_projected_contact_erasures where operation_id=receipt_id
   union all select 1 from private.organization_file_copy_erasure_receipts where operation_id=receipt_id
   union all select 1 from private.organization_managed_file_erasure_receipts where request_id=p.id and operation_id=receipt_id
   union all select 1 from private.organization_media_erasures where request_id=p.id and operation_id=receipt_id
  ) into progressed;
 end if;

 out_result:=jsonb_build_object('ok',true,'data',jsonb_build_object('job_id',j.id,'state',case when closed then 'succeeded' else 'retry_wait' end,
  'result_reference',jsonb_build_object('type','privacy_requests','id',p.id)),'trace_id',private.new_id(ids,1));
 if progressed then
  insert into core.operation_receipts(id,org_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at,result,business_reference)
  values(receipt_id,org,'worker:privacy:'||session_user,'privacy_execute_v1',encode(extensions.digest(r->>'operation_key','sha256'),'hex'),
   h,'succeeded',clock_timestamp()+interval '30 days',out_result,p.id);
  insert into private.p07_privacy_manifests(request_id,scopes,confirmed_storage_objects) values(p.id,scopes,confirmed_storage)
   on conflict(request_id) do update set scopes=excluded.scopes,confirmed_storage_objects=excluded.confirmed_storage_objects,
    updated_at=clock_timestamp();
  if closed then perform private.account_erasure_complete(p.id,receipt_id);
  else update core.privacy_requests set state='partial',completed_at=null,version=version+1 where id=p.id;end if;
  insert into private.p07_lifecycle_events(id,account_id,operation_id,action,detail)
  values(private.new_id(ids,4),p.requester_account_id,receipt_id,'privacy_execute_v1',
   jsonb_build_object('request_id',p.id,'job_id',j.id,'state',case when closed then 'completed' else 'partial' end,'physical_erasure_complete',closed));
 end if;
 if org is not null then set constraints private.privacy_stage_receipt_fk immediate;end if;
 update private.p07_privacy_jobs set state=case when closed then 'succeeded' else 'retry_wait' end,attempts=greatest(0,attempts-1),stage_runs=stage_runs+progressed::int,
  next_attempt_at=clock_timestamp()+case when org is null and not progressed then interval '6 hours' else interval '5 minutes' end,lease_until=null,payload_hash=h,result=out_result,
  stage_receipt_id=null,stage_worker=null,stage_xid=null where id=j.id;
 return out_result;
exception when lock_not_available then raise;
 when others then
 code:=case when SQLSTATE='P0001' then SQLERRM when SQLSTATE in ('40001','40P01','55P03') then 'TEMPORARY_FAILURE' else 'INTEGRITY_VIOLATION' end;
 return jsonb_build_object('ok',false,'error',jsonb_build_object('code',code,
  'retryable',code in ('TEMPORARY_FAILURE','OPERATION_IN_PROGRESS'),'trace_id',private.new_id(ids,1)));
end
$function$;
