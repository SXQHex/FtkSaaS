import {runOpsTick} from '../scripts/db.mjs';
import {isolateOpsScopes} from './ops-scope-fixture.mjs';
// Existing registry shard. Native Auth -> Edge -> RPC plus real dedicated LOGIN sessions.
import {eraseNativeAccount} from '../scripts/native-account-erasure.mjs';
import {verifyNativeStorageErasure} from './p07-storage-erasure-acceptance.mjs';
import {verifyOrganizationErasure} from './organization-erasure-acceptance.mjs';
import {centerManager,verifyOrganizationDeletionProgress} from './organization-deletion-progress-fixture.mjs';
import {verifyAccountErasureCompletion} from './account-erasure-completion-fixture.mjs';
import {beginBoundR2PilotErasure} from './r2-erasure-pilot-fixture.mjs';
import test,{resources,step} from './p07-diagnostics.mjs';import assert from 'node:assert/strict';import {randomBytes} from 'node:crypto';
import {newUuidV7 as key} from '../scripts/uuid.mjs';import {authUser,fixturePlatform,must,call,context} from './api-client.mjs';
test('P07 billing and privacy use live Auth, atomic receipts and scoped native workers',async t=>{
 const guard=resources(t);
 const {platform,plan}=await fixturePlatform(),owner=await authUser('p07-bc-owner'),member=await authUser('p07-c-member');
 const account=await must(owner,'account_get_v1'),memberAccount=await must(member,'account_get_v1'),db=await guard.connect(context().env.DB_URL);
 const q=async(sql,args=[])=>(await db.query(sql,args)).rows;const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'P07 B/C native acceptance',initial_plan_id:plan},key())).primary_id;
 const center=(await must(owner,'center_create_v1',{org_id:org,name:'P07 B/C',timezone:'UTC'},key())).primary_id;
 const roles=[],clients=[],hostedRoles=[];let trigger,triggerTable='core.audit_events';
 const native=async(group,global=false)=>{
  const role='p07_'+key().replaceAll('-',''),password=randomBytes(24).toString('hex');roles.push(role);
  await db.query(`create role ${role} login password '${password}'`);await db.query(`grant ${group} to ${role}`);
  if(group==='ftk_p07_worker')await db.query('insert into private.p07_worker_scopes values($1,$2)',[role,org]);else{await db.query('insert into private.p07_privacy_worker_scopes values($1,$2)',[role,org]);if(global)await db.query('insert into private.p07_privacy_worker_scopes values($1,null)',[role]);}
  const url=new URL(context().env.DB_URL);url.username=role;url.password=password;const c=await guard.connect(url.href);clients.push(c);assert.equal((await c.query('select session_user role')).rows[0].role,role);return c;
 };
 const bank=()=>Array.from({length:512},key);
 const claim=async(c,privacy=false,scope=org)=>(await c.query(`select private.${privacy?'p07_privacy_claim':'p07_jobs_claim'}($1,$2,1) jobs`,[scope,bank()])).rows[0].jobs;
 const execute=async(c,entry,privacy=false)=>(await c.query(privacy?'select private.p07_privacy_execute($1,$2) result':'select private.p07_worker_execute($1,$2,$3) result',privacy?[entry.request,bank()]:[entry.operation,entry.request,bank()])).rows[0].result;
 const privacyProgress=async jobId=>{
  const [row]=await q(`select p.version, m.updated_at::text as manifest_time, j.stage_runs::int as stages,
   (select count(*)::int from core.operation_receipts where operation='privacy_execute_v1' and business_reference=p.id) as receipts,
   (select count(*)::int from private.p07_lifecycle_events where action='privacy_execute_v1' and detail->>'job_id'=j.id::text) as events
   from private.p07_privacy_jobs j join core.privacy_requests p on p.id=j.request_id
   join private.p07_privacy_manifests m on m.request_id=p.id where j.id=$1`,[jobId]);
  assert(row);
  return row;
 };
 const version=async()=>Number((await q('select version from core.organizations where id=$1',[org]))[0].version);
 const renewVersion=async()=>Number((await q('select version from core.saas_subscriptions where org_id=$1',[org]))[0].version);
 try{
  await db.query('insert into private.p07_billing_config values(true,900) on conflict(singleton) do update set quote_ttl_seconds=excluded.quote_ttl_seconds');
  await db.query('insert into private.p07_lifecycle_config values(true,300) on conflict(singleton) do update set reauth_max_age_seconds=excluded.reauth_max_age_seconds');
  // The withdrawal period has its own acceptance in the account erasure fixture.
  await db.query('update private.account_erasure_policy set withdrawal_days=0');
  const pay=await must(owner,'saas_payment_submit_v1',{org_id:org,amount_minor:'1000',currency:'TRY',reference:'synthetic P07 initial',occurred_at:new Date().toISOString()},key());
  await must(platform,'saas_payment_verify_v1',{org_id:org,payment_id:pay.primary_id,accepted:true},key());
  const sub=(await q('select * from core.saas_subscriptions where org_id=$1',[org]))[0];
  await t.test('prepaid renewal preserves its anchor until a fenced worker applies the due boundary',async()=>{
   const future=await call(owner,'saas_payment_submit_v1',{org_id:org,amount_minor:'1000',currency:'TRY',reference:'synthetic future',occurred_at:new Date(Date.now()+86400000).toISOString()},key());assert.equal(future.result.error?.code,'VALIDATION_FAILED');
   const prepay=await must(owner,'saas_payment_submit_v1',{org_id:org,amount_minor:'1000',currency:'TRY',reference:'synthetic prepayment',occurred_at:new Date().toISOString()},key());
   const verifyKey=key(),body={org_id:org,payment_id:prepay.primary_id,accepted:true};const concurrent=await Promise.all([must(platform,'saas_payment_verify_v1',body,verifyKey),must(platform,'saas_payment_verify_v1',body,verifyKey)]);assert(concurrent.some(x=>x.replayed));
   assert.equal(+(await q('select period_end from core.saas_subscriptions where id=$1',[sub.id]))[0].period_end,+sub.period_end);
   const c=await native('ftk_p07_worker');await assert.rejects(c.query('select * from core.accounts'),/permission denied/);await assert.rejects(c.query('select private.p07_jobs_claim($1,$2,1)',[key(),bank()]),/FORBIDDEN/);
   await db.query("update core.saas_subscriptions set period_end=clock_timestamp()-interval '1 second' where id=$1",[sub.id]);
   const [old]=await claim(c);assert(old);await db.query("update core.outbox_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1",[old.request.job_id]);const [fresh]=await claim(c);assert(fresh);assert.equal((await execute(c,old)).error.code,'FORBIDDEN');
   trigger='p07_lock_'+key().replaceAll('-','');await db.query(`create function private.${trigger}() returns trigger language plpgsql as $$begin if new.org_id='${org}'::uuid then raise exception using errcode='40P01',message='synthetic deadlock';end if;return new;end$$`);await db.query(`create trigger ${trigger} before insert on core.operation_receipts for each row execute function private.${trigger}()`);
   const conflict=await execute(c,fresh);assert.equal(conflict.error?.code,'TEMPORARY_FAILURE',JSON.stringify(conflict));assert.equal(conflict.error.retryable,true);
   await db.query(`drop trigger ${trigger} on core.operation_receipts`);await db.query(`drop function private.${trigger}()`);trigger=null;
   const result=await execute(c,fresh);assert.equal(result.ok,true,JSON.stringify(result));assert.deepEqual(await execute(c,fresh),result);
   assert.equal((await execute(c,{...fresh,request:{...fresh.request,center_id:center}})).error.code,'FORBIDDEN');
   assert.equal((await q('select state from core.saas_subscriptions where id=$1',[sub.id]))[0].state,'active');assert.equal((await q('select private.p07_funds($1,$2) amount',[org,'TRY']))[0].amount,'0');
  });
  await t.test('owner blockers, stale previews, late audit rollback and close/reopen preserve obligations',async()=>{
   const blocked=await must(owner,'account_delete_preview_v1');assert(blocked.blockers.some(x=>x.code==='OWNER_TRANSFER_REQUIRED'));
   const p=await must(owner,'organization_close_preview_v1',{org_id:org,reason:'synthetic closure'});assert.equal(p.lifecycle_impact.physical_erasure_complete,false);
   await db.query('update core.organizations set version=version+1 where id=$1',[org]);const stale=await call(owner,'organization_close_apply_v1',{org_id:org,expected_version:await version(),preview:{id:p.id,token:p.token}},key());assert.equal(stale.result.error.code,'PREVIEW_STALE');
   const p2=await must(owner,'organization_close_preview_v1',{org_id:org,reason:'synthetic closure'}),body={org_id:org,expected_version:await version(),preview:{id:p2.id,token:p2.token}};
   trigger='p07_close_'+key().replaceAll('-','');await db.query(`create function private.${trigger}() returns trigger language plpgsql as $$begin if new.org_id='${org}'::uuid and new.action='organization_close_apply_v1' then raise exception using errcode='23514',message='synthetic late audit';end if;return new;end$$`);await db.query(`create trigger ${trigger} before insert on core.audit_events for each row execute function private.${trigger}()`);
   const k=key(),failed=await call(owner,'organization_close_apply_v1',body,k);assert.equal(failed.result.error.code,'INTEGRITY_VIOLATION');assert.equal((await q('select state from core.organizations where id=$1',[org]))[0].state,'active');assert.equal((await q('select used from private.p07_lifecycle_previews where id=$1',[p2.id]))[0].used,false);
   await db.query(`drop trigger ${trigger} on core.audit_events`);await db.query(`drop function private.${trigger}()`);trigger=null;
   // Daily work after the preview, such as a new session, must not block closure.
   const discipline=(await must(owner,'discipline_save_v1',{org_id:org,name:'Synthetic closure discipline',state:'active'},key())).primary_id;
   await must(owner,'center_discipline_set_v1',{org_id:org,center_id:center,discipline_id:discipline,state:'active'},key());
   const starts=Date.now()+86400000;await must(owner,'session_create_v1',{org_id:org,center_id:center,discipline_id:discipline,format:'group',interval:{starts_at:new Date(starts).toISOString(),ends_at:new Date(starts+3600000).toISOString()},resources:[],assignments:[],capacity:{total:5}},key());
   await must(owner,'organization_close_apply_v1',body,k);assert.equal((await must(owner,'management_state_get_v1',{org_id:org,operation:'organization_reopen_v1',selector:{operation:'organization_reopen_v1',key:{}}})).items[0].state,'closed');
   const closed=await call(owner,'organization_get_v1',{org_id:org});assert.equal(closed.result.error.code,'SERVICE_UNAVAILABLE');await must(owner,'organization_reopen_v1',{org_id:org},key());
   assert.equal((await q('select cancel_at_period_end from core.saas_subscriptions where org_id=$1',[org]))[0].cancel_at_period_end,true);
   await must(owner,'subscription_renewal_set_v1',{org_id:org,expected_version:await renewVersion(),renew:true},key());
  });
  let globalJob,memberPerson,controlOrg;
  await t.test('native reauth rejects other users; account deletion revokes sessions and permits only fresh own progress',async()=>{
   const ownerPerson=(await q('select owner_person_id from core.organizations where id=$1',[org]))[0].owner_person_id;
   await must(owner,'center_manager_assign_v1',{org_id:org,center_id:center,person_id:ownerPerson},key());
   memberPerson=(await must(owner,'person_create_v1',{org_id:org,center_id:center,display_name:'Retained business identity',contacts:[{kind:'email',value:member.email}]},key())).primary_id;
   await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',clock_timestamp())",[key(),org,memberAccount.id,memberPerson]);
   const p=await must(member,'account_delete_preview_v1'),body={preview:{id:p.id,token:p.token},reauth:owner.jwt};const wrong=await call(member,'account_delete_apply_v1',body,key());assert.equal(wrong.result.error.code,'AUTH_REQUIRED');
   const k=key();globalJob=(await must(member,'account_delete_apply_v1',{...body,reauth:member.jwt},k)).job_id;
   assert.equal((await q('select count(*)::int n from auth.sessions where user_id=$1',[member.id]))[0].n,0);
   const old=await call(member,'account_get_v1');assert.equal(old.result.ok,false);assert(['AUTH_REQUIRED','SESSION_REVOKED'].includes(old.result.error.code));
   const {env}=context();const login=await fetch(env.API_URL+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:env.ANON_KEY,'content-type':'application/json'},body:JSON.stringify({email:member.email,password:member.password}),signal:AbortSignal.timeout(60000)});assert.equal(login.ok,true);member.jwt=(await login.json()).access_token;
   const replay=await must(member,'account_delete_apply_v1',{preview:{id:p.id,token:p.token},reauth:member.jwt},k);assert.equal(replay.job_id,globalJob);
   const own=await must(member,'job_status_get_v1',{org_id:null,job_id:globalJob});assert.equal(own.privacy.request_state,'requested');assert.equal(own.privacy.completed_at,null);
   const foreign=await call(owner,'job_status_get_v1',{org_id:null,job_id:globalJob});assert.equal(foreign.result.error.code,'NOT_FOUND');assert.equal((await call(member,'account_get_v1')).result.error.code,'SESSION_REVOKED');
  });
  await t.test('global privacy uses exact native scope, lease reclaim, atomic partial receipts and no false erasure',async()=>{
   const c=await native('ftk_p07_privacy_worker',true);await assert.rejects(c.query('select * from core.privacy_requests'),/permission denied/);await assert.rejects(c.query('select private.p07_privacy_claim($1,$2,1)',[key(),bank()]),/FORBIDDEN/);
   const [old]=await claim(c,true,null);assert.equal(old.request.job_id,globalJob);await db.query("update private.p07_privacy_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1",[globalJob]);const [fresh]=await claim(c,true,null);assert.equal((await execute(c,old,true)).error.code,'FORBIDDEN');
   trigger='p07_privacy_'+key().replaceAll('-','');triggerTable='private.p07_lifecycle_events';
   await db.query(`create function private.${trigger}() returns trigger language plpgsql as $$begin if new.action='privacy_execute_v1' and new.detail->>'job_id'='${globalJob}' then raise exception using errcode='23514',message='synthetic privacy audit';end if;return new;end$$`);await db.query(`create trigger ${trigger} before insert on ${triggerTable} for each row execute function private.${trigger}()`);
   assert.equal((await execute(c,fresh,true)).error.code,'INTEGRITY_VIOLATION');assert.equal((await q('select state from private.p07_privacy_jobs where id=$1',[globalJob]))[0].state,'running');assert.equal((await q('select count(*)::int n from private.p07_privacy_manifests where request_id=(select request_id from private.p07_privacy_jobs where id=$1)',[globalJob]))[0].n,0);
   await db.query(`drop trigger ${trigger} on ${triggerTable}`);await db.query(`drop function private.${trigger}()`);trigger=null;
   const result=await execute(c,fresh,true);assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.data.state,'retry_wait');assert.deepEqual(await execute(c,fresh,true),result);
   const status=await must(member,'job_status_get_v1',{org_id:null,job_id:globalJob});assert.equal(status.privacy.request_state,'partial');assert.equal(status.privacy.completed_at,null);assert.deepEqual(new Set(status.privacy.pending_scopes),new Set(['database','auth','storage','exports','backups']));
   assert.equal((await q('select count(*)::int n from core.operation_receipts where operation=$1 and org_id is null and business_reference=$2',['privacy_execute_v1',result.data.result_reference.id]))[0].n,1);
   const j=(await q('select attempts,stage_runs from private.p07_privacy_jobs where id=$1',[globalJob]))[0];assert.equal(Number(j.attempts),1);assert.equal(Number(j.stage_runs),1);
   const beforeIdle=await privacyProgress(globalJob);
   trigger='p07_idle_'+key().replaceAll('-','');triggerTable='core.operation_receipts';
   await db.query(`create function private.${trigger}() returns trigger language plpgsql as $$begin
    if new.operation='privacy_execute_v1' and new.org_id is null then raise exception 'idle receipt inserted';end if;return new;end$$`);
   await db.query(`create trigger ${trigger} before insert on ${triggerTable} for each row execute function private.${trigger}()`);
   for(let i=0;i<4;i++){await db.query("update private.p07_privacy_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1",[globalJob]);const [entry]=await claim(c,true,null);assert(entry);assert.equal((await execute(c,entry,true)).ok,true);}
   await db.query(`drop trigger ${trigger} on ${triggerTable}`);await db.query(`drop function private.${trigger}()`);trigger=null;
   assert.equal((await q('select state from private.p07_privacy_jobs where id=$1',[globalJob]))[0].state,'retry_wait');
   assert.deepEqual(await privacyProgress(globalJob),beforeIdle,'unchanged account evidence must not create progress');
  });
  await t.test('organization deletion requires all-data preview and native proof; its progress preserves global accounts',async()=>{
   const contactPerson=(await must(owner,'person_create_v1',{org_id:org,center_id:center,display_name:'Synthetic disposable contact',contacts:[]},key())).primary_id;
   const email='disposable-'+key()+'@ftksaas.invalid',first=key(),second=key(),otherContact=key(),hold=key();
   const outsider=await authUser('p07-contact-control'),outsiderAccount=await must(outsider,'account_get_v1');
   const otherOrg=(await must(platform,'organization_create_v1',{verified_account_id:outsiderAccount.id,name:'Synthetic other P07 tenant',initial_plan_id:plan},key())).primary_id;
   controlOrg=otherOrg;
   const otherPerson=(await q('select owner_person_id from core.organizations where id=$1',[otherOrg]))[0].owner_person_id;
   await db.query("insert into core.person_contacts(id,org_id,person_id,kind,value) values($1,$2,$3,'email',$4),($5,$2,$3,'phone','+905551000901'),($6,$7,$8,'email',$4)",[first,org,contactPerson,email,second,otherContact,otherOrg,otherPerson]);
   await db.query("insert into core.retention_holds(id,org_id,subject_table,subject_id,reason,authority_reference,review_at) values($1,$2,'core.person_contacts',$3,'Synthetic record hold','synthetic-test',clock_timestamp()-interval '1 day')",[hold,org,second]);
   const keptContacts=await q('select id from core.person_contacts where org_id=$1 and person_id=$2 order by id',[org,memberPerson]);assert(keptContacts.length>0);
   const [manager]=await q('select p.id,p.version::int version from core.organizations o join core.people p on p.org_id=o.id and p.id=o.owner_person_id where o.id=$1',[org]);
   const grantKey=key();
   const grant={org_id:org,center_id:center,person_id:manager.id,expected_version:manager.version,grants:[{permission:'sale.discount',enabled:false}]};
   const saved=await must(owner,'permission_set_v1',grant,grantKey);
   const replayed=await must(owner,'permission_set_v1',grant,grantKey);
   assert.equal(replayed.operation_id,saved.operation_id);
   assert.equal(replayed.replayed,true);
   const closingManager=await centerManager({db,owner,org,center});
   const preview=await must(owner,'organization_delete_preview_v1',{org_id:org,reason:'synthetic org deletion',all_data:true});
   const k=key(),body={org_id:org,all_data:true,preview:{id:preview.id,token:preview.token},reauth:owner.jwt};
   const deleted=await must(owner,'organization_delete_apply_v1',body,k);assert.equal((await must(owner,'organization_delete_apply_v1',body,k)).job_id,deleted.job_id);
   const altered=await call(owner,'organization_delete_apply_v1',{...body,preview:{id:preview.id,token:preview.token+'changed'}},k);assert.equal(altered.result.error.code,'IDEMPOTENCY_PAYLOAD_MISMATCH');
   await verifyOrganizationDeletionProgress({db,owner,manager:closingManager,org,center,erasure:deleted.job_id});

   const request=(await q('select request_id from private.p07_privacy_jobs where id=$1',[deleted.job_id]))[0].request_id;
   await beginBoundR2PilotErasure({db,requestId:request,orgId:org});
   const c=clients.at(-1);const [entry]=await claim(c,true,org);assert.equal(entry.request.job_id,deleted.job_id);assert.equal((await execute(c,entry,true)).ok,true);
   const scope=async()=>(await q("select scopes#>'{database,organization_contacts}' proof from private.p07_privacy_manifests where request_id=$1",[request]))[0].proof;
   const proof=()=>q('select operation_id,removed_rows from private.organization_contact_erasures where request_id=$1 order by completed_at,operation_id',[request]);
   const present=async()=>new Set((await q('select id from core.person_contacts where id=any($1::uuid[])',[[first,second,otherContact]])).map(row=>row.id));
   assert.equal((await scope()).state,'unbound');
   assert.deepEqual(await present(),new Set([first,second,otherContact]));
   assert.deepEqual(await proof(),[]);
   const role=(await c.query('select session_user as role')).rows[0].role;
   await db.query('insert into private.organization_contact_erasure_scopes values($1,$2)',[role,org]);
   await db.query("update private.p07_privacy_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1",[deleted.job_id]);
   const [bound]=await claim(c,true,org);assert.equal((await execute(c,bound,true)).ok,true);
   assert.equal((await scope()).state,'held');
   assert.deepEqual(await present(),new Set([second,otherContact]));
   assert.deepEqual((await proof()).map(row=>Number(row.removed_rows)),[1]);
   await assert.rejects(c.query('select * from private.organization_contact_erasures'),/permission denied/);
   const heldProgress=await privacyProgress(deleted.job_id);
   await db.query("update private.p07_privacy_jobs set next_attempt_at=clock_timestamp() where id=$1",[deleted.job_id]);
   const [waiting]=await claim(c,true,org);
   const peerUrl=new URL(context().env.DB_URL);peerUrl.username=c.user;peerUrl.password=c.password;
   const peer=await guard.connect(peerUrl.href);
   const [firstWait,secondWait]=await Promise.all([execute(c,waiting,true),execute(peer,waiting,true)]);
   assert.equal(firstWait.ok,true);
   assert.deepEqual(secondWait,firstWait);
   assert.deepEqual(await privacyProgress(deleted.job_id),heldProgress,'rechecking a held contact must not create progress');
   const blockedReplay=await call(owner,'permission_set_v1',grant,grantKey);
   assert.equal(blockedReplay.result.error.code,'SERVICE_UNAVAILABLE');
   const grantsAfterIdle=await q("select id,state from core.operation_receipts where org_id=$1 and operation='permission_set_v1' and business_reference=$2",[org,manager.id]);
   assert.deepEqual(grantsAfterIdle,[{id:saved.operation_id,state:'succeeded'}]);

   await db.query('delete from core.retention_holds where id=$1',[hold]);
   const [next]=await claim(c,true,org);const result=await execute(c,next,true);assert.equal(result.ok,true,JSON.stringify(result));
   assert.deepEqual(await execute(c,next,true),result);
   const releasedProgress=await privacyProgress(deleted.job_id);
   assert.equal(releasedProgress.receipts,heldProgress.receipts+1);
   assert.equal(releasedProgress.events,heldProgress.events+1);
   assert.equal(releasedProgress.stages,heldProgress.stages+1);
   assert.equal((await scope()).state,'completed');
   assert.deepEqual(await present(),new Set([otherContact]));
   const receipts=await proof();assert.deepEqual(receipts.map(row=>Number(row.removed_rows)),[1,1]);

   // A new batch can leave the exact same state and per-pass count.
   const lateContact=key(),priorScope=await scope();
   await db.query("insert into core.person_contacts(id,org_id,person_id,kind,value) values($1,$2,$3,'email',$4)",
    [lateContact,org,contactPerson,'late-'+key()+'@ftksaas.invalid']);
   await db.query('update private.p07_privacy_jobs set next_attempt_at=clock_timestamp() where id=$1',[deleted.job_id]);
   const [batch]=await claim(c,true,org);
   trigger='p07_batch_'+key().replaceAll('-','');triggerTable='private.p07_lifecycle_events';
   await db.query(`create function private.${trigger}() returns trigger language plpgsql as $$begin
    if new.action='privacy_execute_v1' and new.detail->>'job_id'='${deleted.job_id}' then
     raise exception using errcode='23514',message='synthetic late erasure failure';end if;return new;end$$`);
   await db.query(`create trigger ${trigger} before insert on ${triggerTable} for each row execute function private.${trigger}()`);
   assert.equal((await execute(c,batch,true)).error.code,'INTEGRITY_VIOLATION');
   const lateSource=()=>q('select id from core.person_contacts where org_id=$1 and id=$2',[org,lateContact]);
   assert.deepEqual(await lateSource(),[{id:lateContact}]);
   assert.deepEqual(await proof(),receipts);
   assert.deepEqual(await privacyProgress(deleted.job_id),releasedProgress);
   await db.query(`drop trigger ${trigger} on ${triggerTable}`);await db.query(`drop function private.${trigger}()`);trigger=null;
   const retried=await execute(c,batch,true);assert.equal(retried.ok,true,JSON.stringify(retried));
   assert.deepEqual(await execute(c,batch,true),retried);
   assert.deepEqual(await lateSource(),[]);
   assert.deepEqual(await scope(),priorScope);
   const batchProgress=await privacyProgress(deleted.job_id);
   assert.equal(batchProgress.receipts,releasedProgress.receipts+1);
   assert.equal(batchProgress.events,releasedProgress.events+1);
   assert.equal(batchProgress.stages,releasedProgress.stages+1);
   const committed=await proof();assert.deepEqual(committed.map(row=>Number(row.removed_rows)),[1,1,1]);
   const parents=await q("select id from core.operation_receipts where org_id=$1 and business_reference=$2 and state='succeeded' and id=any($3::uuid[])",
    [org,request,committed.map(row=>row.operation_id)]);
   assert.equal(parents.length,committed.length);
   await assert.rejects(db.query('delete from private.organization_contact_erasures where operation_id=$1',[receipts[0].operation_id]),/INTEGRITY_VIOLATION/);
   assert.deepEqual(await q('select id from core.person_contacts where org_id=$1 and person_id=$2 order by id',[org,memberPerson]),keptContacts);
   const status=await must(owner,'job_status_get_v1',{org_id:org,job_id:deleted.job_id});assert.equal(status.privacy.request_state,'partial');assert(!status.privacy.pending_scopes.includes('auth'));assert.equal(status.privacy.completed_at,null);
   assert(status.privacy.pending_scopes.includes('database'));
   assert.equal((await q('select state from core.accounts where id=$1',[account.id]))[0].state,'active');assert.equal((await call(owner,'organization_reopen_v1',{org_id:org},key())).result.ok,false);
   const invitation=key(),deliveryJob=key(),activity=key(),outcome=key(),activityHold=key();
   const recipient='synthetic-delivery-'+key()+'@ftksaas.invalid';
   await db.query("insert into core.invitations(id,org_id,center_id,person_id,email,token_hash,inviter_account_id,expires_at,state) values($1,$2,$3,$4,$5,repeat('a',64),$6,clock_timestamp(),'revoked')",[invitation,org,center,contactPerson,recipient,account.id]);
   await db.query("insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts) values($1,$2,'account_invitation',$3,'succeeded',1)",[deliveryJob,org,invitation]);
   await db.query("insert into private.invitation_deliveries(invitation_id,job_id,recipient,sealed_token) values($1,$2,$3,'synthetic serialized delivery copy')",[invitation,deliveryJob,recipient]);
   await db.query("insert into core.crm_activities(id,org_id,center_id,person_id,kind,note,outcome) values($1,$2,$3,$4,'followup','synthetic disposable note',null),($5,$2,$3,$4,'outcome','synthetic outcome note','synthetic outcome')",[activity,org,center,contactPerson,outcome]);
   await db.query("insert into core.retention_holds(id,org_id,subject_table,subject_id,reason,authority_reference,review_at) values($1,$2,'crm_activities',$3,'Synthetic CRM hold','synthetic-test',clock_timestamp()-interval '1 day')",[activityHold,org,activity]);
   const inviteEvidence=await q('select * from core.invitations where id=$1',[invitation]);
   const readActivity=async id=>(await q('select * from core.crm_activities where id=$1',[id]))[0];
   const contactActivity=await readActivity(activity),outcomeActivity=await readActivity(outcome);
   const operationalState=async()=>(await q("select scopes#>>'{database,organization_operational,state}' as state from private.p07_privacy_manifests where request_id=$1",[request]))[0].state;
   const operationalProof=()=>q('select invitation_rows::int,activity_rows::int from private.organization_operational_erasures where request_id=$1 order by completed_at,operation_id',[request]);
   assert.equal(await operationalState(),'unbound');
   await db.query('insert into private.organization_operational_erasure_scopes values($1,$2)',[role,org]);
   await db.query("update private.p07_privacy_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1",[deleted.job_id]);
   const [operations]=await claim(c,true,org);assert.equal((await execute(c,operations,true)).ok,true);
   assert.equal(await operationalState(),'held');
   assert.deepEqual(await q('select job_id,recipient,sealed_token from private.invitation_deliveries where invitation_id=$1',[invitation]),[{job_id:deliveryJob,recipient:null,sealed_token:null}]);
   assert.deepEqual(await q('select * from core.invitations where id=$1',[invitation]),inviteEvidence);
   assert.deepEqual(await readActivity(activity),contactActivity);
   assert.deepEqual(await operationalProof(),[{invitation_rows:1,activity_rows:0}]);
   await db.query('delete from core.retention_holds where id=$1',[activityHold]);
   await db.query("update private.p07_privacy_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1",[deleted.job_id]);
   const [resume]=await claim(c,true,org);const opResult=await execute(c,resume,true);assert.equal(opResult.ok,true,JSON.stringify(opResult));
   assert.deepEqual(await execute(c,resume,true),opResult);
   assert.equal(await operationalState(),'completed');
   assert.deepEqual(await readActivity(activity),{...contactActivity,note:null});
   assert.deepEqual(await readActivity(outcome),outcomeActivity);
   assert.deepEqual(await operationalProof(),[{invitation_rows:1,activity_rows:0},{invitation_rows:0,activity_rows:1}]);
   await assert.rejects(c.query('select * from private.organization_operational_erasures'),/permission denied/);
  });
  await t.test('P07 hosted lanes use separate native identities, serve global and tenant privacy in one tick and stop when disabled',async nested=>{
   const login=async lane=>{const role='ftk_ops_'+lane,password=randomBytes(24).toString('hex');hostedRoles.push(role);await db.query(`alter role ${role} password '${password}'`);const u=new URL(context().env.DB_URL);u.username=role;u.password=password;const c=await guard.connect(u.href);clients.push(c);return c;};
   const resumeBinding=await isolateOpsScopes(db);nested.after(resumeBinding);
   await db.query("insert into private.p07_worker_scopes values('ftk_ops_p07',$1)",[org]);await db.query("insert into private.p07_privacy_worker_scopes values('ftk_ops_p07_privacy',null),('ftk_ops_p07_privacy',$1)",[org]);await db.query("update private.ops_worker_health set enabled=true where lane in ('p07','p07_privacy')");
   const billing=await login('p07'),privacy=await login('p07_privacy');await assert.rejects(billing.query("select private.ops_tick_step('p07_privacy','start',null)"),/FORBIDDEN/);await assert.rejects(privacy.query('select * from private.ops_worker_health'),/permission denied/);
   await runOpsTick(billing,'p07');assert.equal((await q("select last_status from private.ops_worker_health where lane='p07'"))[0].last_status,'idle');
   await db.query("update private.p07_privacy_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1 or org_id=$2",[globalJob,org]);
   // One budgeted tick serves the global grant and the tenant grant in the same pass.
   const before=(await q("select ticks,claimed from private.ops_worker_health where lane='p07_privacy'"))[0];
   await runOpsTick(privacy,'p07_privacy');const first=(await q("select last_org,last_status,ticks,claimed,failed from private.ops_worker_health where lane='p07_privacy'"))[0];
   assert.equal(first.last_status,'succeeded');assert.equal(Number(first.ticks),Number(before.ticks)+1);assert.equal(Number(first.claimed)-Number(before.claimed),2);assert.equal(Number(first.failed),0);assert([null,org].includes(first.last_org));
   assert.deepEqual(await q("select org_id,state from private.p07_privacy_jobs where id=$1 or org_id=$2 order by org_id nulls first",[globalJob,org]),[{org_id:null,state:'retry_wait'},{org_id:org,state:'retry_wait'}]);
   // Both jobs now wait for their own retry time; the next tick visits both scopes and stays idle.
   await runOpsTick(privacy,'p07_privacy');const second=(await q("select last_status,claimed from private.ops_worker_health where lane='p07_privacy'"))[0];assert.equal(second.last_status,'idle');assert.equal(Number(second.claimed),Number(first.claimed));
   await db.query("update private.ops_worker_health set enabled=false where lane='p07_privacy'");const ticks=(await q("select ticks from private.ops_worker_health where lane='p07_privacy'"))[0].ticks;await runOpsTick(privacy,'p07_privacy');assert.equal((await q("select ticks from private.ops_worker_health where lane='p07_privacy'"))[0].ticks,ticks);
  });
  await t.test('bound account profile erasure honors non-expiring holds, rolls back late failures and preserves tenant evidence',async()=>{
   const retired=await q("select to_regclass('private.account_google_link_intents') google,to_regclass('private.account_totp_removal_intents') totp");assert.deepEqual(retired,[{google:null,totp:null}]);
   const c=await native('ftk_p07_privacy_worker',true),role=(await c.query('select session_user role')).rows[0].role;
   const request=(await q('select request_id from private.p07_privacy_jobs where id=$1',[globalJob]))[0].request_id;
   const target=memberAccount.id,skey='user:'+target,first=key(),second=key(),foreign=key(),receipt=key(),hold=key();
   await db.query('insert into private.p07_profiles values($1,$2) on conflict(account_id) do update set display_name=excluded.display_name',[target,'Synthetic erasable profile']);
   await db.query('insert into private.account_identity_names(account_id,given_name,unverified_phone) values($1,$2,$3) on conflict(account_id) do update set given_name=excluded.given_name,unverified_phone=excluded.unverified_phone',[target,'Synthetic','+905551234567']);
   await db.query("insert into private.frontend_settings(scope_key,scope,values) values($1,'user','{\"language\":\"tr\"}') on conflict(scope_key) do update set values=excluded.values",[skey]);
   await db.query("insert into core.operation_receipts(id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at) values($1,$2,'account_profile_update_v1',$3,$4,'succeeded',clock_timestamp()+interval '30 days')",[receipt,target,'a'.repeat(64),'b'.repeat(64)]);
   for(const [id,scope,body] of [[first,skey,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64')],[second,skey,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/5ncLrgAAAABJRU5ErkJggg==','base64')],[foreign,'user:'+account.id,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/5ncLrgAAAABJRU5ErkJggg==','base64')]]){
    await db.query("insert into private.settings_media_assets(id,scope_key,mime,body,checksum) values($1,$2,'image/png',$3::bytea,encode(extensions.digest($3::bytea,'sha256'),'hex'))",[id,scope,body]);
   }
   await db.query('insert into private.settings_media_current values($1,$2)',[skey,second]);
   await db.query('insert into private.settings_media_history values($1,$2,$3,$4)',[receipt,skey,first,second]);
   const preserved=await q('select id,scope_key,checksum from private.settings_media_assets where id=$1',[foreign]);
   const tenantBefore=await q('select id,state from core.people where org_id=$1 order by id',[org]);
   const targetBefore=await q('select * from core.people where org_id=$1 and id=$2',[org,memberPerson]);assert.equal(targetBefore.length,1);
   const contactsBefore=await q('select * from core.person_contacts where org_id=$1 and person_id=$2 order by id',[org,memberPerson]);assert(contactsBefore.length>0);
   const evidenceBefore=await q('select * from core.audit_events where org_id=$1 and subject_id=$2 order by id',[org,memberPerson]);assert(evidenceBefore.length>0);
   const retry=async()=>{await db.query("update private.p07_privacy_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1",[globalJob]);const [entry]=await claim(c,true,null);assert.equal(entry.request.job_id,globalJob);return entry;};
   await db.query('insert into private.account_profile_erasure_scopes values($1,$2)',[role,account.id]);
   const executeOk=async entry=>{const result=await execute(c,entry,true);assert.equal(result.ok,true,result.error?.code);return result;};
   let entry=await retry();await executeOk(entry);
   assert.equal((await must(member,'job_status_get_v1',{org_id:null,job_id:globalJob})).privacy.profile_erasure.state,'unbound');
   assert.equal((await q('select count(*)::int n from private.settings_media_assets where scope_key=$1',[skey]))[0].n,2);
   await db.query('insert into private.account_profile_erasure_scopes values($1,$2)',[role,target]);
   await db.query("insert into core.retention_holds(id,org_id,subject_table,subject_id,reason,authority_reference,review_at) values($1,null,'accounts',$2,'Synthetic explicit hold','synthetic-test',clock_timestamp()-interval '1 day')",[hold,target]);
   entry=await retry();await executeOk(entry);
   assert.equal((await must(member,'job_status_get_v1',{org_id:null,job_id:globalJob})).privacy.profile_erasure.state,'held');
   assert.equal((await q('select count(*)::int n from private.settings_media_assets where scope_key=$1',[skey]))[0].n,2);
   await db.query('delete from core.retention_holds where id=$1',[hold]);
   await db.query("insert into core.retention_holds(id,org_id,subject_table,subject_id,reason,authority_reference,review_at) values($1,$2,'settings_media_assets',$3,'Synthetic specific avatar hold','synthetic-test',clock_timestamp()-interval '1 day')",[hold,org,first]);
   entry=await retry();await executeOk(entry);
   assert.equal((await must(member,'job_status_get_v1',{org_id:null,job_id:globalJob})).privacy.profile_erasure.state,'held');
   assert.equal((await q('select count(*)::int n from private.settings_media_assets where scope_key=$1',[skey]))[0].n,2);
   await db.query('delete from core.retention_holds where id=$1',[hold]);
   await assert.rejects(c.query('select private.account_profile_erasure($1)',[request]),/permission denied/);
   await c.query("select set_config('ftk.profile_erasure_request',$1,false)",[request]);
   await assert.rejects(c.query('delete from private.settings_media_assets where scope_key=$1',[skey]),/permission denied/);
   entry=await retry();const lockTimeout=(await db.query('show lock_timeout')).rows[0].lock_timeout;
   await c.query('begin');
   try{
    assert.equal((await execute(c,{...entry,request:{...entry.request,lease_token:'wrong'}},true)).error.code,'FORBIDDEN');
    await executeOk(entry);
    await db.query("set lock_timeout='100ms'");
    await assert.rejects(db.query("insert into core.retention_holds(id,org_id,subject_table,subject_id,reason,authority_reference,review_at) values($1,null,'accounts',$2,'Synthetic concurrent hold','synthetic-test',clock_timestamp())",[hold,target]),error=>error.code==='55P03');
   }finally{await c.query('rollback');await db.query("select set_config('lock_timeout',$1,false)",[lockTimeout]);}
   assert.equal((await q('select count(*)::int n from private.settings_media_assets where scope_key=$1',[skey]))[0].n,2);
   trigger='profile_erase_'+key().replaceAll('-','');triggerTable='private.account_profile_erasures';
   await db.query(`create function private.${trigger}() returns trigger language plpgsql as $$begin if new.request_id='${request}'::uuid and new.completed_at is not null then raise exception using errcode='23514',message='synthetic late purge';end if;return new;end$$`);
   await db.query(`create trigger ${trigger} before update on ${triggerTable} for each row execute function private.${trigger}()`);
   assert.equal((await execute(c,entry,true)).error.code,'INTEGRITY_VIOLATION');
   assert.equal((await q('select count(*)::int n from private.settings_media_assets where scope_key=$1',[skey]))[0].n,2);
   assert.equal((await q('select count(*)::int n from private.account_profile_erasures where request_id=$1',[request]))[0].n,0);
   await db.query(`drop trigger ${trigger} on ${triggerTable}`);await db.query(`drop function private.${trigger}()`);trigger=null;
   await executeOk(entry);
   const done=(await must(member,'job_status_get_v1',{org_id:null,job_id:globalJob})).privacy;
   assert.equal(done.profile_erasure.state,'completed');assert.equal(done.profile_erasure.removed_bytes,140);assert(done.profile_erasure.removed_rows>=6);
   assert.equal(done.request_state,'partial');assert.equal(done.completed_at,null);assert.deepEqual(new Set(done.pending_scopes),new Set(['database','auth','storage','exports','backups']));
   for(const table of ['p07_profiles','account_identity_names'])assert.equal((await q('select count(*)::int n from private.'+table+' where account_id=$1',[target]))[0].n,0);
   assert.equal((await q('select count(*)::int n from private.settings_media_assets where scope_key=$1',[skey]))[0].n,0);
   assert.deepEqual(await q('select id,scope_key,checksum from private.settings_media_assets where id=$1',[foreign]),preserved);
   assert.deepEqual(await q('select id,state from core.people where org_id=$1 order by id',[org]),tenantBefore);
   assert.deepEqual(await q('select * from core.people where org_id=$1 and id=$2',[org,memberPerson]),targetBefore);
   assert.deepEqual(await q('select * from core.person_contacts where org_id=$1 and person_id=$2 order by id',[org,memberPerson]),contactsBefore);
   assert.deepEqual(await q('select * from core.audit_events where org_id=$1 and subject_id=$2 order by id',[org,memberPerson]),evidenceBefore);
   assert.equal((await q('select count(*)::int n from auth.users where id=$1',[member.id]))[0].n,1);
   const proof=await q('select * from private.account_profile_erasures where request_id=$1',[request]);
   await db.query('delete from private.account_profile_erasure_scopes where db_role=$1 and account_id=$2',[role,target]);
   await db.query("insert into core.retention_holds(id,org_id,subject_table,subject_id,reason,authority_reference,review_at) values($1,null,'accounts',$2,'Synthetic post-completion hold','synthetic-test',clock_timestamp())",[hold,target]);
   entry=await retry();await executeOk(entry);assert.deepEqual(await q('select * from private.account_profile_erasures where request_id=$1',[request]),proof);
   assert.equal((await must(member,'job_status_get_v1',{org_id:null,job_id:globalJob})).privacy.profile_erasure.state,'completed');
   await db.query('delete from core.retention_holds where id=$1',[hold]);
   await assert.rejects(db.query('delete from private.settings_media_assets where id=$1',[foreign]),/INTEGRITY_VIOLATION/);
  });
  await t.test('native principal deletion fences late holds and expired leases and rolls back provider failures',async()=>{
   const c=await native('ftk_p07_privacy_worker',true),role=(await c.query('select session_user role')).rows[0].role;
   const request=(await q('select request_id from private.p07_privacy_jobs where id=$1',[globalJob]))[0].request_id,hold=key();
   await db.query("update private.p07_privacy_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1",[globalJob]);
   const [entry]=await claim(c,true,null);assert.equal(entry.request.job_id,globalJob);
   const prepare=async()=>(await c.query('select private.p07_auth_erasure_prepare($1) result',[entry.request])).rows[0].result;
   assert.equal((await prepare()).state,'unbound');
   await db.query('insert into private.account_auth_erasure_scopes(db_role,account_id,provider_origin) values($1,$2,$3)',[role,memberAccount.id,new URL(context().env.API_URL).origin]);
   const flow=key(),foreignFlow=key(),ownAudit=key(),actorAudit=key(),subjectAudit=key(),foreignAudit=key(),stable=key();
   const token=key(),foreignToken=key();
   const ownSecurityEvent=key(),foreignSecurityEvent=key();
   for(const [id,actorId,sessionId] of [[ownSecurityEvent,memberAccount.id,member.session_id],[foreignSecurityEvent,account.id,owner.session_id]]){
    const operationId=key(),hash=operationId.replaceAll('-','').repeat(2);
    await db.query("insert into core.operation_receipts(id,actor_account_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at) values($1,$2,$3,'account_session_label_v1',$4,$4,'succeeded',clock_timestamp()+interval '30 days')",[operationId,actorId,actorId,hash]);
    await db.query("insert into private.account_security_events(id,account_id,operation_id,action,session_id,affected_count) values($1,$2,$3,'session_labelled',$4,1)",[id,actorId,operationId,sessionId]);
   }
   const ownSessionAudit=key(),foreignSessionAudit=key();
   for(const [id,actorId,sessionId] of [[ownSessionAudit,memberAccount.id,member.session_id],[foreignSessionAudit,account.id,owner.session_id]]){
    await db.query("insert into core.audit_events(id,org_id,actor_account_id,action,subject_table,subject_id) values($1,$2,$3,'account_session_label_v1','accounts',$3)",[id,org,actorId]);
    await db.query("insert into private.audit_event_sessions(audit_event_id,org_id,account_id,session_id,session_started_at,device) values($1,$2,$3,$4,clock_timestamp(),'Synthetic device')",[id,org,actorId,sessionId]);
   }
   const sessionAudit=async id=>(await q('select session_id,session_started_at,device from private.audit_event_sessions where audit_event_id=$1',[id]))[0];
   const foreignSessionAuditBefore=await sessionAudit(foreignSessionAudit);
   const signIns=account=>q('select id,at,session_id,device from private.account_sign_ins where account_id=$1 order by id',[account]);
   const ownSignIns=await signIns(memberAccount.id),foreignSignIns=await signIns(account.id);assert(ownSignIns.some(x=>x.session_id===member.session_id)&&foreignSignIns.length);
   const linkUsage=account=>q('select u.link_id,u.last_used_on::text from private.account_link_usage u join core.account_links l on l.id=u.link_id where l.account_id=$1 order by u.link_id',[account]);
   await db.query("insert into private.account_link_usage(link_id,last_used_on) select id,'2026-12-01' from core.account_links where account_id=any($1::uuid[]) on conflict(link_id) do nothing",[[memberAccount.id,account.id]]);
   const foreignLinkUsage=await linkUsage(account.id);assert((await linkUsage(memberAccount.id)).length&&foreignLinkUsage.length);
   const securityEvent=async id=>(await q('select * from private.account_security_events where id=$1',[id]))[0];
   const ownSecurityBefore=await securityEvent(ownSecurityEvent),foreignSecurityBefore=await securityEvent(foreignSecurityEvent);
   await assert.rejects(db.query('update private.account_security_events set session_id=null where id=$1',[ownSecurityEvent]),/INTEGRITY_VIOLATION/);
   for(const [id,user] of [[token,member.id],[foreignToken,owner.id]])await db.query(
    "insert into auth.one_time_tokens(id,user_id,token_type,token_hash,relates_to) values($1,$2,'recovery_token',$3,$4)",
    [id,user,'synthetic-'+id,'synthetic-recovery-'+id]
   );
   for(const [id,user] of [[flow,member.id],[foreignFlow,owner.id]])await db.query("insert into auth.flow_state(id,user_id,auth_code,provider_type,authentication_method,provider_access_token,created_at,updated_at) values($1,$2,$3,'email','email',$4,clock_timestamp(),clock_timestamp())",[id,user,'synthetic-'+id,'synthetic-provider-token']);
   await db.query("insert into auth.refresh_tokens(token,user_id,session_id,revoked,created_at,updated_at) values($1,$2,null,true,clock_timestamp(),clock_timestamp())",['synthetic-retired-'+key(),member.id]);
   const auditRows=[
    [ownAudit,{actor_id:member.id,actor_username:member.email,actor_name:'Synthetic deleted name',action:'login',traits:{user_id:member.id,user_email:member.email,user_phone:'synthetic-phone',factor_id:stable}},'192.0.2.1'],
    [actorAudit,{actor_id:member.id,actor_username:member.email,action:'user_modified',traits:{user_id:owner.id,user_email:owner.email,identity_id:stable},other_evidence:{preserve:true}},'192.0.2.2'],
    [subjectAudit,{actor_id:owner.id,actor_username:owner.email,action:'user_modified',traits:{user_id:member.id,user_email:member.email,user_phone:'synthetic-phone',identity_id:stable},other_evidence:{preserve:true}},'192.0.2.3'],
    [foreignAudit,{actor_id:owner.id,actor_username:owner.email,action:'login',traits:{factor_id:stable}},'192.0.2.4']
   ];
   for(const [id,payload,ip] of auditRows)await db.query('insert into auth.audit_log_entries(id,payload,ip_address,created_at) values($1,$2,$3,clock_timestamp())',[id,payload,ip]);
   const residueState=async()=>({flows:await q('select id from auth.flow_state where id=any($1::uuid[]) order by id',[[flow,foreignFlow]]),audit:await q("select id,encode(extensions.digest(to_jsonb(e)::text,'sha256'),'hex') hash from auth.audit_log_entries e where id=any($1::uuid[]) order by id",[auditRows.map(x=>x[0])]),proofs:await q('select count(*)::int n from private.account_auth_residue_erasures where request_id=$1',[request])});
   const tokenIds=()=>q('select id from auth.one_time_tokens where id=any($1::uuid[]) order by id',[[token,foreignToken]]);
   const tokensBefore=await tokenIds();
   const residueBefore=await residueState();
   await assert.rejects(c.query('select private.account_auth_residue_erasure($1,$2,false)',[request,role]),/permission denied/);
   assert.equal((await prepare()).state,'ready');
   const {env}=context(),endpoint=env.API_URL+'/auth/v1/admin/users/'+member.id;
   const headers={apikey:env.SERVICE_ROLE_KEY,authorization:'Bearer '+env.SERVICE_ROLE_KEY,'content-type':'application/json'};
   const remove=async()=>{
    const response=await fetch(endpoint,{method:'DELETE',headers,body:JSON.stringify({should_soft_delete:false}),signal:AbortSignal.timeout(15000)});
    if(!response.ok)assert.deepEqual(await residueState(),residueBefore,'Auth residues, audit fields and receipt must also roll back');
    return response;
   };
   const nativeCounts=async()=>(await q('select (select count(*)::int from auth.users where id=$1) users,(select count(*)::int from auth.identities where user_id=$1) identities,(select count(*)::int from auth.sessions where user_id=$1) sessions,(select count(*)::int from auth.refresh_tokens where user_id=$1::text) refresh_tokens',[member.id]))[0];
   const nativeBefore=await nativeCounts();assert(nativeBefore.sessions>0);assert(nativeBefore.refresh_tokens>0,'Real native login must exercise users -> sessions -> refresh_tokens cascades');
   const rejected=async()=>{const r=await remove();assert.equal(r.ok,false,'Native provider must reject fenced deletion');await r.body?.cancel();assert.equal((await q('select count(*)::int n from auth.users where id=$1',[member.id]))[0].n,1);assert.deepEqual(await nativeCounts(),nativeBefore,'Rejected native deletion must roll back all Auth cascades');};
   await db.query("insert into core.retention_holds(id,subject_table,subject_id,reason,authority_reference,review_at) values($1,'accounts',$2,'Synthetic late Auth hold','synthetic-test',clock_timestamp()-interval '1 day')",[hold,memberAccount.id]);
   assert.equal((await prepare()).state,'held');await rejected();
   await db.query('delete from core.retention_holds where id=$1',[hold]);
   for(const [table,id] of [['flow_state',flow],['audit_log_entries',subjectAudit],['one_time_tokens',token],['auth.one_time_tokens',token]]){
    await db.query("insert into core.retention_holds(id,org_id,subject_table,subject_id,reason,authority_reference,review_at) values($1,$2,$3,$4,'Synthetic exact Auth hold','synthetic-test',clock_timestamp()-interval '1 day')",[hold,org,table,id]);
    assert.equal((await prepare()).state,'held');await rejected();
    assert.deepEqual(await tokenIds(),tokensBefore);
    await db.query('delete from core.retention_holds where id=$1',[hold]);
   }
   await db.query("update private.account_auth_erasure_permits set expires_at=clock_timestamp()-interval '1 second' where request_id=$1",[request]);await rejected();
   assert.equal((await prepare()).state,'ready');
   trigger='auth_erase_'+key().replaceAll('-','');triggerTable='private.account_auth_erasures';
   await db.query(`create function private.${trigger}() returns trigger language plpgsql as $$begin if new.request_id='${request}'::uuid then raise exception using errcode='23514',message='synthetic late Auth proof';end if;return new;end$$`);
   await db.query(`create trigger ${trigger} before insert on ${triggerTable} for each row execute function private.${trigger}()`);
   await rejected();assert.equal((await q('select count(*)::int n from private.account_auth_erasures where request_id=$1',[request]))[0].n,0);
   assert.deepEqual(await tokenIds(),tokensBefore);
   await db.query(`drop trigger ${trigger} on ${triggerTable}`);await db.query(`drop function private.${trigger}()`);trigger=null;
   await db.query("insert into core.retention_holds(id,org_id,subject_table,subject_id,reason,authority_reference,review_at) values($1,$2,'auth.one_time_tokens',$3,'Synthetic unrelated Auth hold','synthetic-test',clock_timestamp())",[hold,org,foreignToken]);
   const result=await eraseNativeAccount({db:c,request:entry.request,apiUrl:env.API_URL,serviceKey:env.SERVICE_ROLE_KEY});assert.equal(result.state,'completed');
   assert.deepEqual(await tokenIds(),[{id:foreignToken}]);
   await db.query('delete from core.retention_holds where id=$1',[hold]);
   for(const table of ['users','identities','sessions','mfa_factors'])assert.equal((await q('select count(*)::int n from auth.'+table+' where '+(table==='users'?'id':'user_id')+'=$1',[member.id]))[0].n,0);
   assert.equal((await q('select count(*)::int n from auth.refresh_tokens where user_id=$1',[member.id]))[0].n,0);
   assert.equal((await q('select count(*)::int n from auth.users where id=$1',[owner.id]))[0].n,1);
   const login=await fetch(env.API_URL+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:env.ANON_KEY,'content-type':'application/json'},body:JSON.stringify({email:member.email,password:member.password}),signal:AbortSignal.timeout(15000)});assert.equal(login.ok,false);await login.body?.cancel();
   assert.equal((await call(member,'account_get_v1')).result.ok,false);

   assert.deepEqual(await q('select id from auth.flow_state where id=any($1::uuid[])',[[flow,foreignFlow]]),[{id:foreignFlow}]);
   const audit=async id=>(await q('select payload::jsonb payload,ip_address from auth.audit_log_entries where id=$1',[id]))[0];
   const own=await audit(ownAudit);assert.equal(own.payload.actor_username,undefined);assert.equal(own.payload.actor_name,undefined);assert.deepEqual(own.payload.traits,{user_id:member.id,factor_id:stable});assert.equal(own.ip_address,'');
   const actor=await audit(actorAudit);assert.equal(actor.payload.actor_username,undefined);assert.deepEqual(actor.payload.traits,auditRows[1][1].traits);assert.deepEqual(actor.payload.other_evidence,{preserve:true});
   const subject=await audit(subjectAudit);assert.equal(subject.payload.actor_username,owner.email);assert.deepEqual(subject.payload.traits,{user_id:member.id,identity_id:stable});assert.equal(subject.ip_address,'192.0.2.3');
   assert.deepEqual(await audit(foreignAudit),{payload:auditRows[3][1],ip_address:'192.0.2.4'});
   const residueProof=(await q('select flow_rows,refresh_rows,audit_rows from private.account_auth_residue_erasures where request_id=$1',[request]))[0];assert.equal(Number(residueProof.flow_rows),1);assert.equal(Number(residueProof.refresh_rows),1);assert(Number(residueProof.audit_rows)>=3);
   await assert.rejects(db.query('delete from private.account_auth_residue_erasures where request_id=$1',[request]),/INTEGRITY_VIOLATION/);
   const proof=await q('select * from private.account_auth_erasures where request_id=$1',[request]);assert.equal(proof.length,1);
   assert.deepEqual(await eraseNativeAccount({db:c,request:entry.request,apiUrl:env.API_URL,serviceKey:env.SERVICE_ROLE_KEY}),{state:'completed'});
   await assert.rejects(db.query('delete from private.account_auth_erasures where request_id=$1',[request]),/INTEGRITY_VIOLATION/);
   await db.query("insert into core.retention_holds(id,org_id,subject_table,subject_id,reason,authority_reference,review_at) values($1,$2,'private.account_security_events',$3,'Synthetic security event hold','synthetic-test',clock_timestamp()-interval '1 day')",[hold,org,ownSecurityEvent]);
   assert.equal((await execute(c,entry,true)).ok,true);
   const manifest=(await q('select scopes from private.p07_privacy_manifests where request_id=$1',[request]))[0].scopes;
   assert.equal(manifest.auth.principal_erasure.state,'completed');assert.equal(manifest.auth.state,'pending');
   assert.equal(manifest.auth.residue_erasure.state,'completed');
   assert.equal((await q('select state from core.privacy_requests where id=$1',[request]))[0].state,'partial');
   assert.equal(manifest.database.security_history.state,'held');
   assert.deepEqual(await securityEvent(ownSecurityEvent),ownSecurityBefore);
   await db.query('delete from core.retention_holds where id=$1',[hold]);
   await db.query("update private.p07_privacy_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1",[globalJob]);
   const [securityEntry]=await claim(c,true,null);assert.equal(securityEntry.request.job_id,globalJob);
   const securityPass=await execute(c,securityEntry,true);assert.equal(securityPass.ok,true);
   assert.deepEqual(await securityEvent(ownSecurityEvent),{...ownSecurityBefore,session_id:null});
   assert.deepEqual(await securityEvent(foreignSecurityEvent),foreignSecurityBefore);
   assert.deepEqual(await sessionAudit(ownSessionAudit),{session_id:null,session_started_at:null,device:null});
   assert.deepEqual(await signIns(memberAccount.id),ownSignIns.map(x=>({...x,session_id:null,device:null})));assert.deepEqual(await signIns(account.id),foreignSignIns);
   assert.deepEqual(await linkUsage(memberAccount.id),[]);assert.deepEqual(await linkUsage(account.id),foreignLinkUsage);
   assert.deepEqual(await sessionAudit(foreignSessionAudit),foreignSessionAuditBefore);
   assert.deepEqual(await execute(c,securityEntry,true),securityPass);
   const securityProof=(await q('select minimized_rows from private.account_security_history_minimizations where request_id=$1',[request]))[0];
   assert.equal(Number(securityProof.minimized_rows),1);
   await assert.rejects(db.query('delete from private.account_security_history_minimizations where request_id=$1',[request]),/INTEGRITY_VIOLATION/);
   const beforeResidueRecheck=await privacyProgress(globalJob);
   await db.query('update private.p07_privacy_jobs set next_attempt_at=clock_timestamp() where id=$1',[globalJob]);
   const [recheck]=await claim(c,true,null);assert.equal((await execute(c,recheck,true)).ok,true);
   assert.deepEqual(await privacyProgress(globalJob),beforeResidueRecheck,'a fresh Auth check time is not erasure evidence');
   // Trigger depth is not worker identity. A second global worker without the
   // exact Auth target binding must not borrow the original permit's role.
   const unbound=await native('ftk_p07_privacy_worker',true),late=key();
   await db.query('insert into auth.audit_log_entries(id,payload,ip_address,created_at) values($1,$2,$3,clock_timestamp())',[late,{actor_id:member.id,actor_username:member.email,action:'login'},'192.0.2.9']);
   await db.query("update private.p07_privacy_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1",[globalJob]);
   const [unboundEntry]=await claim(unbound,true,null);assert.equal(unboundEntry.request.job_id,globalJob);
   await unbound.query('create temp table p07_residue_attempt(payload jsonb)');
   await unbound.query(`create function pg_temp.p07_residue_attempt() returns trigger language plpgsql as $$begin perform private.p07_privacy_execute(new.payload,array[${bank().map(id=>"'"+id+"'").join(',')}]::uuid[]);return new;end$$`);
   await unbound.query('create trigger p07_residue_attempt before insert on p07_residue_attempt for each row execute function pg_temp.p07_residue_attempt()');
   await unbound.query('insert into p07_residue_attempt values($1)',[unboundEntry.request]);
   assert.equal((await audit(late)).payload.actor_username,member.email);
   const deniedManifest=(await q('select scopes from private.p07_privacy_manifests where request_id=$1',[request]))[0].scopes;
   assert.equal(deniedManifest.auth.residue_erasure.state,'unbound');
   assert.equal(deniedManifest.database.security_history.state,'unbound');
   await unbound.query('drop table p07_residue_attempt');await unbound.query('drop function pg_temp.p07_residue_attempt()');
  });
  await t.test('native contact and Storage receipts block pre-erasure restore and preserve the control object',{timeout:120000},verifyNativeStorageErasure);
  await t.test('organization DB and Storage discharge the same isolated deletion request',{timeout:180000},verifyOrganizationErasure);
  await t.test('a member deletion request runs by itself through native Auth to its closing receipt',{timeout:120000},()=>verifyAccountErasureCompletion({db,connect:url=>guard.connect(url)}));
  await t.test('a shared native identity keeps the other tenant copy after scoped projection erasure',async()=>{
   const c=await native('ftk_p07_privacy_worker'),role=(await c.query('select session_user as role')).rows[0].role;
   const {owner_person_id:ownerPerson}=(await q('select owner_person_id from core.organizations where id=$1',[org]))[0];
   const foreignPerson=key();
   await db.query("insert into core.people(id,org_id,display_name,state) values($1,$2,'Synthetic shared identity','active')",[foreignPerson,controlOrg]);
   await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',clock_timestamp())",[key(),controlOrg,account.id,foreignPerson]);
   const mapEmail=async(tenant,person)=>{
    const projection=(await q("select contact_id from private.account_contact_projections where org_id=$1 and person_id=$2 and account_id=$3 and kind='email'",[tenant,person,account.id]))[0];
    if(projection)return projection.contact_id;
    const id=key();
    await db.query("insert into core.person_contacts(id,org_id,person_id,kind,value,verified_at) values($1,$2,$3,'email',$4,clock_timestamp())",[id,tenant,person,owner.email]);
    await db.query("insert into private.account_contact_projections values($1,$2,'email',$3,$4)",[tenant,person,account.id,id]);
    return id;
   };
   const own=await mapEmail(org,ownerPerson),foreign=await mapEmail(controlOrg,foreignPerson),hold=key();
   const job=(await q('select id,request_id from private.p07_privacy_jobs where org_id=$1',[org]))[0];
   const scope=async()=>(await q("select scopes#>>'{database,organization_contact_projections,state}' as state from private.p07_privacy_manifests where request_id=$1",[job.request_id]))[0].state;
   const next=async()=>{
    await db.query("update private.p07_privacy_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1",[job.id]);
    const [entry]=await claim(c,true,org);
    assert.equal(entry.request.job_id,job.id);
    return entry;
   };
   const ids=async()=>new Set((await q('select contact_id from private.account_contact_projections where contact_id=any($1::uuid[])',[[own,foreign]])).map(r=>r.contact_id));
   assert.equal((await execute(c,await next(),true)).ok,true);
   assert.equal(await scope(),'unbound');
   await assert.rejects(db.query('delete from core.person_contacts where id=$1',[own]),/FORBIDDEN/);
   await db.query('insert into private.organization_projected_contact_erasure_scopes values($1,$2)',[role,org]);
   await db.query("insert into core.retention_holds(id,org_id,subject_table,subject_id,reason,authority_reference,review_at) values($1,null,'accounts',$2,'Synthetic shared identity hold','synthetic-test',clock_timestamp()-interval '1 day')",[hold,account.id]);
   assert.equal((await execute(c,await next(),true)).ok,true);
   assert.equal(await scope(),'held');
   assert.deepEqual(await ids(),new Set([own,foreign]));
   await db.query('delete from core.retention_holds where id=$1',[hold]);
   const erase=await next(),result=await execute(c,erase,true);
   assert.equal(result.ok,true,JSON.stringify(result));
   assert.deepEqual(await execute(c,erase,true),result);
   assert.equal(await scope(),'completed');
   assert.deepEqual(await ids(),new Set([foreign]));
   assert.deepEqual(await q('select id from core.person_contacts where id=any($1::uuid[])',[[own,foreign]]),[{id:foreign}]);
   assert.equal((await must(owner,'account_get_v1')).id,account.id);
   const receipts=await q('select operation_id,removed_rows::int from private.organization_projected_contact_erasures where request_id=$1',[job.request_id]);
   assert.deepEqual(receipts.map(r=>r.removed_rows),[1]);
   await assert.rejects(db.query('delete from private.organization_projected_contact_erasures where operation_id=$1',[receipts[0].operation_id]),/INTEGRITY_VIOLATION/);
  });
 }finally{
  if(trigger){await db.query(`drop trigger if exists ${trigger} on ${triggerTable}`);await db.query(`drop function if exists private.${trigger}()`);}
  for(const c of clients)if(!c._ending)await c.end();
  for(const role of hostedRoles){await db.query('delete from private.p07_worker_scopes where db_role=$1',[role]);await db.query('delete from private.p07_privacy_worker_scopes where db_role=$1',[role]);await db.query(`alter role ${role} password null`);}
  await db.query("update private.ops_worker_health set enabled=false where lane in ('p07','p07_privacy')");
  for(const role of roles)await db.query('delete from private.organization_contact_erasure_scopes where db_role=$1',[role]);
  for(const role of roles)await db.query('delete from private.organization_operational_erasure_scopes where db_role=$1',[role]);
  for(const role of roles)await db.query('delete from private.organization_projected_contact_erasure_scopes where db_role=$1',[role]);
  // These roles only receive group membership. DROP ROLE rejects unexpected owned objects/direct grants.
  for(const role of roles){await db.query('delete from private.account_auth_erasure_permits where db_role=$1',[role]);await db.query('delete from private.account_auth_erasure_scopes where db_role=$1',[role]);await db.query('delete from private.account_profile_erasure_scopes where db_role=$1',[role]);await db.query('delete from private.p07_worker_scopes where db_role=$1',[role]);await db.query('delete from private.p07_privacy_worker_scopes where db_role=$1',[role]);await step('cleanup.drop-role',()=>db.query(`drop role ${role}`));}
  await db.end();
 }
});
