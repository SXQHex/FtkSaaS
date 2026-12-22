import assert from 'node:assert/strict';
import {readOrganizationErasureReceipt} from '../scripts/organization-erasure-receipt.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';
import {authUser,must} from './api-client.mjs';
import {beginBoundR2PilotErasure} from './r2-erasure-pilot-fixture.mjs';

// A real p05 worker delivers before the organization is deleted; the erasure must still finish.
export async function verifyDeliveredNotificationErasure({db,platform,plan,login,workerRole,claim,execute,r2Pilot}){
 const rows=async(sql,args=[])=>(await db.query(sql,args)).rows,bank=()=>Array.from({length:4096},key);
 const {role:deliveryRole,client:delivery}=await login('ftk_p05_worker'),scoped=[];
 const evidence=async(org,only=true)=>(await rows(`select
   (select count(*)::int from private.p05_jobs where (org_id=$1)=$2 and operation='outbox_deliver_v1' and operation_key is not null) contexts,
   (select count(*)::int from core.operation_receipts where (org_id=$1)=$2 and operation='outbox_deliver_v1') receipts,
   (select count(*)::int from core.audit_events where (org_id=$1)=$2 and action='outbox_deliver_v1') events`,[org,only]))[0];
 // The delivery needs an open subscription; the original state returns before the deletion.
 const deliver=async(label,run)=>{
  const user=await authUser(label),account=await must(user,'account_get_v1');
  const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Synthetic '+label,initial_plan_id:plan},key())).primary_id;
  await db.query('insert into private.p05_worker_scopes values($1,$2)',[deliveryRole,org]);scoped.push(org);
  const [subscription]=await rows('select id,state,starts_at,period_end from core.saas_subscriptions where org_id=$1',[org]);
  await db.query("update core.saas_subscriptions set state='active',starts_at=clock_timestamp()-interval '1 day',period_end=clock_timestamp()+interval '1 day' where id=$1",[subscription.id]);
  try{
   const [job]=(await delivery.query('select private.p05_jobs_claim($1,$2,1) jobs',[org,bank()])).rows[0].jobs;
   assert.equal(job.operation,'outbox_deliver_v1');
   if(run!=='abandon'){
    const {result}=(await delivery.query('select private.p05_worker_execute($1,$2,$3) result',[job.operation,job.request,bank()])).rows[0];
    assert.equal(result.ok,true,JSON.stringify(result.error));
   }
   return {user,org,job:job.request.job_id};
  }finally{
   await db.query('update core.saas_subscriptions set state=$2,starts_at=$3,period_end=$4 where id=$1',[subscription.id,subscription.state,subscription.starts_at,subscription.period_end]);
   // The synthetic activation starts a billing cursor; its own erasure stage is tested separately.
   await db.query('delete from private.settlement_authority_versions where org_id=$1',[org]);
  }
 };
 const remove=async({user,org})=>{
  const preview=await must(user,'organization_delete_preview_v1',{org_id:org,all_data:true,reason:org});
  const {job_id:job}=await must(user,'organization_delete_apply_v1',{org_id:org,all_data:true,preview:{id:preview.id,token:preview.token},reauth:user.jwt},key());
  const [{request_id:request}]=await rows('select request_id from private.p07_privacy_jobs where id=$1',[job]);
  await beginBoundR2PilotErasure({db,requestId:request,orgId:org,pilot:r2Pilot});
  await db.query('insert into private.p07_privacy_worker_scopes values($1,$2)',[workerRole,org]);
  await db.query('insert into private.organization_projected_contact_erasure_scopes values($1,$2)',[workerRole,org]);
  await db.query('insert into private.organization_managed_file_erasure_scopes(db_role,request_id) values($1,$2)',[workerRole,request]);
  await db.query('insert into private.organization_live_database_erasure_scopes(db_role,request_id,org_id) values($1,$2,$3)',[workerRole,request,org]);
  const step=async()=>{
   await db.query("update private.p07_privacy_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1",[job]);
   await execute(await claim(org,job));
   const [{scopes}]=await rows('select scopes from private.p07_privacy_manifests where request_id=$1',[request]);
   return {deliveries:scopes.database.organization_deliveries,live:scopes.database.live_database};
  };
  const approve=()=>db.query('insert into private.organization_operational_erasure_scopes values($1,$2)',[workerRole,org]);
  const proofs=()=>rows('select context_rows::int,evidence_rows::int from private.organization_delivery_erasures where request_id=$1',[request]);
  return {request,step,approve,proofs};
 };
 try{
  const kept=await deliver('erasure-delivery-control');
  const target=await deliver('erasure-delivery'),{org,job}=target;
  assert.deepEqual(await evidence(org),{contexts:1,receipts:1,events:1});
  const others=await evidence(org,false),{request,step,approve,proofs}=await remove(target);

  // Without the operational approval nothing is removed and the census names the delivery records.
  let state=await step();
  assert.deepEqual(state.deliveries,{state:'unbound'});assert.equal(state.live.state,'blocked');
  for(const relation of ['private.p05_jobs','core.operation_receipts','core.audit_events'])assert(state.live.blocked_relations.includes(relation),relation);
  await approve();

  const [{id:event}]=await rows("select id from core.audit_events where org_id=$1 and action='outbox_deliver_v1'",[org]);
  for(const subject of [['core.outbox_jobs',job],['core.audit_events',event]]){
   const hold=key();
   await db.query("insert into core.retention_holds(id,org_id,subject_table,subject_id,reason,authority_reference,review_at) values($1,$2,$3,$4,'Synthetic delivery hold','synthetic-test',clock_timestamp()-interval '1 day')",[hold,org,...subject]);
   state=await step();assert.deepEqual(state.deliveries,{state:'held',context_rows:0});assert.notEqual(state.live.state,'completed');
   await db.query('delete from core.retention_holds where id=$1',[hold]);
  }
  // A context that does not match its receipt stays for review.
  const [{operation_key:original}]=await rows('select operation_key from private.p05_jobs where job_id=$1',[job]);
  await db.query('update private.p05_jobs set operation_key=$2 where job_id=$1',[job,key()]);
  state=await step();assert.deepEqual(state.deliveries,{state:'blocked',context_rows:0});assert.equal(state.live.state,'blocked');
  await db.query('update private.p05_jobs set operation_key=$2 where job_id=$1',[job,original]);
  assert.deepEqual(await evidence(org),{contexts:1,receipts:1,events:1});assert.deepEqual(await proofs(),[]);
  await assert.rejects(db.query('delete from core.audit_events where id=$1',[event]),/INTEGRITY_VIOLATION/);

  state=await step();
  assert.deepEqual(state.deliveries,{state:'completed',context_rows:1});assert.equal(state.live.state,'completed',JSON.stringify(state.live));
  assert.deepEqual(await evidence(org),{contexts:0,receipts:0,events:0});assert.deepEqual(await evidence(org,false),others);
  assert.deepEqual(await proofs(),[{context_rows:1,evidence_rows:1}]);
  assert.deepEqual(await rows('select event_id from private.organization_erasure_intake_permits'),[]);
  await assert.rejects(db.query('delete from private.organization_delivery_erasures where request_id=$1',[request]),/INTEGRITY_VIOLATION/);
  assert.equal((await readOrganizationErasureReceipt({db,requestId:request,orgId:org})).entry.request_id,request);
  assert.deepEqual(await evidence(kept.org),{contexts:1,receipts:1,events:1});

  // A delivery abandoned by its worker waits for the lease, then closes without inventing a result.
  const abandoned=await deliver('erasure-abandoned','abandon'),second=await remove(abandoned);await second.approve();
  state=await second.step();assert.deepEqual(state.deliveries,{state:'pending',context_rows:0});
  await db.query("update core.outbox_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1",[abandoned.job]);
  state=await second.step();assert.deepEqual(state.deliveries,{state:'completed',context_rows:1});
  assert.equal(state.live.state,'completed',JSON.stringify(state.live));
  assert.deepEqual(await rows('select state,lease_until from core.outbox_jobs where id=$1',[abandoned.job]),[{state:'cancelled',lease_until:null}]);
  assert.deepEqual(await second.proofs(),[{context_rows:1,evidence_rows:0}]);
 }finally{
  await db.query('delete from private.p05_worker_scopes where db_role=$1',[deliveryRole]);
  await db.query('delete from private.organization_operational_erasure_scopes where db_role=$1 and org_id=any($2::uuid[])',[workerRole,scoped]);
 }
}
