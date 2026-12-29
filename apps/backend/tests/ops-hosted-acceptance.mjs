// Existing registry shard: real LOGIN roles, native cron command and durable recovery.
import test from 'node:test';import assert from 'node:assert/strict';import pg from 'pg';import {randomBytes} from 'node:crypto';
import {connect,runOpsTick} from '../scripts/db.mjs';import {newUuidV7 as key} from '../scripts/uuid.mjs';import {authUser,fixturePlatform,must,call,context} from './api-client.mjs';
import {isolateOpsScopes} from './ops-scope-fixture.mjs';import {readFileSync} from 'node:fs';
test('O01 p07 native scheduler applies one due Pro boundary without renewal or email and restores its fixture',async()=>{
 const db=await connect(),password=randomBytes(24).toString('hex');let worker,org,before,health,armed=false,roleTouched=false;
 const resumeBinding=await isolateOpsScopes(db);
 const read=async()=> (await db.query('select to_jsonb(s) value from core.saas_subscriptions s where org_id=$1',[org])).rows[0].value;
 const money=async()=> (await db.query('select count(*)::int payments,coalesce(sum(amount_minor),0)::text amount,(select count(*)::int from private.p07_payment_allocations a where a.payment_id in (select id from core.saas_payment_verifications where org_id=$1)) allocations from core.saas_payment_verifications where org_id=$1',[org])).rows[0];
 try{
  const {platform,plan}=await fixturePlatform(),owner=await authUser('o01-p07-owner');
  const proPlan=key();
  await db.query("insert into core.saas_plan_versions(id,name,effective_at,price_minor,currency,period,limits,features) select $2,'pro',effective_at,price_minor,currency,period,limits,features from core.saas_plan_versions where id=$1",[plan,proPlan]);
  const account=await must(owner,'account_get_v1');
  org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Synthetic O01 p07',initial_plan_id:proPlan},key())).primary_id;
  const payment=await must(owner,'saas_payment_submit_v1',{org_id:org,amount_minor:'1000',currency:'TRY',reference:'synthetic O01 p07 initial',occurred_at:new Date().toISOString()},key());
  await must(platform,'saas_payment_verify_v1',{org_id:org,payment_id:payment.primary_id,accepted:true},key());
  before=await read();assert.equal(before.state,'active');assert.equal((await must(owner,'subscription_get_v1',{org_id:org})).plan,'pro');const financial=await money();
  health=(await db.query("select enabled,claimed,succeeded,failed from private.ops_worker_health where lane='p07'")).rows[0];
  assert.equal((await db.query("select rolpassword is null empty from pg_authid where rolname='ftk_ops_p07'")).rows[0].empty,true);
  assert.equal((await db.query("select count(*)::int n from private.p07_worker_scopes where db_role='ftk_ops_p07'")).rows[0].n,0);
  await db.query(`alter role ftk_ops_p07 password '${password}'`);roleTouched=true;
  await db.query("insert into private.p07_worker_scopes values('ftk_ops_p07',$1)",[org]);
  await db.query("update private.ops_worker_health set enabled=true where lane='p07'");
  const changed=await db.query("update core.saas_subscriptions set starts_at=least(starts_at,clock_timestamp()-interval '1 day'),period_end=clock_timestamp()-interval '1 minute',cancel_at_period_end=true,version=version+1 where id=$1 and version=$2 returning id",[before.id,before.version]);
  assert.equal(changed.rowCount,1);armed=true;
  const url=new URL(context().env.DB_URL);assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname));url.username='ftk_ops_p07';url.password=password;
  worker=new pg.Client({connectionString:url.href});await worker.connect();
  assert.equal((await worker.query('select session_user role')).rows[0].role,'ftk_ops_p07');
  await runOpsTick(worker,'p07');
  const ended=await read();assert.equal(ended.state,'ended');assert.equal(Number(ended.version),Number(before.version)+2);
  assert.equal((await must(owner,'subscription_get_v1',{org_id:org})).state,'ended');
  const jobs=(await db.query("select o.id,o.state,o.attempts::int from core.outbox_jobs o join private.p07_jobs j on j.job_id=o.id where j.org_id=$1 and j.operation='subscription_boundary_apply_v1'",[org])).rows;
  assert.equal(jobs.length,1);assert.equal(jobs[0].state,'succeeded');assert.equal(jobs[0].attempts,1);
  const after=(await db.query("select claimed,succeeded,failed from private.ops_worker_health where lane='p07'")).rows[0];
  assert.equal(Number(after.claimed)-Number(health.claimed),1);assert.equal(Number(after.succeeded)-Number(health.succeeded),1);assert.equal(after.failed,health.failed);
  await runOpsTick(worker,'p07');assert.deepEqual(await read(),ended);assert.deepEqual(await money(),financial);
  assert.equal((await db.query("select count(*)::int n from core.outbox_jobs where org_id=$1 and kind='transactional_email'",[org])).rows[0].n,0);
  assert.equal((await db.query("select count(*)::int n from core.audit_events where org_id=$1 and action='subscription_boundary_apply_v1'",[org])).rows[0].n,1);
 }finally{
  try{
   if(worker)await worker.end();
   if(armed){
    const restored=await db.query("update core.saas_subscriptions set starts_at=$3,period_end=$4,grace_until=$5,cancel_at_period_end=$6,state=$7,version=version+1 where id=$1 and version in ($2::bigint+1,$2::bigint+2) returning id",[before.id,before.version,before.starts_at,before.period_end,before.grace_until,before.cancel_at_period_end,before.state]);
    assert.equal(restored.rowCount,1);
    const restoredRow=await read();for(const field of ['starts_at','period_end','grace_until','cancel_at_period_end','state','plan_version_id'])assert.equal(restoredRow[field],before[field]);
   }
  }finally{
   try{
    await resumeBinding();
    if(org)await db.query("delete from private.p07_worker_scopes where db_role='ftk_ops_p07' and org_id=$1",[org]);
    if(health)await db.query("update private.ops_worker_health set enabled=$1 where lane='p07'",[health.enabled]);
   }finally{try{if(roleTouched)await db.query('alter role ftk_ops_p07 password null');}finally{await db.end();}}
  }
 }
});
test('WF20 organization creation and confirmed deletion bind exactly the lanes they need',async t=>{
 const db=await connect(),q=async(sql,args=[])=>(await db.query(sql,args)).rows;
 const lanes=['p01','p05','p06','p07','p07_privacy'],ordinary=lanes.slice(0,4);let trigger,worker;
 const bound=async org=>(await q(lanes.map(lane=>`select '${lane}' lane,db_role from private.${lane}_worker_scopes where org_id=$1`).join(' union all ')+' order by 1,2',[org])).map(r=>[r.lane,r.db_role]);
 const expected=names=>names.map(lane=>[lane,'ftk_ops_'+lane]);
 const coverage=async()=>(await db.query(readFileSync(new URL('../scripts/ops-worker-coverage.sql',import.meta.url),'utf8'))).map(r=>r.rows);
 try{
  const {platform,plan}=await fixturePlatform(),owner=await authUser('ops-bind-owner'),other=await authUser('ops-bind-other');
  const account=await must(owner,'account_get_v1'),otherAccount=await must(other,'account_get_v1');
  const create=(id,name,operation=key())=>call(platform,'organization_create_v1',{verified_account_id:id,name,initial_plan_id:plan},operation);
  const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Synthetic bound tenant',initial_plan_id:plan},key())).primary_id;
  await t.test('creation binds the four ordinary lanes and never the erasure lane',async()=>{
   assert.deepEqual(await bound(org),expected(ordinary));
   for(const lane of lanes)await assert.rejects(db.query(`begin;set local role service_role;insert into private.${lane}_worker_scopes values('ftk_ops_${lane}','${org}')`),/permission denied/).finally(()=>db.query('rollback'));
   for(const name of ['bind_new_organization_workers','bind_organization_erasure_worker'])for(const role of ['anon','authenticated','service_role'])
    assert.equal((await q('select has_function_privilege($1,$2,$3) ok',[role,`private.${name}()`,'execute']))[0].ok,false);
  });
  await t.test('a failed binding rolls back the organization; the same command then succeeds once',async()=>{
   const operation=key(),name='Synthetic atomic '+operation;trigger='ops_bind_'+key().replaceAll('-','');
   await db.query(`create function private.${trigger}() returns trigger language plpgsql as $$begin if exists(select 1 from core.organizations where id=new.org_id and name='${name}') then raise exception using errcode='23514',message='synthetic binding failure';end if;return new;end$$`);
   await db.query(`create trigger ${trigger} before insert on private.p07_worker_scopes for each row execute function private.${trigger}()`);
   const failed=await create(otherAccount.id,name,operation);assert.equal(failed.result.ok,false);
   assert.equal((await q('select count(*)::int n from core.organizations where name=$1',[name]))[0].n,0);
   await db.query(`drop trigger ${trigger} on private.p07_worker_scopes`);await db.query(`drop function private.${trigger}()`);trigger=null;
   const created=await create(otherAccount.id,name,operation);assert.equal(created.result.ok,true,JSON.stringify(created.result));
   const replay=await create(otherAccount.id,name,operation);assert.equal(replay.result.data.primary_id,created.result.data.primary_id);
   assert.deepEqual(await bound(created.result.data.primary_id),expected(ordinary));
  });
  await t.test('coverage lists an organization that lost a lane',async()=>{
   assert.equal((await coverage())[1].some(r=>r.org_id===org),false);
   await db.query('delete from private.p05_worker_scopes where org_id=$1',[org]);
   assert.deepEqual((await coverage())[1].find(r=>r.org_id===org)?.missing_lanes,['p05']);
   await db.query("insert into private.p05_worker_scopes values('ftk_ops_p05',$1)",[org]);
  });
  await t.test('confirmed deletion binds only that organization and still erases nothing before the register starts',async()=>{
   await db.query('insert into private.p07_lifecycle_config values(true,300) on conflict(singleton) do update set reauth_max_age_seconds=excluded.reauth_max_age_seconds');
   const control=(await q("select org_id from private.p07_privacy_worker_scopes where db_role='ftk_ops_p07_privacy' order by 1")).map(r=>r.org_id);
   const preview=await must(owner,'organization_delete_preview_v1',{org_id:org,all_data:true,reason:org});
   assert.deepEqual(await bound(org),expected(ordinary));
   const {job_id:job}=await must(owner,'organization_delete_apply_v1',{org_id:org,all_data:true,preview:{id:preview.id,token:preview.token},reauth:owner.jwt},key());
   assert.deepEqual(await bound(org),expected(lanes));
   const granted=(await q("select org_id from private.p07_privacy_worker_scopes where db_role='ftk_ops_p07_privacy' order by 1")).map(r=>r.org_id);
   assert.deepEqual(granted.filter(id=>!control.includes(id)),[org]);
   const password=randomBytes(24).toString('hex');await db.query(`alter role ftk_ops_p07_privacy password '${password}'`);
   const url=new URL(context().env.DB_URL);url.username='ftk_ops_p07_privacy';url.password=password;worker=new pg.Client({connectionString:url.href});await worker.connect();
   assert.deepEqual((await worker.query('select private.p07_privacy_claim($1,private.ops_uuid_bank(32),1) jobs',[org])).rows[0].jobs,[]);
   assert.deepEqual(await q('select state,attempts from private.p07_privacy_jobs where id=$1',[job]),[{state:'pending',attempts:0}]);
   assert.equal((await q('select name from core.organizations where id=$1',[org]))[0].name,'Synthetic bound tenant');
   const find=async()=>(await coverage())[0].find(r=>r.job_state==='pending'&&r.kind==='organization_delete'&&r.request_id===request);
   const request=(await q('select request_id from private.p07_privacy_jobs where id=$1',[job]))[0].request_id;
   const waiting=await find();assert.equal(waiting.overdue,false);assert.equal(waiting.worker_bound,true);assert.equal(waiting.register_started,false);
   assert.equal(waiting.due_at-waiting.requested_at,30*86400000);
   await db.query("update core.privacy_requests set requested_at=requested_at-interval '31 days' where id=$1",[request]);
   assert.equal((await find()).overdue,true);
   // An overdue request left behind would add a deadline email to the next suite's ticks.
   await db.query("update core.privacy_requests set requested_at=requested_at+interval '31 days' where id=$1",[request]);
  });
 }finally{
  if(worker)await worker.end();await db.query('alter role ftk_ops_p07_privacy password null');
  if(trigger){await db.query(`drop trigger if exists ${trigger} on private.p07_worker_scopes`);await db.query(`drop function if exists private.${trigger}()`);}
  await db.end();
 }
});
test('OPS-W01 native scheduler identity, bounded heartbeat and committed lease recovery',async t=>{
 const db=await connect(),password=randomBytes(24).toString('hex');let worker,trigger,night;const clients=[];
 const resumeBinding=await isolateOpsScopes(db);
 const login=async lane=>{const u=new URL(context().env.DB_URL);u.username='ftk_ops_'+lane;u.password=password;const c=new pg.Client({connectionString:u.href});await c.connect();clients.push(c);return c;};
 const q=async(sql,args=[])=> (await db.query(sql,args)).rows;
 try{
  for(const lane of ['p01','p05','p06'])await db.query(`alter role ftk_ops_${lane} password '${password}'`);
  await db.query('update private.ops_worker_health set enabled=true');
  // p06 cleanup and expiry run only in the night window; these checks run at any
  // hour, so the window covers the whole day until the finally block restores it.
  night=(await q('select night_start,night_end from private.ops_due_settings'))[0];
  await db.query("update private.ops_due_settings set night_start='00:00',night_end='23:59:59.999999'");
  await t.test('dedicated sessions heartbeat empty scopes; other lanes and tables remain denied',async()=>{
   for(const lane of ['p01','p05','p06']){const c=await login(lane);assert.equal((await c.query('select session_user role')).rows[0].role,'ftk_ops_'+lane);await c.query("set search_path=public");await runOpsTick(c,lane);assert.equal((await c.query('show search_path')).rows[0].search_path,'pg_catalog');const h=(await q('select * from private.ops_worker_health where lane=$1',[lane]))[0];assert.equal(h.last_status,'idle');assert.equal(Number(h.ticks),1);assert(h.last_finished_at);await assert.rejects(c.query('select * from core.people'),/permission denied/);await assert.rejects(c.query('select * from private.ops_worker_health'),/permission denied/);await assert.rejects(runOpsTick(c,lane==='p01'?'p06':'p01'),/FORBIDDEN/);await c.end();}
   await assert.rejects(db.query("select private.ops_begin('p06')"),/FORBIDDEN/);
  });
  await t.test('a competing worker session skips the tick while the lane lock is held',async()=>{
   const holder=await login('p06'),other=await login('p06');
   try{
    const baseline=await q("select ticks from private.ops_worker_health where lane='p06'");
    await holder.query("select pg_advisory_lock(hashtextextended('ftksaas.ops.p06',0))");
    await runOpsTick(other,'p06');
    assert.deepEqual(await q("select ticks from private.ops_worker_health where lane='p06'"),baseline);
    assert.equal((await holder.query("select pg_advisory_unlock(hashtextextended('ftksaas.ops.p06',0)) unlocked")).rows[0].unlocked,true);
    await runOpsTick(other,'p06');
    const [after]=await q("select ticks from private.ops_worker_health where lane='p06'");
    assert.equal(Number(after.ticks),Number(baseline[0].ticks)+1);
   }finally{await holder.end();await other.end();}
  });
  await t.test('server UUID bank has v7 time and variant bits, uniqueness and a hard cap',async()=>{
   const r=(await q("select count(*)::int n,count(distinct u)::int unique_n,bool_and(substr(u::text,15,1)='7' and substr(u::text,20,1) in ('8','9','a','b')) valid from unnest(private.ops_uuid_bank(4096)) u"))[0];assert.deepEqual(r,{n:4096,unique_n:4096,valid:true});await assert.rejects(db.query('select private.ops_uuid_bank(116575)'),/VALIDATION_FAILED/);
  });
  const {platform,plan}=await fixturePlatform(),owner=await authUser('ops-native'),account=await must(owner,'account_get_v1');
  const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'OPS native fixture',initial_plan_id:plan},key())).primary_id;
  const center=(await must(owner,'center_create_v1',{org_id:org,name:'OPS native fixture',timezone:'UTC'},key())).primary_id;
  await t.test('privacy rotation seeks the next live grant and distinguishes a global grant from no grant',async()=>{
   const secondOwner=await authUser('ops-rotation'),secondAccount=await must(secondOwner,'account_get_v1');
   const secondOrg=(await must(platform,'organization_create_v1',{verified_account_id:secondAccount.id,name:'OPS rotation',initial_plan_id:plan},key())).primary_id;
   const lane='p07_privacy',role='ftk_ops_p07_privacy',[first,second]=[org,secondOrg].sort();
   const [health]=await q('select enabled,last_org,last_started_at::text,last_status,last_error_code,ticks from private.ops_worker_health where lane=$1',[lane]);
   assert.deepEqual(await q('select org_id from private.p07_privacy_worker_scopes where db_role=$1',[role]),[]);
   assert.equal((await q('select rolpassword is null empty from pg_authid where rolname=$1',[role]))[0].empty,true);
   await db.query(`alter role ftk_ops_p07_privacy password '${password}'`);
   try{
    const privacy=await login(lane);
    const step=async()=>(await privacy.query('select private.ops_begin($1) scope',[lane])).rows[0].scope;
    const scope=id=>({enabled:true,has_scope:true,org:id});
    await db.query('update private.ops_worker_health set enabled=true,last_org=null,last_started_at=null where lane=$1',[lane]);
    await db.query('insert into private.p07_privacy_worker_scopes values($1,null),($1,$2),($1,$3)',[role,first,second]);
    assert.deepEqual(await step(),scope(null));
    assert.deepEqual(await step(),scope(first));
    assert.deepEqual(await step(),scope(second));
    assert.deepEqual(await step(),scope(null));
    await db.query('delete from private.p07_privacy_worker_scopes where db_role=$1 and org_id=$2',[role,first]);
    assert.deepEqual(await step(),scope(second));
    await db.query('delete from private.p07_privacy_worker_scopes where db_role=$1',[role]);
    assert.deepEqual(await step(),{enabled:true,has_scope:false,org:null});
   }finally{
    await db.query('delete from private.p07_privacy_worker_scopes where db_role=$1 and (org_id is null or org_id=any($2::uuid[]))',[role,[first,second]]);
    await db.query('update private.ops_worker_health set enabled=$2,last_org=$3,last_started_at=$4,last_status=$5,last_error_code=$6,ticks=$7 where lane=$1',[lane,health.enabled,health.last_org,health.last_started_at,health.last_status,health.last_error_code,health.ticks]);
    await db.query('alter role ftk_ops_p07_privacy password null');
   }
  });
  await t.test('technical expiry skips held windows and ticks, then resumes one row at a time',async()=>{
   const keeper=await login('p06'),ids=[key(),key(),key()],hold=key();
   const counts=async id=>(await q('select exists(select 1 from core.rate_limit_windows where id=$1) win,exists(select 1 from private.invitation_ticks where request_id=$1) tick',[id]))[0];
   try{
    for(const [i,id] of ids.entries()){
     const date=i===2?'2099-01-01':'2001-01-0'+(i+1);
     await db.query("insert into core.rate_limit_windows(id,key_hash,dimension,starts_at,ends_at,attempt_count,accepted_count) values($1,$2,'ip',$3::timestamptz-interval '15 minutes',$3,1,0)",[id,id.replaceAll('-','').repeat(2),date]);
     await db.query('insert into private.invitation_ticks(request_id,created_at) values($1,$2)',[id,date]);
    }
    await db.query("insert into core.retention_holds(id,org_id,subject_table,subject_id,reason,authority_reference,review_at) values($1,$2,'core.rate_limit_windows',$3,'Synthetic expiry','native',now())",[hold,org,ids[0]]);
    assert.equal((await db.query('insert into private.invitation_ticks(request_id) values($1) on conflict do nothing',[ids[0]])).rowCount,0);
    await keeper.query('select private.ops_expire_windows(1)');
    assert.deepEqual(await counts(ids[0]),{win:true,tick:false});
    assert.deepEqual(await counts(ids[1]),{win:false,tick:true});
    await db.query('delete from core.retention_holds where id=$1',[hold]);
    await keeper.query('select private.ops_expire_windows(1)');
    assert.deepEqual(await counts(ids[0]),{win:false,tick:false});
    assert.deepEqual(await counts(ids[1]),{win:false,tick:false});
    assert.deepEqual(await counts(ids[2]),{win:true,tick:true});
   }finally{
    await keeper.end();await db.query('delete from core.retention_holds where id=$1',[hold]);
    await db.query('delete from private.invitation_ticks where request_id=any($1)',[ids]);
    await db.query('delete from core.rate_limit_windows where id=any($1)',[ids]);
   }
  });
  const person=(await q('select owner_person_id from core.organizations where id=$1',[org]))[0].owner_person_id;await must(owner,'center_manager_assign_v1',{org_id:org,center_id:center,person_id:person},key());
  const payment=await must(owner,'saas_payment_submit_v1',{org_id:org,center_id:center,amount_minor:'1000',currency:'TRY',reference:'synthetic OPS',occurred_at:new Date().toISOString()},key());await must(platform,'saas_payment_verify_v1',{org_id:org,center_id:center,payment_id:payment.primary_id,accepted:true},key());
  await db.query('insert into private.p06_configuration values($1,2097152,5000,16777216)',[org]);await db.query("insert into private.p06_worker_scopes values('ftk_ops_p06',$1)",[org]);
  const filters={center_ids:[center],interval:{starts_at:new Date(Date.now()-86400000).toISOString(),ends_at:new Date(Date.now()+86400000).toISOString()}};
  const job=(await must(owner,'report_export_start_v1',{org_id:org,center_id:center,report:'collections_debts',filters,format:'csv'},key())).job_id;
  worker=await login('p06');
  await t.test('expired previews lose their unapplied request copy and expired receipts only their result',async()=>{
   const account=(await must(owner,'account_get_v1')).id,ids={open:key(),held:key(),applied:key()},hold=key(),name='Expiry '+key();
   for(const [kind,id] of Object.entries(ids)){
    await db.query("insert into core.previews(id,created_at,org_id,actor_account_id,operation,scope_hash,dependencies,result,state) values($1,'2001-01-01',$2,$3,'sale_apply_v1','synthetic','{}','{}',$4)",[id,org,account,kind==='applied'?'applied':'current']);
    await db.query("insert into private.preview_payloads values($1,'{}','2001-01-01',$1::uuid::text)",[id]);
   }
   await db.query("insert into core.retention_holds(id,org_id,subject_table,subject_id,reason,authority_reference,review_at) values($1,$2,'core.previews',$3,'Synthetic expiry','native',now())",[hold,org,ids.held]);
   const body={org_id:org,name,state:'active'},operation_key=key(),saved=await must(owner,'discipline_save_v1',body,operation_key);
   const receipt=async()=>(await q("select id,state,result from core.operation_receipts where org_id=$1 and operation='discipline_save_v1' and business_reference=$2",[org,saved.primary_id]));
   const [{id}]=await receipt();await db.query("update core.operation_receipts set result_expires_at='2001-01-01' where id=$1",[id]);
   const kept=async()=>(await q('select preview_id from private.preview_payloads where preview_id=any($1)',[Object.values(ids)])).map(x=>x.preview_id).sort();
   const keeper=await login('p06');
   try{
    await keeper.query('select private.ops_expire_windows(1)');
    assert.deepEqual(await kept(),[ids.held,ids.applied].sort());
    assert.equal((await q('select state from core.previews where id=$1',[ids.open]))[0].state,'expired');
    assert.deepEqual(await receipt(),[{id,state:'succeeded',result:null}]);
    const repeated=await call(owner,'discipline_save_v1',body,operation_key);assert.equal(repeated.result.error.code,'OPERATION_RESULT_EXPIRED');
    assert.equal((await q('select count(*)::int n from core.disciplines where org_id=$1 and name=$2',[org,name]))[0].n,1);
    await db.query('delete from core.retention_holds where id=$1',[hold]);
    await keeper.query('select private.ops_expire_windows(1)');assert.deepEqual(await kept(),[ids.applied]);
   }finally{
    await keeper.end();await db.query('delete from core.retention_holds where id=$1',[hold]);
    await db.query('delete from private.preview_payloads where preview_id=any($1)',[Object.values(ids)]);await db.query('delete from core.previews where id=any($1)',[Object.values(ids)]);
   }
  });
  await t.test('canceled execution preserves its committed claim and rolls back business effects',async()=>{
   trigger='ops_delay_'+key().replaceAll('-','');await db.query(`create function private.${trigger}() returns trigger language plpgsql as $$begin if new.org_id='${org}'::uuid and new.action='report_build_v1' then perform pg_sleep(4);end if;return new;end$$`);await db.query(`create trigger ${trigger} before insert on core.audit_events for each row execute function private.${trigger}()`);
   await worker.query("set statement_timeout='1500ms'");await assert.rejects(runOpsTick(worker,'p06'),e=>e.code==='57014');await worker.end();worker=null;
   const state=(await q('select state,lease_until>clock_timestamp() live from core.outbox_jobs where id=$1',[job]))[0];assert.deepEqual(state,{state:'running',live:true});assert.equal((await q('select count(*)::int n from private.p06_export_files where job_id=$1',[job]))[0].n,0);
   await db.query(`drop trigger ${trigger} on core.audit_events`);await db.query(`drop function private.${trigger}()`);trigger=null;
  });
  await t.test('next real session reclaims the expired lease and produces one authorized result',async()=>{
   await db.query("update core.outbox_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1",[job]);worker=await login('p06');await runOpsTick(worker,'p06');assert.equal((await q('select state from core.outbox_jobs where id=$1',[job]))[0].state,'succeeded');assert.equal((await q('select count(*)::int n from private.p06_export_files where job_id=$1',[job]))[0].n,1);const status=await must(owner,'job_status_get_v1',{org_id:org,center_id:center,job_id:job});assert.equal(status.state,'succeeded');await runOpsTick(worker,'p06');assert.equal((await q('select count(*)::int n from private.p06_export_files where job_id=$1',[job]))[0].n,1);
  });
  const startReport=async()=> (await must(owner,'report_export_start_v1',{org_id:org,center_id:center,report:'collections_debts',filters,format:'csv'},key())).job_id;
  await t.test('one budgeted tick drains a real report backlog once, and later sessions add nothing',async()=>{
   const jobs=[];for(let i=0;i<3;i++)jobs.push(await startReport());
   await worker.end();worker=null;
   const before=(await q("select ticks,claimed from private.ops_worker_health where lane='p06'"))[0];
   {const c=await login('p06');await runOpsTick(c,'p06');await c.end();}
   const after=(await q("select ticks,claimed,last_status from private.ops_worker_health where lane='p06'"))[0];
   assert.equal(Number(after.ticks),Number(before.ticks)+1);assert.equal(Number(after.claimed)-Number(before.claimed),3);assert.equal(after.last_status,'succeeded');
   for(let i=0;i<2;i++){const c=await login('p06');await runOpsTick(c,'p06');await c.end();}
   const rows=await q('select id,state,attempts from core.outbox_jobs where id=any($1::uuid[])',[jobs]);assert.equal(rows.length,3);
   for(const row of rows){assert.equal(row.state,'succeeded');assert.equal(Number(row.attempts),1);}
   const files=await q('select job_id,count(*)::int n from private.p06_export_files where job_id=any($1::uuid[]) group by job_id',[jobs]);assert.equal(files.length,3);for(const row of files)assert.equal(row.n,1);
   for(const id of jobs)assert.equal((await must(owner,'job_status_get_v1',{org_id:org,center_id:center,job_id:id})).state,'succeeded');
   worker=await login('p06');await runOpsTick(worker,'p06');
   assert.equal((await q('select count(*)::int n from private.p06_export_files where job_id=any($1::uuid[])',[jobs]))[0].n,3);
  });
  await t.test('an exhausted tick budget stops claiming and leaves remaining work for the next tick',async()=>{
   const jobs=[await startReport(),await startReport()];
   const step=async(name,ctx)=>(await worker.query('select private.ops_tick_step($1,$2,$3) ctx',['p06',name,ctx])).rows[0].ctx;
   let ctx=await step('start',null);assert(ctx);
   // A tick that started before the budget window claims one job, then must finish.
   ctx={...ctx,started:0};
   for(const name of ['claim','execute','expire','maintain','advance'])ctx=await step(name,ctx);
   assert.equal(ctx.next,'finish');assert.equal(ctx.claims,1);
   ctx=await step('finish',ctx);assert.equal(await step('unlock',ctx),null);
   const states=(await q('select state from core.outbox_jobs where id=any($1::uuid[]) order by state',[jobs])).map(r=>r.state);
   assert.deepEqual(states,['pending','succeeded']);
   await runOpsTick(worker,'p06');
   assert.deepEqual((await q('select distinct state from core.outbox_jobs where id=any($1::uuid[])',[jobs])).map(r=>r.state),['succeeded']);
  });
  await t.test('failed domain execution retries after reconnect without leaking a partial report',async()=>{
   const id=await startReport();trigger='ops_retry_'+key().replaceAll('-','');
   await db.query(`create function private.${trigger}() returns trigger language plpgsql as $$begin if new.org_id='${org}'::uuid and new.action='report_build_v1' then raise exception using errcode='23514',message='synthetic retry fault';end if;return new;end$$`);
   await db.query(`create trigger ${trigger} before insert on core.audit_events for each row execute function private.${trigger}()`);
   try{
    await runOpsTick(worker,'p06');
    assert.deepEqual((await q('select state,attempts::int as attempts from core.outbox_jobs where id=$1',[id]))[0],{state:'retry_wait',attempts:1});
    assert.equal((await q('select count(*)::int n from private.p06_export_files where job_id=$1',[id]))[0].n,0);
    const health=(await q("select last_status,last_error_code from private.ops_worker_health where lane='p06'"))[0];assert.equal(health.last_status,'job_error');assert.equal(health.last_error_code,'INTEGRITY_VIOLATION');
   }finally{
    await db.query(`drop trigger if exists ${trigger} on core.audit_events`);await db.query(`drop function if exists private.${trigger}()`);trigger=null;
   }
   await worker.end();worker=null;await db.query("update core.outbox_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1",[id]);worker=await login('p06');
   await runOpsTick(worker,'p06');
   assert.deepEqual((await q('select state,attempts::int as attempts from core.outbox_jobs where id=$1',[id]))[0],{state:'succeeded',attempts:2});
   assert.equal((await q('select count(*)::int n from private.p06_export_files where job_id=$1',[id]))[0].n,1);
   await runOpsTick(worker,'p06');assert.equal((await q('select count(*)::int n from private.p06_export_files where job_id=$1',[id]))[0].n,1);
  });
  await t.test('expired export payloads leave active storage while a live CSV remains byte-identical',async()=>{
   const expired=await startReport(),live=await startReport();
   await runOpsTick(worker,'p06');await runOpsTick(worker,'p06');
   const files=await q('select job_id,octet_length(body)::int bytes from private.p06_export_files where job_id=any($1::uuid[])',[[expired,live]]);
   assert.equal(files.length,2);for(const file of files)assert(file.bytes>0);
   await db.query("update core.files set expires_at=clock_timestamp()-interval '1 second' where id=(select file_id from core.report_jobs where id=$1)",[expired]);
   await runOpsTick(worker,'p06');
   assert.equal((await q('select count(*)::int n from private.p06_export_files where job_id=$1',[expired]))[0].n,0);
   assert.equal((await q('select count(*)::int n from private.p06_export_files where job_id=$1',[live]))[0].n,1);
   await must(owner,'report_file_get_v1',{org_id:org,center_id:center,job_id:live},key());
   const {env}=context();const response=await fetch(env.API_URL+'/functions/v1/backend-v1/report_file_get_v1?download=csv',{method:'POST',headers:{apikey:env.ANON_KEY,authorization:'Bearer '+owner.jwt,'content-type':'application/json'},body:JSON.stringify({client_api_version:1,request_id:key(),operation_key:key(),org_id:org,center_id:center,job_id:live}),signal:AbortSignal.timeout(60000)});
   assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/^text\/csv/);
   const downloaded=Buffer.from(await response.arrayBuffer()),stored=(await q('select body from private.p06_export_files where job_id=$1',[live]))[0].body;
   assert(downloaded.length>0);assert(downloaded.equals(stored));
   const {result}=await call(owner,'report_file_get_v1',{org_id:org,center_id:center,job_id:expired},key());
   assert.equal(result.ok,false);assert.equal(result.error.code,'OPERATION_RESULT_EXPIRED');
   await runOpsTick(worker,'p06');
   assert.equal((await q('select count(*)::int n from private.p06_export_files where job_id=$1',[expired]))[0].n,0);
  });
  await t.test('disable and tenant revocation stop new work without invented bindings',async()=>{
   const waiting=await startReport();
   await db.query("update private.ops_worker_health set enabled=false where lane='p06'");const before=(await q("select ticks from private.ops_worker_health where lane='p06'"))[0].ticks;await runOpsTick(worker,'p06');assert.equal((await q("select ticks from private.ops_worker_health where lane='p06'"))[0].ticks,before);await db.query("delete from private.p06_worker_scopes where db_role='ftk_ops_p06' and org_id=$1",[org]);await db.query("update private.ops_worker_health set enabled=true where lane='p06'");await runOpsTick(worker,'p06');assert.equal((await q("select last_status from private.ops_worker_health where lane='p06'"))[0].last_status,'idle');
   assert.equal((await q('select state from core.outbox_jobs where id=$1',[waiting]))[0].state,'pending');
   await worker.end();worker=null;
   await db.query("insert into private.p06_worker_scopes values('ftk_ops_p06',$1)",[org]);worker=await login('p06');await runOpsTick(worker,'p06');
   assert.equal((await q('select state from core.outbox_jobs where id=$1',[waiting]))[0].state,'succeeded');
   assert.equal((await q('select count(*)::int n from private.p06_export_files where job_id=$1',[waiting]))[0].n,1);

  });
 }finally{
  if(trigger){await db.query(`drop trigger if exists ${trigger} on core.audit_events`);await db.query(`drop function if exists private.${trigger}()`);}
  await resumeBinding();
  if(night)await db.query('update private.ops_due_settings set night_start=$1,night_end=$2',[night.night_start,night.night_end]);
  for(const c of clients)if(!c._ending)await c.end();
  await db.query('update private.ops_worker_health set enabled=false');for(const lane of ['p01','p05','p06'])await db.query(`alter role ftk_ops_${lane} password null`);await db.end();
 }
});

