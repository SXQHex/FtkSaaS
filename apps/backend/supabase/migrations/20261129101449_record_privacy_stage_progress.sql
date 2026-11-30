begin;

-- The verified native lease supplies the authority during this transaction.
-- Durable operation receipts describe committed progress, including individual batches.
alter table private.p07_privacy_jobs
 add column stage_receipt_id uuid,
 add column stage_worker name,
 add column stage_xid xid8,
 add constraint privacy_stage_execution check (
  (stage_receipt_id is null and stage_worker is null and stage_xid is null)
  or (state='running' and stage_receipt_id is not null and stage_worker is not null and stage_xid is not null)
 );

alter table private.p07_privacy_manifests add column confirmed_storage_objects bigint not null default 0;
-- A pre-existing manifest already observed proofs available at its last check.
update private.p07_privacy_manifests m set confirmed_storage_objects=observed.total
from (
 select m.request_id,count(*) as total from private.p07_privacy_manifests m
 join private.p07_storage_erasures e on e.request_id=m.request_id and e.completed_at<=m.updated_at
 group by m.request_id
) observed where m.request_id=observed.request_id;

create function private.p07_owns_privacy_stage(job private.p07_privacy_jobs, receipt uuid)
returns boolean language sql stable strict security invoker set search_path='' as $$
 select job.state='running' and job.stage_receipt_id=receipt and job.stage_worker=session_user
  and job.stage_xid=pg_catalog.pg_current_xact_id_if_assigned()
$$;
revoke all on function private.p07_owns_privacy_stage(private.p07_privacy_jobs,uuid)
 from public,anon,authenticated,service_role,ftk_p07_privacy_worker;

-- Only these private proof rows can precede their parent during a worker pass.
-- The worker checks all seven FKs before returning. All other callers keep immediate checks.
do $constraints$
declare
 proof_table regclass;
 original_name name;
begin
 foreach proof_table in array array[
  'private.organization_contact_erasures'::regclass, 'private.organization_operational_erasures'::regclass,
  'private.organization_import_copy_erasures'::regclass, 'private.organization_projected_contact_erasures'::regclass,
  'private.organization_file_copy_erasure_receipts'::regclass, 'private.organization_managed_file_erasure_receipts'::regclass,
  'private.organization_media_erasures'::regclass
 ] loop
  select conname into strict original_name from pg_constraint
   where conrelid=proof_table and contype='f' and confrelid='core.operation_receipts'::regclass;
  execute format('alter table %s rename constraint %I to privacy_stage_receipt_fk',proof_table,original_name);
  execute format('alter table %s alter constraint privacy_stage_receipt_fk deferrable initially immediate',proof_table);
 end loop;
end
$constraints$;

-- Replace only the active-operation witness. Existing role, scope, lease, register,
-- archive and instance checks in each erasure function still run in their original order.
do $guards$
declare
 routine regprocedure;
 body text;
 old_guard text;
 new_guard constant text := 'or private.p07_owns_privacy_stage(j,stage_receipt) is not true';
 guard_end constant text := $end$and r.operation='privacy_execute_v1' and r.state='in_progress' and r.actor_fingerprint='worker:privacy:'||session_user)$end$;
begin
 foreach routine in array array[
  'private.organization_media_erase(uuid,uuid,uuid)'::regprocedure,
  'private.organization_erasure_scrub_intake(uuid,uuid,uuid)'::regprocedure
 ] loop
  old_guard := case when routine='private.organization_media_erase(uuid,uuid,uuid)'::regprocedure
    then 'or not exists(select 1 from core.operation_receipts r where r.org_id=target_org and r.id=stage_receipt'
    else 'or not exists(select 1 from core.operation_receipts r where r.id=stage_receipt and r.org_id=target_org' end
    || chr(10) || '   ' || guard_end;
  body:=pg_get_functiondef(routine);
  if cardinality(string_to_array(body,old_guard))<>2 then raise exception 'Unexpected worker guard in %',routine;end if;
  execute replace(body,old_guard,new_guard);
 end loop;

 routine:='private.organization_live_database_erasure(uuid,uuid,uuid)'::regprocedure;
 body:=pg_get_functiondef(routine);
 old_guard:=$old$   (r.id=stage_receipt and r.operation='privacy_execute_v1' and r.state='in_progress')
   or (r.business_reference=target_request$old$;
 if cardinality(string_to_array(body,old_guard))<>2 then raise exception 'Unexpected census receipt selection';end if;
 body:=replace(body,old_guard,'   (r.business_reference=target_request');
 old_guard:=$old$ if not stage_receipt=any(operation_ids) then perform private.fail('INTEGRITY_VIOLATION');end if;$old$;
 if cardinality(string_to_array(body,old_guard))<>2 then raise exception 'Unexpected census receipt guard';end if;
 execute replace(body,old_guard,$new$ if private.p07_owns_privacy_stage(j,stage_receipt) is not true then perform private.fail('INTEGRITY_VIOLATION');end if;
 operation_ids:=array_append(operation_ids,stage_receipt);$new$);
end
$guards$;

-- A recheck time and the previous pass's counters are not evidence of a new transition.
create function private.p07_privacy_progress(scopes jsonb)
returns jsonb language sql immutable strict security invoker set search_path='' as $$
 select scopes #- '{auth,residue_erasure,checked_at}' #- '{auth,residue_erasure,pass_rows}'
  #- '{database,security_history,pass_rows}' #- '{database,organization_contacts,pass_rows}'
  #- '{database,organization_operational,invitation_rows}' #- '{database,organization_operational,activity_rows}'
  #- '{database,organization_contact_projections,removed_rows}'
$$;
revoke all on function private.p07_privacy_progress(jsonb) from public,anon,authenticated,service_role,ftk_p07_privacy_worker;

-- Native evidence can arrive between two leases. Never wait for a claim that
-- already owns the job while holding a proof or retention row lock.
create function private.p07_wake_privacy_on_proof() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update private.p07_privacy_jobs set next_attempt_at=statement_timestamp()
 where id in (select j.id from private.p07_privacy_jobs j where j.request_id=new.request_id
  and j.state='retry_wait' and j.next_attempt_at>statement_timestamp() for update skip locked);
 return null;
end$$;
create trigger wake_privacy_on_auth_proof after insert on private.account_auth_erasures
 for each row execute function private.p07_wake_privacy_on_proof();
create trigger wake_privacy_on_storage_proof after insert on private.p07_storage_erasures
 for each row execute function private.p07_wake_privacy_on_proof();
create trigger wake_privacy_on_register after update of pending_started_at on private.organization_r2_erasure_bindings
 for each row when (new.pending_started_at is distinct from old.pending_started_at)
 execute function private.p07_wake_privacy_on_proof();

create function private.p07_wake_privacy_on_hold_release() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update private.p07_privacy_jobs set next_attempt_at=statement_timestamp()
 where id in (select j.id from private.p07_privacy_jobs j join core.privacy_requests p on p.id=j.request_id
  where j.state='retry_wait' and j.next_attempt_at>statement_timestamp()
   and (j.org_id=old.org_id or (old.subject_table in ('organizations','core.organizations') and j.org_id=old.subject_id)
    or (j.org_id is null and old.subject_table in ('accounts','core.accounts') and p.requester_account_id=old.subject_id))
  for update of j skip locked);
 return null;
end$$;
create trigger wake_privacy_on_hold_release after delete on core.retention_holds
 for each row execute function private.p07_wake_privacy_on_hold_release();
revoke all on function private.p07_wake_privacy_on_proof(),private.p07_wake_privacy_on_hold_release()
 from public,anon,authenticated,service_role,ftk_p07_privacy_worker;

create or replace function private.p07_privacy_execute(r jsonb,ids uuid[]) returns jsonb
language plpgsql security definer set search_path='' as $worker$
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
  scopes:=jsonb_set(scopes,'{exports,database_exports}',private.account_export_erasure(p.id));
  if native_auth_erased then
   scopes:=jsonb_set(scopes,'{database,security_history}',private.account_security_history_minimize(p.id));
  end if;
 else
  scopes:=jsonb_set(scopes,'{database,organization_contacts}',private.organization_contact_erasure(p.id,org,receipt_id));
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
  scopes:=jsonb_set(scopes,'{exports,import_processing_copies}',private.organization_import_copy_erasure(p.id,org,receipt_id));
  scopes:=jsonb_set(scopes,'{database,organization_contact_projections}',private.organization_projected_contact_erasure(p.id,org,receipt_id));
  scopes:=jsonb_set(scopes,'{exports,managed_file_erasure}',private.organization_managed_file_erasure(p.id,org,receipt_id));
  scopes:=jsonb_set(scopes,'{database,live_database}',private.organization_live_database_erasure(p.id,org,receipt_id));
  if scopes#>>'{database,live_database,state}'='completed' then
   scopes:=jsonb_set(scopes,'{database,state}','"completed"'::jsonb);
  end if;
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
   union all select 1 from private.organization_import_copy_erasures where operation_id=receipt_id
   union all select 1 from private.organization_projected_contact_erasures where operation_id=receipt_id
   union all select 1 from private.organization_file_copy_erasure_receipts where operation_id=receipt_id
   union all select 1 from private.organization_managed_file_erasure_receipts where request_id=p.id and operation_id=receipt_id
   union all select 1 from private.organization_media_erasures where request_id=p.id and operation_id=receipt_id
  ) into progressed;
 end if;

 out_result:=jsonb_build_object('ok',true,'data',jsonb_build_object('job_id',j.id,'state','retry_wait',
  'result_reference',jsonb_build_object('type','privacy_requests','id',p.id)),'trace_id',private.new_id(ids,1));
 if progressed then
  insert into core.operation_receipts(id,org_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at,result,business_reference)
  values(receipt_id,org,'worker:privacy:'||session_user,'privacy_execute_v1',encode(extensions.digest(r->>'operation_key','sha256'),'hex'),
   h,'succeeded',clock_timestamp()+interval '30 days',out_result,p.id);
  insert into private.p07_privacy_manifests(request_id,scopes,confirmed_storage_objects) values(p.id,scopes,confirmed_storage)
   on conflict(request_id) do update set scopes=excluded.scopes,confirmed_storage_objects=excluded.confirmed_storage_objects,
    updated_at=clock_timestamp();
  update core.privacy_requests set state='partial',completed_at=null,version=version+1 where id=p.id;
  insert into private.p07_lifecycle_events(id,account_id,operation_id,action,detail)
  values(private.new_id(ids,4),p.requester_account_id,receipt_id,'privacy_execute_v1',
   jsonb_build_object('request_id',p.id,'job_id',j.id,'state','partial','physical_erasure_complete',false));
 end if;
 if org is not null then set constraints private.privacy_stage_receipt_fk immediate;end if;
 update private.p07_privacy_jobs set state='retry_wait',attempts=greatest(0,attempts-1),stage_runs=stage_runs+progressed::int,
  next_attempt_at=clock_timestamp()+interval '5 minutes',lease_until=null,payload_hash=h,result=out_result,
  stage_receipt_id=null,stage_worker=null,stage_xid=null where id=j.id;
 return out_result;
exception when others then
 code:=case when SQLSTATE='P0001' then SQLERRM else 'INTEGRITY_VIOLATION' end;
 return jsonb_build_object('ok',false,'error',jsonb_build_object('code',code,
  'retryable',code in ('TEMPORARY_FAILURE','OPERATION_IN_PROGRESS'),'trace_id',private.new_id(ids,1)));
end
$worker$;

commit;