import {evaluateMonitor} from '../scripts/ops-monitor.mjs';
import {runOperatorMonitor as runMonitor,monitorReviewToken} from '../scripts/ops-monitor-outbox.mjs';
import {readMonitorTelemetry,collectMonitorObservation,probeServices} from '../scripts/ops-monitor-collector.mjs';
import {noteGatewayError,reportGatewayError} from '../supabase/functions/backend-v1/ops-errors.ts';
const runOperatorMonitor=args=>runMonitor({...args,clock:()=>Date.parse(args.observation.checkedAt)});

const start=Date.parse('2026-11-12T12:00:00Z');
const lanes=['p01','p05','p06','p07','p07_privacy'];
const snapshot=(minutes=0)=>({checkedAt:new Date(start+minutes*60000).toISOString(),serviceAvailable:true,
 workers:lanes.map(lane=>({lane,enabled:true,lastFinishedAt:new Date(start+minutes*60000).toISOString(),lastStatus:'idle'})),
 jobs:{stuck:0,exhausted:0,integrity:0},backup:{state:'usable',usableAt:new Date(start).toISOString()}});
const keys=result=>result.events.map(event=>[event.kind,event.key]);

test('O02 healthy observation is silent and input objects are not mutated',()=>{
 const input=snapshot(),copy=structuredClone(input),result=evaluateMonitor(null,input);
 assert.deepEqual(result.events,[]);assert.deepEqual(input,copy);assert.deepEqual(result.state.active,[]);
});
test('O02 availability requires two observations at least five minutes apart',()=>{
 const first=snapshot();first.serviceAvailable=false;
 const one=evaluateMonitor(null,first);assert.deepEqual(one.events,[]);
 const early=snapshot(1);early.serviceAvailable=false;
 const two=evaluateMonitor(one.state,early);assert.deepEqual(two.events,[]);
 const due=snapshot(5);due.serviceAvailable=false;
 const alarm=evaluateMonitor(two.state,due);assert.deepEqual(keys(alarm),[['alarm','availability']]);
 const later=snapshot(10);later.serviceAvailable=false;
 const ongoing=evaluateMonitor(alarm.state,later);assert.deepEqual(ongoing.events,[]);
 const recovered=evaluateMonitor(ongoing.state,snapshot(15));assert.deepEqual(keys(recovered),[['recovery','availability']]);
});
test('O02 a healthy availability sample resets the consecutive failure streak',()=>{
 const bad=snapshot();bad.serviceAvailable=false;
 const first=evaluateMonitor(null,bad),good=evaluateMonitor(first.state,snapshot(5));
 const again=snapshot(10);again.serviceAvailable=false;
 assert.deepEqual(evaluateMonitor(good.state,again).events,[]);
});
test('O02 extra healthy observations cannot postpone two real failed probes',()=>{
 const healthy=evaluateMonitor(null,snapshot());
 const extra=evaluateMonitor(healthy.state,snapshot(1));
 const first=snapshot(5);first.serviceAvailable=false;
 const failed=evaluateMonitor(JSON.parse(JSON.stringify(extra.state)),first);
 assert.equal(failed.state.availabilityFailures,1);
 const second=snapshot(10);second.serviceAvailable=false;
 assert.deepEqual(keys(evaluateMonitor(JSON.parse(JSON.stringify(failed.state)),second)),[['alarm','availability']]);
});
test('O02 stale worker alarms after two minutes, with equality still healthy',()=>{
 const boundary=snapshot(2);boundary.workers[0].lastFinishedAt=new Date(start).toISOString();
 assert.deepEqual(evaluateMonitor(null,boundary).events,[]);
 const stale=snapshot(3);stale.workers[0].lastFinishedAt=new Date(start).toISOString();
 const result=evaluateMonitor(null,stale);assert.deepEqual(keys(result),[['alarm','worker:p01']]);
 assert.equal(result.events[0].reason,'stale');
 assert.deepEqual(keys(evaluateMonitor(result.state,snapshot(4))),[['recovery','worker:p01']]);
});
test('O02 the five-minute p07 lane alarms only after fifteen minutes without a heartbeat',()=>{
 for(const lane of ['p07']){
  const index=lanes.indexOf(lane);
  const boundary=snapshot(15);boundary.workers[index].lastFinishedAt=new Date(start).toISOString();
  assert.deepEqual(evaluateMonitor(null,boundary).events,[]);
  const stale=snapshot(16);stale.workers[index].lastFinishedAt=new Date(start).toISOString();
  const result=evaluateMonitor(null,stale);assert.deepEqual(keys(result),[['alarm','worker:'+lane]]);assert.equal(result.events[0].reason,'stale');
 }
 // Faster lanes keep the two-minute limit.
 const fast=snapshot(3);fast.workers[lanes.indexOf('p06')].lastFinishedAt=new Date(start).toISOString();
 assert.deepEqual(keys(evaluateMonitor(null,fast)),[['alarm','worker:p06']]);
});
test('O02 the nightly privacy lane alarms only after a missed night',()=>{
 const index=lanes.indexOf('p07_privacy');
 const boundary=snapshot(1500);boundary.workers[index].lastFinishedAt=new Date(start).toISOString();boundary.backup.usableAt=boundary.checkedAt;
 assert.deepEqual(evaluateMonitor(null,boundary).events,[]);
 const stale=snapshot(1501);stale.workers[index].lastFinishedAt=new Date(start).toISOString();stale.backup.usableAt=stale.checkedAt;
 assert.deepEqual(keys(evaluateMonitor(null,stale)),[['alarm','worker:p07_privacy']]);
});
test('O02 disabling a failed worker produces suppression, never a recovery claim',()=>{
 const failed=snapshot();failed.workers[0].lastStatus='claim_error';
 const alarm=evaluateMonitor(null,failed);assert.deepEqual(keys(alarm),[['alarm','worker:p01']]);
 const disabled=snapshot(1);disabled.workers[0].enabled=false;disabled.workers[0].lastFinishedAt=null;
 const result=evaluateMonitor(alarm.state,disabled);assert.deepEqual(keys(result),[['disabled','worker:p01']]);
 assert.deepEqual(result.state.active,[]);assert.deepEqual(evaluateMonitor(result.state,disabled).events,[]);
});
test('O02 every native lane, including privacy, requires a real heartbeat when enabled',()=>{
 for(const lane of lanes){const input=snapshot();input.workers.find(w=>w.lane===lane).lastFinishedAt=null;
  assert.deepEqual(keys(evaluateMonitor(null,input)),[['alarm','worker:'+lane]]);
 }
});
test('O02 invitation/email worker uses verified tick heartbeat and missing observations never claim recovery',()=>{
 const disabled=snapshot();disabled.deliveryWorker={enabled:false,lastFinishedAt:null,lastStatus:'not_started'};assert.deepEqual(evaluateMonitor(null,disabled).events,[]);
 const stale=snapshot(3);stale.deliveryWorker={enabled:true,lastFinishedAt:new Date(start).toISOString(),lastStatus:'succeeded'};
 const alarm=evaluateMonitor(null,stale);assert.deepEqual(keys(alarm),[['alarm','worker:invitation']]);
 const unknown=evaluateMonitor(alarm.state,snapshot(4));assert.deepEqual(unknown.events,[]);assert(unknown.state.active.some(item=>item.key==='worker:invitation'));
 const healthy=snapshot(5);healthy.deliveryWorker={enabled:true,lastFinishedAt:healthy.checkedAt,lastStatus:'succeeded'};
 assert.deepEqual(keys(evaluateMonitor(unknown.state,healthy)),[['recovery','worker:invitation']]);
 const off=snapshot(5);off.deliveryWorker=disabled.deliveryWorker;assert.deepEqual(keys(evaluateMonitor(alarm.state,off)),[['disabled','worker:invitation']]);
});
test('O02 failed, missing and older-than-24h backups alarm immediately',()=>{
 for(const backup of [{state:'failed',usableAt:new Date(start).toISOString()},{state:'missing',usableAt:null},{state:'usable',usableAt:new Date(start-86400001).toISOString()}]){
  const input=snapshot();input.backup=backup;assert.deepEqual(keys(evaluateMonitor(null,input)),[['alarm','backup']]);
 }
 const boundary=snapshot();boundary.backup.usableAt=new Date(start-86400000).toISOString();assert.deepEqual(evaluateMonitor(null,boundary).events,[]);
});
test('O02 stuck leases, exhausted deliveries and integrity violations alarm and recover independently',()=>{
 const input=snapshot();input.jobs={stuck:1,exhausted:2,integrity:1};
 const alarm=evaluateMonitor(null,input);
 assert.deepEqual(keys(alarm),[['alarm','jobs:stuck'],['alarm','jobs:exhausted'],['alarm','jobs:integrity']]);
 assert.equal(alarm.events.find(e=>e.key==='jobs:integrity').severity,'critical');
 assert.deepEqual(evaluateMonitor(alarm.state,{...input,checkedAt:snapshot(1).checkedAt}).events,[]);
 assert.deepEqual(keys(evaluateMonitor(alarm.state,snapshot(2))),[['recovery','jobs:stuck'],['recovery','jobs:exhausted'],['recovery','jobs:integrity']]);
});
test('O02 observation payload fields, credentials and person data never enter persisted state or events',()=>{
 const input=snapshot();input.secret='private-sentinel';input.jobs.payload={email:'private-sentinel'};input.workers[0].lastError='private-sentinel';input.jobs.exhausted=1;
 const result=evaluateMonitor(null,input);assert(!JSON.stringify(result).includes('private-sentinel'));
 const repeated=evaluateMonitor(JSON.parse(JSON.stringify(result.state)),snapshot(5));assert.deepEqual(keys(repeated),[['recovery','jobs:exhausted']]);
});
test('O02 missing telemetry, duplicate lanes, invalid counts and clock reversal fail closed',()=>{
 const initial=evaluateMonitor(null,snapshot(5));
 for(const mutate of [s=>delete s.jobs,s=>s.workers.pop(),s=>s.workers.push(s.workers[0]),s=>s.jobs.stuck=-1,s=>s.jobs.exhausted='1',s=>s.workers[0].enabled='false',s=>s.backup.usableAt='invalid',s=>s.backup.usableAt=snapshot(10).checkedAt,s=>s.workers[0].lastStatus='untrusted-text',s=>s.checkedAt='invalid']){
  const input=snapshot(6);mutate(input);assert.throws(()=>evaluateMonitor(initial.state,input),/INVALID_MONITOR/);
 }
 assert.throws(()=>evaluateMonitor(initial.state,snapshot(4)),/MONITOR_CLOCK_REVERSED/);
 assert.throws(()=>evaluateMonitor({format:99},snapshot()),/INVALID_MONITOR/);
});
test('O02 inconsistent persisted incidents fail closed instead of announcing false recovery',()=>{
 const input=snapshot(1);input.serviceAvailable=false;
 const base=evaluateMonitor(null,snapshot()).state;
 const incident={key:'availability',reason:'unavailable',severity:'error',openedAt:snapshot().checkedAt};
 for(const state of [
  {...base,active:[incident]},
  {...base,availabilityFailures:2},
  {...base,checkedAt:null,lastProbeAt:null,active:[incident]},
  {...base,active:[{key:'worker:p01',reason:'old',severity:'error',openedAt:base.checkedAt}]},
  {...base,active:[{key:'jobs:integrity',reason:'integrity',severity:'error',openedAt:base.checkedAt}]},
  {...base,active:[{key:'backup',reason:'missing',severity:'error',openedAt:input.checkedAt}]}
 ])assert.throws(()=>evaluateMonitor(state,input),/INVALID_MONITOR/);
});
async function monitorFixture(t){
 const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path');
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'ftk-ops-monitor-'));fs.chmodSync(directory,0o700);
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const mail={apiKey:'synthetic-key',from:'monitor@example.invalid',to:'operator@example.invalid'};
 const policy={maxAttempts:3,retryDelayMs:30000,idempotencyAgeMs:23*3600000};
 return {fs,directory,mail,policy,read:()=>JSON.parse(fs.readFileSync(path.join(directory,'state.json')))};
}
test('O02 outbox persists before send and frozen same-key retry survives process restart',async t=>{
 const f=await monitorFixture(t),bad=snapshot();bad.jobs.exhausted=1;const attempts=[];
 const send=async input=>{attempts.push(input);const durable=f.read();assert.equal(durable.outbox[0].status,'sending');assert.equal(durable.outbox[0].attempts,attempts.length);return attempts.length===1?{state:'unknown'}:{state:'accepted',provider_reference:'01900000-0000-7000-8000-000000000001'};};
 const first=await runOperatorMonitor({...f,observation:bad,send});assert.equal(first.pending,1);
 const next={...bad,checkedAt:snapshot(1).checkedAt};const second=await runOperatorMonitor({...f,observation:next,send});
 assert.equal(second.accepted,1);assert.equal(attempts.length,2);assert.deepEqual(attempts[0],attempts[1]);
 await runOperatorMonitor({...f,observation:{...bad,checkedAt:snapshot(2).checkedAt},send});assert.equal(attempts.length,2);
 assert.equal(f.fs.statSync(f.directory+'/state.json').mode&0o777,0o600);assert(!JSON.stringify(f.read()).includes(f.mail.apiKey));
});
test('O02 outbox does not call provider after bounded attempts or unresolved lock',async t=>{
 const f=await monitorFixture(t),bad=snapshot();bad.jobs.stuck=1;let calls=0;
 const send=async()=>{calls++;return {state:'retryable'};};
 for(const minutes of [0,1,2,3])await runOperatorMonitor({...f,observation:{...snapshot(minutes),jobs:bad.jobs},send});
 assert.equal(calls,3);assert.equal(f.read().outbox[0].status,'exhausted');
 f.fs.writeFileSync(f.directory+'/monitor.lock','existing-owner',{mode:0o600});
 await assert.rejects(runOperatorMonitor({...f,observation:snapshot(4),send}),/MONITOR_LOCKED/);assert.equal(calls,3);
});
test('O02 crash during send retries only the same frozen event inside provider safety window',async t=>{
 const f=await monitorFixture(t),bad=snapshot();bad.jobs.integrity=1;
 await runOperatorMonitor({...f,observation:bad,send:async()=>({state:'retryable'})});
 const state=f.read();state.outbox[0].status='sending';f.fs.writeFileSync(f.directory+'/state.json',JSON.stringify(state));
 let calls=0;const late={...snapshot(24*60),jobs:bad.jobs};
 const result=await runOperatorMonitor({...f,observation:late,send:async()=>{calls++;return {state:'accepted',provider_reference:'01900000-0000-7000-8000-000000000001'};}});
 assert.equal(calls,0);assert.equal(result.expired,1);
});
test('O02 rejected provider response is terminal and unsafe private files fail closed',async t=>{
 const f=await monitorFixture(t),bad=snapshot();bad.jobs.stuck=1;let calls=0;
 const send=async()=>{calls++;return {state:'rejected'};};
 assert.equal((await runOperatorMonitor({...f,observation:bad,send})).rejected,1);
 await runOperatorMonitor({...f,observation:{...snapshot(1),jobs:bad.jobs},send});assert.equal(calls,1);
 f.fs.chmodSync(f.directory+'/state.json',0o644);
 await assert.rejects(runOperatorMonitor({...f,observation:snapshot(2),send}),/PRIVATE_MONITOR_STORAGE_REQUIRED/);assert.equal(calls,1);
});
test('O02 provider error text is not persisted and an unsent alarm holds its recovery in order',async t=>{
 const f=await monitorFixture(t),bad=snapshot();bad.jobs.stuck=1;
 await runOperatorMonitor({...f,observation:bad,send:async()=>{throw new Error('private-provider-sentinel');}});
 const sent=[];
 await runOperatorMonitor({...f,observation:snapshot(1),send:async input=>{sent.push(input.payload.subject);return {state:'retryable'};}});
 assert.equal(sent.length,1);assert.equal(f.read().outbox.length,2);assert(!JSON.stringify(f.read()).includes('private-provider-sentinel'));
});
test('O02 native monitor LOGIN sees only aggregate diagnostics and critical evidence survives an idle tick',async t=>{
 const db=await connect(),password=randomBytes(24).toString('hex'),ids=[key(),key()],providerEvent=key(),providerReference=key();let client,org,health,eventIds=[],roleTouched=false;
 try{
  assert.equal((await db.query("select rolpassword is null empty from pg_authid where rolname='ftk_ops_monitor'")).rows[0]?.empty,true);
  await db.query(`alter role ftk_ops_monitor password '${password}'`);roleTouched=true;
  const url=new URL(context().env.DB_URL);url.username='ftk_ops_monitor';url.password=password;client=new pg.Client({connectionString:url.href});await client.connect();
  assert.equal((await client.query('show default_transaction_read_only')).rows[0].default_transaction_read_only,'on');
  const read=()=>readMonitorTelemetry(client);
  const baseline=await read();assert.equal(baseline.workers.length,5);assert.equal(baseline.incidents.exhausted.total,baseline.jobs.exhausted);assert.equal(baseline.incidents.integrity.total,baseline.jobs.integrity);
  assert(Object.hasOwn(baseline,'deliveryWorker'));assert(baseline.deliveryWorker===null||typeof baseline.deliveryWorker.enabled==='boolean');
  const cfg=(await db.query('select to_jsonb(c) value from private.invitation_dispatch_config c where singleton')).rows[0]?.value;
  try{
   await db.query('delete from private.invitation_dispatch_config where singleton');
   const missing=await read();assert.equal(missing.deliveryWorker,null);
   const context={...missing,checkedAt:new Date().toISOString(),serviceAvailable:true,telemetryAvailable:true,backup:{state:'missing',usableAt:null}};
   const open=evaluateMonitor(null,{...context,deliveryWorker:{enabled:true,lastFinishedAt:new Date(Date.now()-180000).toISOString(),lastStatus:'succeeded'}});
   const stillOpen=evaluateMonitor(open.state,{...context,checkedAt:new Date().toISOString()});
   assert(stillOpen.state.active.some(item=>item.key==='worker:invitation'));assert(!stillOpen.events.some(item=>item.key==='worker:invitation'));
  }finally{if(cfg)await db.query('insert into private.invitation_dispatch_config select * from jsonb_populate_record(null::private.invitation_dispatch_config,$1::jsonb)',[JSON.stringify(cfg)]);}
  for(const sql of ['select * from core.people','select * from auth.users','select * from private.ops_worker_health','select * from private.ops_integrity_events',"select private.ops_tick_step('p01','start',null)"] )await assert.rejects(client.query(sql),/permission denied/);
  await assert.rejects(db.query('select ops_monitor.snapshot()'),/FORBIDDEN/);
  const {platform,plan}=await fixturePlatform(),owner=await authUser('o02-monitor-owner');const account=await must(owner,'account_get_v1');
  org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Synthetic monitor',initial_plan_id:plan},key())).primary_id;
  health=(await db.query("select last_status,last_error_code,last_finished_at from private.ops_worker_health where lane='p01'")).rows[0];
  await db.query("insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,lease_until) values($1::uuid,$3,'p07.boundary',$1::uuid::text,'running',1,clock_timestamp()-interval '1 minute'),($2::uuid,$3,'p07.boundary',$2::uuid::text,'failed',3,null)",[...ids,org]);
  const beforeEvents=(await db.query("select id from private.ops_integrity_events where lane='p01'")).rows.map(row=>row.id);
  await db.query("update private.ops_worker_health set last_status='job_error',last_error_code='INTEGRITY_VIOLATION',last_finished_at=clock_timestamp() where lane='p01'");
  eventIds=(await db.query("select id from private.ops_integrity_events where lane='p01'")).rows.map(row=>row.id).filter(id=>!beforeEvents.includes(id));assert.equal(eventIds.length,1);assert.equal(eventIds[0][14],'7');
  await db.query("update private.ops_worker_health set last_status='idle',last_error_code=null,last_finished_at=clock_timestamp() where lane='p01'");
  const result=await read();assert.equal(result.jobs.stuck,baseline.jobs.stuck+1);assert.equal(result.jobs.exhausted,baseline.jobs.exhausted+1);assert.equal(result.jobs.integrity,baseline.jobs.integrity+1);
  const ownFailure=result.incidents.exhausted.keys.filter(id=>!baseline.incidents.exhausted.keys.includes(id));assert.equal(ownFailure.length,1);assert.match(ownFailure[0],/^[a-f0-9]{64}$/);
  await db.query('update core.outbox_jobs set version=version+1 where id=$1',[ids[1]]);
  const revised=await read();assert.equal(revised.jobs.exhausted,result.jobs.exhausted);assert(!revised.incidents.exhausted.keys.includes(ownFailure[0]));
  await db.query("insert into private.email_provider_events(event_id,provider_reference,kind,occurred_at,payload_hash) values($1,$2,'failed',clock_timestamp(),repeat('a',64))",[providerEvent,providerReference]);
  assert.equal((await read()).jobs.exhausted,baseline.jobs.exhausted+1);
  await db.query('update core.outbox_jobs set provider_reference=$1 where id=$2',[providerReference,ids[1]]);
  assert.equal((await read()).jobs.exhausted,baseline.jobs.exhausted+1);
  await db.query('update core.outbox_jobs set provider_reference=null where id=$1',[ids[1]]);
  await db.query('update core.outbox_jobs set provider_reference=$1 where id=$2',[providerReference,ids[0]]);
  assert.equal((await read()).jobs.exhausted,baseline.jobs.exhausted+2);
  assert(!JSON.stringify(result).includes(org));assert(!JSON.stringify(result).includes(account.id));assert(!JSON.stringify(result).includes(password));
  assert.equal((await client.query('select has_schema_privilege(current_user,\'private\',\'USAGE\') access')).rows[0].access,false);
  const disk=await monitorFixture(t);
  const collect=()=>collectMonitorObservation({readTelemetry:options=>readMonitorTelemetry(client,options),readBackup:async()=>({state:'missing',usableAt:null}),probe:()=>probeServices({targets:[{url:context().env.API_URL+'/auth/v1/health',statuses:[200]}],timeoutMs:1000}),readerTimeoutMs:1000});
  const observed=await collect(),send=async()=>({state:'accepted',provider_reference:key()});assert.equal(observed.serviceAvailable,true);
  const delivered=await runMonitor({...disk,observation:observed,send});assert(delivered.events.some(event=>event.key==='jobs:integrity'&&event.kind==='alarm'));
  const current=await collect();
  await runMonitor({...disk,observation:current,send,acknowledge:{expectedSnapshot:monitorReviewToken(observed),exhausted:observed.incidents.exhausted.keys.filter(id=>!baseline.incidents.exhausted.keys.includes(id)),integrity:observed.incidents.integrity.keys.filter(id=>!baseline.incidents.integrity.keys.includes(id))}});
  assert.equal(disk.read().acknowledgments.length,1);assert.deepEqual((await read()).jobs,observed.jobs);
  const trace=key(),faultRequest=key(),signature='api_v1.account_get_v1(jsonb,uuid,uuid,uuid[],jsonb)';
  const original=(await db.query('select pg_get_functiondef($1::regprocedure) definition',[signature])).rows[0].definition;let edgeRecorded=false;
  assert.match(owner.id,/^[a-f0-9-]{36}$/);
  try{
   const forbidden=await fetch(context().env.API_URL+'/rest/v1/rpc/outbox_deliver_v1',{method:'POST',headers:{apikey:context().env.ANON_KEY,authorization:'Bearer '+owner.jwt,'content-type':'application/json','Content-Profile':'api_v1'},body:JSON.stringify({p_request:{operation:'account_get_v1',trace_id:trace},p_actor_auth_id:null,p_session_id:null,p_ids:[],p_aux:{ops_integrity_event:true}})});
   assert([401,403].includes(forbidden.status));assert.equal((await db.query('select count(*)::int n from private.ops_edge_integrity_events where id=$1',[trace])).rows[0].n,0);
   await db.query(`create or replace function api_v1.account_get_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null) returns jsonb language sql security invoker set search_path='' as $$select case when p_actor_auth_id='${owner.id}'::uuid and p_request->>'request_id'='${faultRequest}' then jsonb_build_object('ok',false,'error',jsonb_build_object('code','INTEGRITY_VIOLATION','retryable',false,'trace_id','${trace}')) else private.execute_operation('account_get_v1',p_request,p_actor_auth_id,p_session_id,p_ids,p_aux) end$$`);
   const beforeEdge=await read();
   for(let n=0;n<2;n++){const critical=await call(owner,'account_get_v1',{request_id:faultRequest});assert.equal(critical.status,200);assert.equal(critical.result.ok,false);assert.equal(critical.result.error.code,'INTEGRITY_VIOLATION');assert.equal(critical.result.error.trace_id,trace);}
   const stored=(await db.query('select count(*)::int n,min(operation) operation from private.ops_edge_integrity_events where id=$1',[trace])).rows[0];edgeRecorded=stored.n>0;assert.equal(stored.n,1);assert.equal(stored.operation,'account_get_v1');
   assert.equal((await read()).jobs.integrity,beforeEdge.jobs.integrity+1);
   await assert.rejects(client.query('select * from private.ops_edge_integrity_events'),/permission denied/);
  }finally{
   await db.query(original);assert.equal((await db.query('select pg_get_functiondef($1::regprocedure) definition',[signature])).rows[0].definition,original);
   if(edgeRecorded)await db.query('delete from private.ops_edge_integrity_events where id=$1',[trace]);
  }
 }finally{
  if(client)await client.end();
  try{
   if(health)await db.query("update private.ops_worker_health set last_status=$1,last_error_code=$2,last_finished_at=$3 where lane='p01'",[health.last_status,health.last_error_code,health.last_finished_at]);
   if(eventIds.length)await db.query('delete from private.ops_integrity_events where id=any($1::uuid[])',[eventIds]);
   await db.query('delete from private.email_provider_events where event_id=$1',[providerEvent]);
   if(org)await db.query('delete from core.outbox_jobs where id=any($1::uuid[]) and org_id=$2',[ids,org]);
  }finally{try{if(roleTouched)await db.query('alter role ftk_ops_monitor password null');}finally{await db.end();}}
 }
});
test('O02 unavailable DB preserves open worker/job incidents while independent probes advance availability',async()=>{
 const bad=snapshot();bad.jobs.exhausted=1;bad.workers[0].lastStatus='claim_error';const previous=evaluateMonitor(null,bad);
 const observe=minutes=>collectMonitorObservation({readTelemetry:async()=>{throw new Error('private-db-sentinel');},readBackup:async()=>snapshot().backup,probe:async()=>true,readerTimeoutMs:1000,clock:()=>start+minutes*60000});
 const first=evaluateMonitor(previous.state,await observe(5));assert.deepEqual(first.events,[]);
 const second=evaluateMonitor(first.state,await observe(10));assert.deepEqual(keys(second),[['alarm','availability']]);
 assert.equal(second.state.active.length,3);assert(!JSON.stringify(second).includes('private-db-sentinel'));
 const healthy=await collectMonitorObservation({readTelemetry:async()=>snapshot(15),readBackup:async()=>snapshot().backup,probe:async()=>true,readerTimeoutMs:1000,clock:()=>start+15*60000});
 const recovered=evaluateMonitor(second.state,healthy);assert.equal(recovered.events.filter(e=>e.kind==='recovery').length,3);
});
test('O02 collector probes use bounded HTTP with no redirects or secret-bearing URL',async t=>{
 const {createServer}=await import('node:http');const server=createServer((req,res)=>{res.writeHead(req.url==='/ok'?200:503);res.end('synthetic');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url='http://127.0.0.1:'+server.address().port;
 assert.equal(await probeServices({targets:[{url:url+'/ok',statuses:[200]}],timeoutMs:1000}),true);
 assert.equal(await probeServices({targets:[{url:url+'/fail',statuses:[200]}],timeoutMs:1000}),false);
 await assert.rejects(probeServices({targets:[{url:url+'/ok?key=synthetic',statuses:[200]}],timeoutMs:1000}),/INVALID_MONITOR_PROBE/);
 const unknown=await collectMonitorObservation({readTelemetry:()=>{throw new Error('private-db-sentinel');},readBackup:()=>{throw new Error('private-backup-sentinel');},probe:async()=>true,readerTimeoutMs:1000,clock:()=>start});
 assert.equal(unknown.backup.state,'unavailable');assert.equal(unknown.serviceAvailable,false);
 const alarm=evaluateMonitor(null,unknown);assert.deepEqual(keys(alarm),[['alarm','backup']]);assert(!JSON.stringify(alarm).includes('private-'));
});
test('O02 collector bounds hung readers and cancels them before advancing alarms',async()=>{
 const signals=[];const hung=({signal}={})=>{signals.push(signal);return new Promise(()=>{});};let timer;
 const result=await Promise.race([
  collectMonitorObservation({readTelemetry:hung,readBackup:hung,probe:async()=>false,readerTimeoutMs:10,clock:()=>start}),
  new Promise(resolve=>{timer=setTimeout(()=>resolve(null),500);})
 ]);clearTimeout(timer);
 assert(result);assert.equal(result.telemetryAvailable,false);assert.equal(result.backup.state,'unavailable');assert.equal(signals.length,2);assert(signals.every(signal=>signal?.aborted));
 assert.deepEqual(keys(evaluateMonitor(null,result)),[['alarm','backup']]);
});
test('O02 timed-out native reader closes its dedicated connection without returning raw errors',async()=>{
 let closed=0,rejectQuery;const client={query:()=>new Promise((_,reject)=>{rejectQuery=reject;}),end:async()=>{closed++;rejectQuery(new Error('private-connection-sentinel'));}};
 const result=await collectMonitorObservation({readTelemetry:options=>readMonitorTelemetry(client,options),readBackup:async()=>snapshot().backup,probe:async()=>true,readerTimeoutMs:10,clock:()=>start});
 assert.equal(result.telemetryAvailable,false);assert.equal(closed,1);assert(!JSON.stringify(result).includes('private-connection-sentinel'));
});
const withIncidents=(minutes,exhausted=[],integrity=[])=>({...snapshot(minutes),jobs:{stuck:0,exhausted:exhausted.length,integrity:integrity.length},incidents:{exhausted:{keys:exhausted,total:exhausted.length},integrity:{keys:integrity,total:integrity.length}}});
test('O02 explicit operator acknowledgment preserves evidence and differs from recovery',async t=>{
 const f=await monitorFixture(t),incident='a'.repeat(64),bad=withIncidents(0,[incident]);
 const send=async()=>({state:'accepted',provider_reference:'01900000-0000-7000-8000-000000000001'});
 await runOperatorMonitor({...f,observation:bad,send});
 const reviewed=withIncidents(1,[incident]);
 const result=await runOperatorMonitor({...f,observation:reviewed,send,acknowledge:{expectedSnapshot:monitorReviewToken(bad),exhausted:[incident],integrity:[]}});
 assert.deepEqual(keys(result),[['acknowledged','jobs:exhausted']]);assert.equal(f.read().acknowledgments.length,1);
 assert.equal(f.read().outbox[0].event.kind,'alarm');assert.equal(bad.jobs.exhausted,1);
 assert.deepEqual((await runOperatorMonitor({...f,observation:withIncidents(2,[incident]),send})).events,[]);
});
test('O02 a later critical event alerts after acknowledgment even when total counts are unchanged',async t=>{
 const f=await monitorFixture(t),old='a'.repeat(64),fresh='b'.repeat(64),send=async()=>({state:'rejected'});
 const original=withIncidents(0,[],[old]);await runOperatorMonitor({...f,observation:original,send});
 await runOperatorMonitor({...f,observation:withIncidents(1,[],[old]),send,acknowledge:{expectedSnapshot:monitorReviewToken(original),exhausted:[],integrity:[old]}});
 const result=await runOperatorMonitor({...f,observation:withIncidents(2,[],[fresh]),send});
 assert.deepEqual(keys(result),[['alarm','jobs:integrity']]);assert.equal(result.events[0].severity,'critical');
 assert.equal(f.read().acknowledgments.length,1);
});
test('O02 new faults alert while another incident remains open and stale acknowledgments fail closed',async t=>{
 const f=await monitorFixture(t),old='a'.repeat(64),fresh='b'.repeat(64),send=async()=>({state:'rejected'});
 const original=withIncidents(0,[],[old]);await runOperatorMonitor({...f,observation:original,send});
 const changed=withIncidents(1,[],[old,fresh]);
 await assert.rejects(runOperatorMonitor({...f,observation:changed,send,acknowledge:{expectedSnapshot:monitorReviewToken(original),exhausted:[],integrity:[old]}}),/MONITOR_REVIEW_STALE/);
 const result=await runOperatorMonitor({...f,observation:changed,send});assert.deepEqual(keys(result),[['alarm','jobs:integrity']]);
 assert.deepEqual((await runOperatorMonitor({...f,observation:withIncidents(2,[],[old,fresh]),send})).events,[]);
});
test('O02 acknowledgment requires exact known keys and cannot clear truncated or unavailable observations',async t=>{
 const f=await monitorFixture(t),old='a'.repeat(64),unknown='b'.repeat(64),send=async()=>({state:'rejected'});
 const original=withIncidents(0,[old]);await runOperatorMonitor({...f,observation:original,send});
 await assert.rejects(runOperatorMonitor({...f,observation:withIncidents(1,[old]),send,acknowledge:{expectedSnapshot:monitorReviewToken(original),exhausted:[unknown],integrity:[]}}),/UNKNOWN_MONITOR_INCIDENT/);
 const truncated=withIncidents(1,[old]);truncated.incidents.exhausted.total=2;truncated.jobs.exhausted=2;
 const result=await runOperatorMonitor({...f,observation:truncated,send,acknowledge:{expectedSnapshot:monitorReviewToken(truncated),exhausted:[old],integrity:[]}});
 assert(!result.events.some(event=>event.kind==='acknowledged'));assert(f.read().monitor.active.some(event=>event.key==='jobs:exhausted'));
 const unavailable={...snapshot(2),serviceAvailable:false,telemetryAvailable:false,workers:null,jobs:null};
 await assert.rejects(runOperatorMonitor({...f,observation:unavailable,send,acknowledge:{expectedSnapshot:monitorReviewToken(truncated),exhausted:[old],integrity:[]}}),/MONITOR_INCIDENT_EVIDENCE_REQUIRED/);
});
const edgeEnv=name=>({SUPABASE_URL:'https://synthetic.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'synthetic-service'})[name];
const edgeFailure=(code='INTEGRITY_VIOLATION')=>({ok:false,error:{code,retryable:false,trace_id:'01900000-0000-7000-8000-000000000001',message:'private-payload-sentinel'}});
test('O02 Edge critical observation sends only trace/operation through the existing service worker transport',async()=>{
 const body=edgeFailure(),response=new Response(JSON.stringify(body),{status:500}),logs=[],calls=[];noteGatewayError(response,body);
 await reportGatewayError(response,'account_get_v1',edgeEnv,async(url,init)=>{calls.push({url,init});return new Response(JSON.stringify({accepted:true}));},event=>logs.push(event));
 assert.equal(calls.length,1);assert(calls[0].url.endsWith('/rpc/outbox_deliver_v1'));
 const request=JSON.parse(calls[0].init.body);assert.deepEqual(request.p_request,{operation:'account_get_v1',trace_id:body.error.trace_id});assert.equal(request.p_aux.ops_integrity_event,true);assert.equal(request.p_actor_auth_id,null);assert.equal(request.p_session_id,null);
 assert(!JSON.stringify(logs).includes('private-payload-sentinel'));assert(!JSON.stringify(logs).includes('synthetic-service'));assert.equal(await response.text(),JSON.stringify(body));assert.equal(response.status,500);
 await reportGatewayError(response,'account_get_v1',edgeEnv,async()=>{throw Error('duplicate');},event=>logs.push(event));assert.equal(calls.length,1);assert.equal(logs.length,1);
});
test('O02 Edge unexpected failures get central trace logs while ordinary denials stay silent',async()=>{
 const logs=[];let calls=0;const send=async()=>{calls++;throw Error('must not send');};
 const denied=edgeFailure('AUTH_REQUIRED'),normal=new Response(JSON.stringify(denied));noteGatewayError(normal,denied);await reportGatewayError(normal,'account_get_v1',edgeEnv,send,event=>logs.push(event));assert.equal(logs.length,0);
 const temporary=edgeFailure('TEMPORARY_FAILURE'),unexpected=new Response(JSON.stringify(temporary),{status:503});noteGatewayError(unexpected,temporary,true);await reportGatewayError(unexpected,'account_get_v1',edgeEnv,send,event=>logs.push(event));
 assert.equal(calls,0);assert.equal(logs[0].event,'backend_unexpected_error');assert.equal(logs[0].trace_id,temporary.error.trace_id);assert(!JSON.stringify(logs).includes('private-payload-sentinel'));assert.equal(unexpected.status,503);
});
test('O02 Edge telemetry transport failure never changes the original fail-closed response',async()=>{
 const body=edgeFailure(),response=new Response(JSON.stringify(body),{status:500}),logs=[];noteGatewayError(response,body);
 await reportGatewayError(response,'account_get_v1',edgeEnv,async()=>{throw Error('private-provider-sentinel');},event=>logs.push(event));
 assert.equal(logs[1].event,'backend_integrity_report_failed');assert(!JSON.stringify(logs).includes('private-provider-sentinel'));assert.equal(await response.text(),JSON.stringify(body));
});
test('O02 Edge critical reporting bounds a hung body and cancels the internal request',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const body=edgeFailure(),response=new Response(JSON.stringify(body)),logs=[];let signal;noteGatewayError(response,body);
 const pending=reportGatewayError(response,'account_get_v1',edgeEnv,async(_,init)=>{signal=init.signal;return {ok:true,json:()=>new Promise(()=>{})};},event=>logs.push(event));
 t.mock.timers.tick(1500);await pending;assert.equal(signal.aborted,true);assert.equal(logs[1].event,'backend_integrity_report_failed');assert.equal(await response.text(),JSON.stringify(body));
});
test('Cron history pruning walks the primary key in small steps, keeps the retention windows and other jobs, and starts over',async()=>{
 const db=await connect(),q=async sql=>(await db.query(sql)).rows;
 try{
  await db.query('begin');
  if((await q("select to_regclass('cron.job_run_details') is null absent"))[0].absent)await db.query('create schema if not exists cron;create table cron.job(jobid bigint primary key,jobname text);create table cron.job_run_details(jobid bigint,runid bigint primary key,status text,start_time timestamptz,end_time timestamptz)');
  const [{base}]=await q('select coalesce(max(runid),0)::int base from cron.job_run_details');assert.equal(base,0);
  await db.query("insert into cron.job(jobid,jobname) values(901,'ftksaas-ops-p01'),(902,'ftksaas-invitations'),(903,'synthetic-other')");
  // Twenty days of history; every fiftieth run failed.
  await db.query("insert into cron.job_run_details(jobid,runid,status,start_time,end_time) select 901+g%3,g,case when g%50=0 then 'failed' else 'succeeded' end,x,x from (select g,now()-interval '20 days'+g*interval '20 minutes' x from generate_series(1,1400) g) s");
  // Rows of a job that no longer exists, as a rename leaves them: two days old
  // succeeded runs and twenty days old failed runs, after the newest row.
  await db.query("insert into cron.job_run_details(jobid,runid,status,start_time,end_time) select 904,1400+g,case when g%10=0 then 'failed' else 'succeeded' end,x,x from (select g,now()-case when g%10=0 then interval '20 days' else interval '2 days' end x from generate_series(1,50) g) s");
  const state=async()=>(await q('select last_runid::int from private.cron_history_prune_state'))[0].last_runid,count=async()=>(await q('select count(*)::int n from cron.job_run_details'))[0].n;
  const due="update private.cron_history_prune_state set ran_at='-infinity'",run='select private.cron_history_prune()';
  await db.query("update private.cron_history_prune_state set ran_at='-infinity',last_runid=0");
  await db.query(run);assert.equal(await state(),200);const once=await count();assert(once<1400&&once>=1100);
  await db.query(run);assert.equal(await count(),once);assert.equal(await state(),200);
  // A walk reads 200 rows, so reaching the rows after the first restart takes more steps.
  for(let i=0;i<12;i++){await db.query(due);await db.query(run);}
  const left=await q("select count(*) filter(where jobid=903)::int other,count(*) filter(where jobid<>903 and status='succeeded' and end_time<now()-interval '24 hours')::int old_ok,count(*) filter(where jobid<>903 and status='failed' and end_time<now()-interval '14 days')::int old_failed,count(*) filter(where jobid<>903 and status='failed' and end_time between now()-interval '14 days' and now()-interval '24 hours')::int kept_failed,count(*) filter(where jobid<>903 and end_time>=now()-interval '24 hours')::int recent,count(*) filter(where jobid<>903 and status='succeeded' and end_time between now()-interval '3 days' and now()-interval '24 hours')::int old_window_ok from cron.job_run_details");
  assert.equal((await q('select count(*)::int n from cron.job_run_details where jobid=904'))[0].n,0);
  assert.equal(left[0].other,467);assert.equal(left[0].old_ok,0);assert.equal(left[0].old_failed,0);assert(left[0].kept_failed>0);assert(left[0].recent>15);assert.equal(left[0].old_window_ok,0);
  let restarted=false;for(let i=0;i<4;i++){await db.query(due);await db.query(run);restarted||=await state()===0;}assert(restarted);
  for(const role of ['ftk_ops_invitation','ftk_ops_p01','service_role'])assert.equal((await db.query("select has_function_privilege($1,'private.cron_history_prune()','execute') allowed",[role])).rows[0].allowed,false);
 }finally{await db.query('rollback');await db.end();}
});
test('WF20 due ledger shadow: domain writes mark due work, a real p05 tick clears what it visited, and an idle lane would be skipped',async()=>{
 const db=await connect(),q=async(sql,args=[])=>(await db.query(sql,args)).rows,password=randomBytes(24).toString('hex');
 let worker,org,health,roleTouched=false,jobId;
 const resumeBinding=await isolateOpsScopes(db);
 const due=async(lane,kind,ref)=>(await q('select due_at from private.ops_due where lane=$1 and org_id=$2 and kind=$3 and ref_id=$4',[lane,org,kind,ref]))[0]?.due_at??null;
 const shadow=async lane=>(await q('select ticks::int,would_skip::int,gate_misses::int,visits::int,visit_misses::int from private.ops_due_shadow where lane=$1',[lane]))[0];
 try{
  const {platform,plan}=await fixturePlatform(),owner=await authUser('wf20-due-owner');
  const account=await must(owner,'account_get_v1');
  org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Synthetic WF20 due ledger',initial_plan_id:plan},key())).primary_id;
  // The fallback interval has one owner row; the user decision is one minute.
  assert.equal((await q("select extract(epoch from sweep_interval)::int s from private.ops_due_settings"))[0].s,60);
  // An outbox job of a lane is due at its retry time and leaves the ledger when it ends.
  jobId=key();const later=new Date(Date.now()+3600e3);
  await db.query("insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at) values($1::uuid,$2,'p06.report','wf20-due:'||$1::uuid::text,'pending',0,$3)",[jobId,org,later]);
  assert.equal((await due('p06','job',jobId)).getTime(),later.getTime());
  await db.query("update core.outbox_jobs set state='running',lease_until=clock_timestamp()+interval '60 seconds',attempts=1 where id=$1",[jobId]);
  assert((await due('p06','job',jobId))>new Date());
  await db.query("update core.outbox_jobs set state='succeeded',lease_until=null where id=$1",[jobId]);
  assert.equal(await due('p06','job',jobId),null);
  // Kinds outside the four lanes, such as invitation and email, never enter the ledger.
  const mail=key();
  await db.query("insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at) values($1::uuid,$2,'wf20.due_probe','wf20-due:'||$1::uuid::text,'pending',0,clock_timestamp())",[mail,org]);
  assert.equal((await q('select count(*)::int n from private.ops_due where ref_id=$1',[mail]))[0].n,0);
  await db.query("update core.outbox_jobs set state='cancelled' where id=$1",[mail]);
  // The subscription period end is a p07 due time that follows the row.
  const sub=(await q("select id,period_end from core.saas_subscriptions where org_id=$1 and state not in ('pending_payment','ended') order by created_at desc limit 1",[org]))[0];
  if(sub)assert.equal((await due('p07','period',sub.id)).getTime(),sub.period_end.getTime());
  // Only the lane identity may observe; client roles have no access.
  await assert.rejects(db.query("select private.ops_due_observe('p05',$1,false,true,clock_timestamp())",[org]),/FORBIDDEN/);
  for(const role of ['authenticated','service_role','ftk_ops_invitation'])for(const fn of ['private.ops_due_observe(text,uuid,boolean,boolean,timestamptz)','private.ops_due_lane_pending(text)','private.ops_due_mark(text,uuid,text,uuid,timestamptz)'])
   assert.equal((await q('select has_function_privilege($1::text,$2::text,$3::text) allowed',[role,fn,'execute']))[0].allowed,false);
  // A real p05 tick visits the bound organization: what was due before the visit
  // goes, a future row stays, the sweep time is recorded and nothing is missed.
  const past=key(),future=key();
  await db.query("select private.ops_due_mark('p05',$1,'probe',$2,clock_timestamp()-interval '1 minute'),private.ops_due_mark('p05',$1,'probe',$3,clock_timestamp()+interval '1 day')",[org,past,future]);
  health=(await q("select enabled from private.ops_worker_health where lane='p05'"))[0];
  await db.query(`alter role ftk_ops_p05 password '${password}'`);roleTouched=true;
  await db.query("insert into private.p05_worker_scopes values('ftk_ops_p05',$1)",[org]);
  await db.query("update private.ops_worker_health set enabled=true where lane='p05'");
  const url=new URL(context().env.DB_URL);assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname));url.username='ftk_ops_p05';url.password=password;
  worker=new pg.Client({connectionString:url.href});await worker.connect();
  const before=await shadow('p05');
  // Organization creation may queue in-app work; a visit that claims leaves the
  // ledger for the next visit, so tick until a visit has finished everything due.
  let ticks=0;
  do{await runOpsTick(worker,'p05');ticks++;}while(ticks<5&&await due('p05','probe',past)!==null);
  const first=await shadow('p05');
  assert.equal(first.ticks-before.ticks,ticks);assert(first.visits>before.visits);assert.equal(first.visit_misses,before.visit_misses);assert.equal(first.gate_misses,before.gate_misses);
  assert.equal(await due('p05','probe',past),null);assert.notEqual(await due('p05','probe',future),null);
  assert.equal((await q("select count(*)::int n from private.ops_due_sweeps where lane='p05' and org_id=$1 and swept_at>clock_timestamp()-interval '1 minute'",[org]))[0].n,1);
  // Right after the visit nothing is due and the sweep is fresh: the gate ends the
  // tick without visiting the organization.
  await runOpsTick(worker,'p05');
  const second=await shadow('p05');
  assert.equal(second.ticks-first.ticks,1);assert.equal(second.would_skip-first.would_skip,1);assert.equal(second.gate_misses,first.gate_misses);
  assert.equal(second.visits,first.visits);
  // A newly due row opens the gate again and the visit clears it.
  const again=key();
  await db.query("select private.ops_due_mark('p05',$1,'probe',$2,clock_timestamp()-interval '1 second')",[org,again]);
  await runOpsTick(worker,'p05');
  const third=await shadow('p05');
  assert.equal(third.would_skip,second.would_skip);assert(third.visits>second.visits);assert.equal(third.visit_misses,second.visit_misses);
  assert.equal(await due('p05','probe',again),null);assert.notEqual(await due('p05','probe',future),null);
 }finally{
  try{
   if(worker)await worker.end();
   if(org){
    await db.query("delete from private.ops_due where org_id=$1",[org]);
    await db.query("delete from private.ops_due_sweeps where org_id=$1",[org]);
   }
  }finally{
   try{
    await resumeBinding();
    if(org)await db.query("delete from private.p05_worker_scopes where db_role='ftk_ops_p05' and org_id=$1",[org]);
    if(health)await db.query("update private.ops_worker_health set enabled=$1 where lane='p05'",[health.enabled]);
   }finally{try{if(roleTouched)await db.query('alter role ftk_ops_p05 password null');}finally{await db.end();}}
  }
 }
});
test('WF20 a worker that meets a user lock steps back at once and keeps the attempt',async()=>{
 const db=await connect(),holder=await connect(),q=async(sql,args=[])=>(await db.query(sql,args)).rows,password=randomBytes(24).toString('hex');
 let worker,org,health,roleTouched=false,holding=false;
 const resumeBinding=await isolateOpsScopes(db);
 const waits=async()=>(await q("select waits::int,returned::int from private.ops_lock_waits where lane='p05'"))[0];
 const step=async(name,ctx)=>(await worker.query('select private.ops_tick_step($1,$2,$3::jsonb) ctx',['p05',name,ctx])).rows[0].ctx;
 const hold=async()=>{await holder.query('begin');holding=true;await holder.query('select 1 from core.organizations where id=$1 for update',[org]);};
 const release=async()=>{holding=false;await holder.query('rollback');};
 const timed=async run=>{const started=Date.now(),out=await run();return {out,ms:Date.now()-started};};
 try{
  const {platform,plan}=await fixturePlatform(),owner=await authUser('wf20-lock-owner');
  const account=await must(owner,'account_get_v1');
  org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Synthetic WF20 lock wait',initial_plan_id:plan},key())).primary_id;
  // A paid subscription opens normal access, so the lane may claim work.
  const center=(await must(owner,'center_create_v1',{org_id:org,name:'WF20 lock wait center',timezone:'UTC'},key())).primary_id;
  const payment=await must(owner,'saas_payment_submit_v1',{org_id:org,center_id:center,amount_minor:'1000',currency:'TRY',reference:'Synthetic WF20 lock wait',occurred_at:new Date().toISOString()},key());
  await must(platform,'saas_payment_verify_v1',{org_id:org,center_id:center,payment_id:payment.primary_id,accepted:true},key());
  // Only the lane identity may note a lock wait; client roles have no access.
  await assert.rejects(db.query("select private.ops_lock_wait('p05',null)"),/FORBIDDEN/);
  for(const role of ['authenticated','service_role','ftk_ops_invitation'])
   assert.equal((await q("select has_function_privilege($1::text,'private.ops_lock_wait(text,jsonb)','execute') allowed",[role]))[0].allowed,false);
  // A pending in-app delivery is claimable work for the lane.
  const person=(await q('select owner_person_id from core.organizations where id=$1',[org]))[0].owner_person_id,notice=key();
  await db.query("insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload) values($1,$2,$3,'security',$3,'{}')",[notice,org,person]);
  await db.query("insert into core.outbox_jobs(id,org_id,notification_id,kind,dedupe_key,state,attempts,next_attempt_at) values($1::uuid,$2,$3,'in_app',$1::text,'pending',0,clock_timestamp())",[key(),org,notice]);
  health=(await q("select enabled from private.ops_worker_health where lane='p05'"))[0];
  await db.query(`alter role ftk_ops_p05 password '${password}'`);roleTouched=true;
  await db.query("insert into private.p05_worker_scopes values('ftk_ops_p05',$1)",[org]);
  await db.query("update private.ops_worker_health set enabled=true where lane='p05'");
  const url=new URL(context().env.DB_URL);assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname));url.username='ftk_ops_p05';url.password=password;
  worker=new pg.Client({connectionString:url.href});await worker.connect();
  const before=await waits();
  // Claim: a user transaction holds the organization row. The claim gives way
  // well inside a second, takes nothing, reports no claim error and leaves the
  // due work for the next visit.
  let ctx=await step('start',null);assert.equal(ctx.org,org);
  await hold();
  let run=await timed(()=>step('claim',ctx));ctx=run.out;
  assert(run.ms<2000,`claim waited ${run.ms} ms`);assert.equal(ctx.busy,true);assert.equal(ctx.job,null);
  assert.equal(ctx.it_claim_error,false);assert.equal(ctx.claim_error,false);
  ctx=await step('execute',ctx);ctx=await step('advance',ctx);
  await release();
  assert.equal(ctx.next,'finish');assert.equal(ctx.busy,undefined);
  assert((await q("select count(*)::int n from private.ops_due where lane='p05' and org_id=$1 and kind='job'",[org]))[0].n>0);
  ctx=await step('finish',ctx);await step('unlock',ctx);
  assert.deepEqual((await q("select last_status,last_error_code from private.ops_worker_health where lane='p05'"))[0],{last_status:'idle',last_error_code:null});
  const afterClaim=await waits();
  assert.equal(afterClaim.waits-before.waits,1);assert.equal(afterClaim.returned,before.returned);
  // Execute: the claim succeeds, then the user lock arrives. The work rolls back,
  // the claim goes back with its attempt and nothing counts as a failure.
  ctx=await step('start',null);ctx=await step('claim',ctx);
  assert(ctx.job,`a claimable delivery: ${JSON.stringify(ctx)}`);const job=ctx.job.request.job_id;
  assert.deepEqual((await q('select state,attempts::int attempts from core.outbox_jobs where id=$1',[job]))[0],{state:'running',attempts:1});
  await hold();
  run=await timed(()=>step('execute',ctx));ctx=run.out;
  await release();
  assert(run.ms<2000,`execute waited ${run.ms} ms`);
  assert.equal(ctx.busy,true);assert.equal(ctx.claimed,false);assert.equal(ctx.claims,0);assert.equal(ctx.failures,0);assert.equal(ctx.code,null);
  const back=(await q('select state,attempts::int attempts,lease_until,next_attempt_at>clock_timestamp() later from core.outbox_jobs where id=$1',[job]))[0];
  assert.deepEqual(back,{state:'retry_wait',attempts:0,lease_until:null,later:true});
  assert.equal((await q("select count(*)::int n from private.p05_jobs where job_id=$1 and safe_error_code is not null",[job]))[0].n,0);
  assert.equal((await q("select count(*)::int n from private.ops_due where lane='p05' and kind='job' and ref_id=$1",[job]))[0].n,1);
  ctx=await step('advance',ctx);assert.equal(ctx.next,'finish');
  ctx=await step('finish',ctx);await step('unlock',ctx);
  assert.deepEqual((await q("select last_status,last_error_code from private.ops_worker_health where lane='p05'"))[0],{last_status:'idle',last_error_code:null});
  const afterExecute=await waits();
  assert.equal(afterExecute.waits-afterClaim.waits,1);assert.equal(afterExecute.returned-afterClaim.returned,1);
  // Without the user lock the next tick delivers it on its first attempt.
  await db.query('update core.outbox_jobs set next_attempt_at=clock_timestamp() where id=$1',[job]);
  await runOpsTick(worker,'p05');
  assert.deepEqual((await q('select state,attempts::int attempts from core.outbox_jobs where id=$1',[job]))[0],{state:'succeeded',attempts:1});
 }finally{
  try{
   if(holding)await holder.query('rollback');
   if(worker)await worker.end();
   if(org){
    await db.query("delete from private.ops_due where org_id=$1",[org]);
    await db.query("delete from private.ops_due_sweeps where org_id=$1",[org]);
   }
  }finally{
   try{
    await resumeBinding();
    if(org)await db.query("delete from private.p05_worker_scopes where db_role='ftk_ops_p05' and org_id=$1",[org]);
    if(health)await db.query("update private.ops_worker_health set enabled=$1 where lane='p05'",[health.enabled]);
   }finally{try{if(roleTouched)await db.query('alter role ftk_ops_p05 password null');}finally{await holder.end();await db.end();}}
  }
 }
});
