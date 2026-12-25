import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {build} from 'esbuild';
import {newUuidV7 as key} from '../scripts/uuid.mjs';
import {authUser,call,context,fixturePlatform,must} from './api-client.mjs';

const compiled=await build({entryPoints:['supabase/functions/backend-v1/account-erasure.ts'],bundle:true,platform:'browser',format:'esm',write:false});
const {accountErasureTick}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const origin='https://synthetictestproject.supabase.co',lane='ftk_ops_p07_privacy';

// A member's deletion request runs to its closing receipt through the hosted
// worker role, the signed tick and the real native Auth provider.
export async function verifyAccountErasureCompletion({db,connect}){
 const {env}=context(),signing=randomBytes(32).toString('hex'),password=randomBytes(24).toString('hex');
 const rows=async(sql,args=[])=>(await db.query(sql,args)).rows,one=async(sql,args)=>(await rows(sql,args))[0];
 const bank=()=>Array.from({length:512},key);
 const [dispatch]=await rows('select to_jsonb(c) value from private.invitation_dispatch_config c');
 const [policy]=await rows('select * from private.account_erasure_policy');
 const [scope]=await rows('select 1 from private.p07_privacy_worker_scopes where db_role=$1 and org_id is null',[lane]);
 assert.equal((await one("select to_regnamespace('net') is null as free")).free,true,'the local stack has no pg_net to shadow');
 const secrets=[];let worker;
 try{
  for(const value of ['synthetic-anon',signing])secrets.push((await one('select vault.create_secret($1) id',[value])).id);
  await db.query('delete from private.invitation_dispatch_config');
  await db.query('insert into private.invitation_dispatch_config(singleton,enabled,backend_origin,anon_secret_id,signing_secret_id) values(true,true,$1,$2,$3)',[origin,...secrets]);
  await db.query('create schema net');
  await db.query('create table net.posted(id bigint generated always as identity,url text,body jsonb,headers jsonb)');
  await db.query(`create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer) returns bigint language sql as
   'insert into net.posted(url,body,headers) values($1,$2,$3) returning id'`);
  if(!scope)await db.query('insert into private.p07_privacy_worker_scopes values($1,null)',[lane]);
  await db.query(`alter role ${lane} password '${password}'`);
  const url=new URL(env.DB_URL);url.username=lane;url.password=password;worker=await connect(url.href);

  const rename=async(user,display_name)=>{
   const {items:[{versions}]}=await must(user,'management_state_get_v1',{operation:'account_profile_update_v1',selector:{operation:'account_profile_update_v1',key:{}}});
   await must(user,'account_profile_update_v1',{expected_version:versions[0].version,display_name},key());
  };
  const control=await authUser('account-erasure-control'),controlAccount=await must(control,'account_get_v1');
  await rename(control,'Synthetic kept member');
  const user=await authUser('account-erasure-target'),{id:account}=await must(user,'account_get_v1');
  await rename(user,'Synthetic erased member');
  await db.query("insert into private.studio_setup_requests(id,account_id,name) values($1,$2,'Synthetic unopened studio'),($3,$4,'Synthetic kept studio')",[key(),account,key(),controlAccount.id]);
  await db.query("update private.account_erasure_policy set automatic_from=clock_timestamp()+interval '1 hour',managed_backup_days=null,withdrawal_days=14");
  const {platform,plan}=await fixturePlatform();
  const org=(await must(platform,'organization_create_v1',{verified_account_id:controlAccount.id,name:'Synthetic withdrawal studio',initial_plan_id:plan},key())).primary_id;
  const person=key(),link=key(),role=key();
  await db.query("insert into core.people(id,org_id,display_name,state) values($1,$2,'Synthetic member','active')",[person,org]);
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',clock_timestamp())",[link,org,account,person]);
  await db.query("insert into core.role_assignments(id,org_id,person_id,account_link_id,role,state) values($1,$2,$3,$4,'org_manager','active')",[role,org,person,link]);
  // The member belongs to one center of this organization and to another organization.
  const center=(await must(control,'center_create_v1',{org_id:org,name:'Synthetic member center',timezone:'UTC'},key())).primary_id,elsewhere=(await must(control,'center_create_v1',{org_id:org,name:'Synthetic other center',timezone:'UTC'},key())).primary_id;
  await db.query("insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at) values($1,$2,$3,$4,'student','active',clock_timestamp())",[key(),org,center,person]);
  const subscribe=async(reader,org_id,center_id)=>{const paid=await must(reader,'saas_payment_submit_v1',{org_id,center_id,amount_minor:'1000',currency:'TRY',reference:'synthetic erasure',occurred_at:new Date().toISOString()},key());await must(platform,'saas_payment_verify_v1',{org_id,center_id,payment_id:paid.primary_id,accepted:true},key());};
  await subscribe(control,org,center);
  const staff=async(slug,at)=>{const member=await authUser(slug),{id}=await must(member,'account_get_v1'),person_id=key();await db.query("insert into core.people(id,org_id,display_name,state) values($1,$2,$3,'active')",[person_id,org,slug]);
   await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',clock_timestamp())",[key(),org,id,person_id]);await must(control,'center_manager_assign_v1',{org_id:org,center_id:at,person_id},key());return member;};
  const manager=await staff('erasure-manager',center),neighbour=await staff('erasure-neighbour',elsewhere);
  const stranger=await authUser('erasure-stranger'),strangerOrg=(await must(platform,'organization_create_v1',{verified_account_id:(await must(stranger,'account_get_v1')).id,name:'Synthetic unrelated studio',initial_plan_id:plan},key())).primary_id;
  const strangerCenter=(await must(stranger,'center_create_v1',{org_id:strangerOrg,name:'Synthetic unrelated center',timezone:'UTC'},key())).primary_id,strangerPerson=key();
  await db.query("insert into core.people(id,org_id,display_name,state) values($1,$2,'Synthetic visitor','active')",[strangerPerson,strangerOrg]);
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',clock_timestamp())",[key(),strangerOrg,account,strangerPerson]);
  await db.query("insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at) values($1,$2,$3,$4,'student','active',clock_timestamp())",[key(),strangerOrg,strangerCenter,strangerPerson]);
  await subscribe(stranger,strangerOrg,strangerCenter);
  const followed=async(reader=manager,org_id=org,center_id=center)=>{const page=await must(reader,'tracking_directory_get_v1',{org_id,center_id,kind:'account_deletion',page:{limit:50}});assert.equal(page.total_count,page.items.length);return page.items;};
  const recorded=async(reader=manager,org_id=org,center_id=center)=>(await must(reader,'audit_list_v1',{org_id,center_id,page:{limit:200}})).items.filter(x=>/^(account_delete_|privacy_execute)/.test(x.action)||x.action==='account_profile_update_v1');
  await rename(user,'Synthetic linked member');await rename(user,'Synthetic erased member');
  const named=await recorded();assert.deepEqual(named.map(x=>x.action),['account_profile_update_v1','account_profile_update_v1']);
  const login=async()=>{
   const response=await fetch(env.API_URL+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:env.ANON_KEY,'content-type':'application/json'},body:JSON.stringify({email:user.email,password:user.password})});
   assert.equal(response.ok,true);user.jwt=(await response.json()).access_token;
  };
  const remove=async()=>{
   const preview=await must(user,'account_delete_preview_v1');
   const {job_id}=await must(user,'account_delete_apply_v1',{preview:{id:preview.id,token:preview.token},reauth:user.jwt},key());
   await login();return job_id;
  };
  const code=async(operation,body,operationKey)=>(await call(user,operation,body,operationKey)).result.error?.code;
  const membership=async()=>one(`select l.state link,r.state role,a.state account,a.disabled_at is null enabled from core.account_links l
   join core.role_assignments r on r.account_link_id=l.id join core.accounts a on a.id=l.account_id where l.id=$1`,[link]);

  // The member may take the request back for fourteen days. Nothing is erased meanwhile.
  assert.equal(await code('account_delete_status_get_v1'),'NOT_FOUND');
  assert.equal(await code('account_delete_cancel_v1',{},key()),'NOT_FOUND');
  const withdrawn=await remove();
  assert.deepEqual(await membership(),{link:'revoked',role:'inactive',account:'deletion_pending',enabled:false});
  const waiting=await must(user,'account_delete_status_get_v1');
  assert.equal(waiting.job_id,withdrawn);assert.equal(waiting.state,'requested');
  assert.equal(new Date(waiting.cancellable_until)-new Date(waiting.requested_at),14*86400000);
  const [seen]=await followed();
  assert.deepEqual([seen.state,seen.can_retry,seen.can_apply,seen.subject,seen.account_deletion.person_id],['withdrawal_period',false,false,{type:'people',id:person},person]);
  for(const field of ['requested_at','cancellable_until'])assert.equal(new Date(seen.account_deletion[field]).getTime(),new Date(waiting[field]).getTime(),field);
  assert.deepEqual(await followed(neighbour,org,elsewhere),[],'a center the person never belonged to sees nothing');
  const [away]=await followed(stranger,strangerOrg,strangerCenter);assert.equal(away.account_deletion.person_id,strangerPerson);assert.notEqual(away.account_deletion.state,undefined);
  for(const [item,hidden] of [[seen,[strangerOrg,strangerPerson,strangerCenter,'unrelated','visitor',account,user.id,user.email]],[away,[org,person,center,'withdrawal studio',account,user.id,user.email]]])for(const text of hidden)assert(!JSON.stringify(item).includes(text),'nothing of another organization or the account');
  const queued=async()=>(await worker.query('select private.p07_privacy_claim(null,$1,50) jobs',[bank()])).rows[0].jobs.filter(entry=>entry.request.job_id===withdrawn);
  assert.deepEqual(await queued(),[],'the worker does not see a request inside its withdrawal period');
  await db.query("update private.p07_privacy_jobs set next_attempt_at='-infinity' where id=$1",[withdrawn]);
  const [early]=await queued();
  assert.equal((await worker.query('select private.p07_privacy_execute($1,$2) result',[early.request,bank()])).rows[0].result.data.state,'retry_wait');
  assert.deepEqual(await one(`select j.state,j.next_attempt_at=j.cancellable_until waits,p.state request,m.request_id manifest
   from private.p07_privacy_jobs j join core.privacy_requests p on p.id=j.request_id left join private.p07_privacy_manifests m on m.request_id=p.id where j.id=$1`,[withdrawn]),
   {state:'retry_wait',waits:true,request:'requested',manifest:null});
  await assert.rejects(db.query('select private.account_erasure_approve(request_id,$2) from private.p07_privacy_jobs where id=$1',[withdrawn,'too early']),/FORBIDDEN/);
  const cancelKey=key(),cancelled=await must(user,'account_delete_cancel_v1',{},cancelKey);
  assert.equal(cancelled.primary_id,account);assert.equal(cancelled.replayed,false);
  assert.deepEqual(await must(user,'account_delete_cancel_v1',{},cancelKey),{...cancelled,replayed:true});
  const [stopped]=await followed();assert.deepEqual([stopped.id,stopped.state,stopped.account_deletion.cancellable_until],[seen.id,'cancelled',null]);
  const states=x=>x.map(y=>[y.action,y.diff.changes.find(c=>c.field==='deletion_state')?.new_value]);
  assert.deepEqual(states((await recorded()).slice(2)),[['account_delete_apply_v1','requested'],['account_delete_cancel_v1','cancelled']]);
  assert.deepEqual(await membership(),{link:'active',role:'inactive',account:'active',enabled:true});
  assert.equal((await must(user,'account_get_v1')).display_name,'Synthetic erased member');
  assert.equal(await code('account_delete_cancel_v1',{},key()),'NOT_FOUND');
  assert.equal((await must(user,'job_status_get_v1',{org_id:null,job_id:withdrawn})).state,'cancelled');
  await db.query("update private.p07_privacy_jobs set next_attempt_at='-infinity' where id=$1",[withdrawn]);
  assert.deepEqual(await queued(),[]);
  await db.query("update core.privacy_requests set requested_at=requested_at-interval '40 days' where id=(select request_id from private.p07_privacy_jobs where id=$1)",[withdrawn]);
  assert.deepEqual(await rows('select 1 from private.erasure_deadline_requests() d join private.p07_privacy_jobs j on j.request_id=d.request_id where j.id=$1',[withdrawn]),[]);

  // A person linked to another account meanwhile stays with that account.
  const conflicted=await remove(),replacement=key();
  const other=await authUser('account-erasure-replacement'),{id:otherAccount}=await must(other,'account_get_v1');
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',clock_timestamp())",[replacement,org,otherAccount,person]);
  await must(user,'account_delete_cancel_v1',{},key());
  assert.equal((await membership()).link,'revoked');
  assert.equal((await one('select state from private.p07_privacy_jobs where id=$1',[conflicted])).state,'cancelled');
  await db.query("update core.account_links set state='revoked' where id=$1",[replacement]);await db.query("update core.account_links set state='active' where id=$1",[link]);

  const job=await remove();
  await db.query("update private.p07_privacy_jobs set cancellable_until=clock_timestamp()-interval '1 second' where id=$1",[job]);
  assert.equal((await must(user,'account_delete_status_get_v1')).cancellable_until,null);
  assert.equal(await code('account_delete_cancel_v1',{},key()),'INVALID_STATE_TRANSITION');
  const current=async(reader,org_id,center_id)=>(await followed(reader,org_id,center_id)).at(-1);
  let watched=await current();const reference=watched.account_deletion.support_reference;assert.equal(watched.state,'running');assert.match(reference,/^[0-9A-F]{12}$/);
  const {request_id:request}=await one('select request_id from private.p07_privacy_jobs where id=$1',[job]);

  const claim=async()=>{
   await db.query(`update private.p07_privacy_jobs set next_attempt_at='-infinity',
    lease_until=case when state='running' then clock_timestamp()-interval '1 second' end where id=$1`,[job]);
   const [entry]=(await worker.query('select private.p07_privacy_claim(null,$1,1) jobs',[bank()])).rows[0].jobs;
   assert.equal(entry.request.job_id,job);return entry.request;
  };
  const execute=async entry=>{
   const {result}=(await worker.query('select private.p07_privacy_execute($1,$2) result',[entry,bank()])).rows[0];
   assert.equal(result.ok,true,JSON.stringify(result.error));return result.data.state;
  };
  const pass=async()=>execute(await claim());
  const scopes=async()=>(await one('select scopes from private.p07_privacy_manifests where request_id=$1',[request])).scopes;
  const pending=async()=>Object.entries(await scopes()).filter(([,value])=>value.state!=='completed').map(([name])=>name).sort();
  const posted=()=>rows('select url,body,headers from net.posted order by id');
  const present=async()=>(await one('select count(*)::int n from auth.users where id=$1',[user.id])).n;
  const tick=(message,{provider,headers={}}={})=>accountErasureTick(
   new Request(message.url,{method:'POST',headers:{...message.headers,...headers},body:JSON.stringify(message.body)}),
   name=>({SUPABASE_URL:origin,SUPABASE_SERVICE_ROLE_KEY:env.SERVICE_ROLE_KEY,FTK_INVITATION_TICK_SECRET:signing})[name],
   (target,options)=>{assert(target.startsWith(origin+'/'));return options.method==='DELETE'&&provider?provider():fetch(target.replace(origin,env.API_URL),options);});

  // A request made before the automatic start needs an explicit approval.
  assert.equal(await pass(),'retry_wait');
  assert.equal((await scopes()).database.profile.state,'unbound');
  assert.deepEqual(await rows('select 1 from private.account_erasure_approvals where request_id=$1',[request]),[]);
  await assert.rejects(worker.query("select private.account_erasure_approve($1,'self')",[request]),/permission denied/);

  await db.query("update private.account_erasure_policy set automatic_from=clock_timestamp()-interval '1 hour'");
  assert.equal(await pass(),'retry_wait');
  assert.equal((await one('select approval_reference from private.account_erasure_approvals where request_id=$1',[request])).approval_reference,'member_request');
  assert.equal((await scopes()).database.profile.state,'completed');
  assert.equal((await scopes()).exports.database_exports.state,'completed');
  assert.deepEqual(await posted(),[],'native deletion waits for the committed profile and export proofs');

  const hold=key();
  await db.query("insert into core.retention_holds(id,subject_table,subject_id,reason,authority_reference,review_at) values($1,'accounts',$2,'Synthetic hold','synthetic-test',clock_timestamp())",[hold,account]);
  assert.equal(await pass(),'retry_wait');
  assert.equal((await scopes()).auth.principal_erasure.state,'held');
  assert.deepEqual(await posted(),[]);
  watched=await current();assert.deepEqual([watched.state,watched.account_deletion.reason,watched.account_deletion.support_reference],['stuck','RETENTION_HOLD',reference]);
  assert.equal((await must(manager,'tracking_directory_get_v1',{org_id:org,center_id:center,kind:'tracked',card:'attention',page:{}})).items.at(-1).id,watched.id);
  await db.query('delete from core.retention_holds where id=$1',[hold]);

  const first=await claim();
  assert.equal(await execute(first),'running');assert.equal(await execute(first),'running');
  const [message,...repeated]=await posted();
  assert.deepEqual(repeated,[],'one lease sends one provider request');
  assert.equal(message.url,origin+'/functions/v1/backend-v1/account_erasure_tick');
  assert.deepEqual(Object.keys(message.body),['request_id']);
  assert.doesNotMatch(JSON.stringify(message),new RegExp([user.id,account,user.email,signing].join('|')));
  assert.equal((await tick(message,{headers:{'x-ftk-worker-signature':'0'.repeat(64)}})).status,403);
  assert.equal((await tick(message,{provider:()=>new Response('',{status:500})})).status,503);
  assert.deepEqual(await (await tick(message)).json(),{claimed:0},'a used tick cannot reach the provider again');
  assert.equal(await present(),1);

  watched=await current();assert.equal(watched.state,'running');
  assert.equal(await pass(),'running');
  const retry=(await posted()).at(-1);
  assert.notEqual(retry.body.request_id,message.body.request_id);
  assert.deepEqual(await (await tick(retry)).json(),{claimed:1,deleted:true});
  assert.equal(await present(),0);
  assert.equal((await one('select state from private.p07_privacy_jobs where id=$1',[job])).state,'retry_wait','the provider transaction ends the lease');
  assert.equal(Number((await one('select attempts from private.p07_privacy_jobs where id=$1',[job])).attempts),0,'waiting for the provider uses no attempt');

  // Every live surface is proven, but nobody has stated the backup rule yet.
  assert.equal(await pass(),'retry_wait');
  assert.deepEqual(await pending(),['backups']);
  assert.equal((await one('select state from core.privacy_requests where id=$1',[request])).state,'partial');
  watched=await current();assert.deepEqual([watched.state,watched.account_deletion.reason],['retry_wait',null]);assert(new Date(watched.account_deletion.next_attempt_at)>new Date());assert.equal(watched.next_attempt_at,watched.account_deletion.next_attempt_at);
  assert.deepEqual(await rows('select 1 from core.operation_receipts where actor_account_id=$1 and org_id is null and result is not null',[account]),[]);
  assert.deepEqual(await rows('select 1 from private.studio_setup_requests where account_id=$1',[account]),[]);
  await db.query('update private.account_erasure_policy set managed_backup_days=30');
  assert.equal(await pass(),'retry_wait');
  assert.deepEqual(await pending(),['backups']);
  assert(new Date((await scopes()).backups.managed_copies.clear_at)-Date.now()>29*86400000);

  await db.query('update private.account_erasure_policy set managed_backup_days=0');
  const last=await claim();
  assert.equal(await execute(last),'succeeded');assert.equal(await execute(last),'succeeded');
  assert.deepEqual(await pending(),[]);
  const closed=await one(`select p.state,p.completed_at=c.completed_at same_time,a.state account_state,j.state job_state,e.detail
   from core.privacy_requests p join private.account_erasure_completions c on c.request_id=p.id join core.accounts a on a.id=c.account_id
   join private.p07_privacy_jobs j on j.request_id=p.id join private.p07_lifecycle_events e on e.operation_id=c.operation_id where p.id=$1`,[request]);
  assert.deepEqual(closed,{state:'completed',same_time:true,account_state:'deleted',job_state:'succeeded',
   detail:{request_id:request,job_id:job,state:'completed',physical_erasure_complete:true}});
  await assert.rejects(db.query('delete from private.account_erasure_completions where request_id=$1',[request]),/INTEGRITY_VIOLATION/);
  assert.deepEqual((await worker.query('select private.p07_privacy_claim(null,$1,50) jobs',[bank()])).rows[0].jobs.filter(entry=>entry.request.job_id===job),[]);

  // Its organizations keep the request, the outcome and the person's earlier names.
  watched=await current();assert.deepEqual([watched.state,watched.account_deletion.next_attempt_at,watched.account_deletion.reason],['completed',null,null]);assert(watched.account_deletion.completed_at);
  const history=await recorded();assert.deepEqual(history.slice(0,2).map(x=>[x.id,x.created_at,x.subject,x.diff]),named.map(x=>[x.id,x.created_at,x.subject,x.diff]),'the old name changes are still listed');
  assert.deepEqual(states(history.slice(2)),[['account_delete_apply_v1','requested'],['account_delete_cancel_v1','cancelled'],['account_delete_apply_v1','requested'],['account_delete_cancel_v1','cancelled'],['account_delete_apply_v1','requested'],['privacy_execute_v1','completed']]);
  assert.deepEqual(history.at(-1).tracking_items,[{kind:'account_deletion',id:watched.id}]);assert.equal(history.at(-1).actor_state,'system');
  assert.equal((await current(stranger,strangerOrg,strangerCenter)).state,'completed');assert(!JSON.stringify([history,watched]).includes(account));
  assert.equal((await must(control,'account_get_v1')).display_name,'Synthetic kept member');
  assert.equal((await rows('select 1 from private.studio_setup_requests where account_id=$1',[controlAccount.id])).length,1);
  assert((await rows('select 1 from core.operation_receipts where actor_account_id=$1 and result is not null',[controlAccount.id])).length>0);
  assert.equal((await call(user,'account_get_v1')).result.ok,false);
 }finally{
  if(worker)await worker.end();
  await db.query(`alter role ${lane} password null`);
  await db.query('drop schema if exists net cascade');
  if(!scope)await db.query('delete from private.p07_privacy_worker_scopes where db_role=$1 and org_id is null',[lane]);
  await db.query('update private.account_erasure_policy set automatic_from=$1,managed_backup_days=$2,withdrawal_days=$3',[policy.automatic_from,policy.managed_backup_days,policy.withdrawal_days]);
  await db.query('delete from private.invitation_dispatch_config');
  if(dispatch)await db.query('insert into private.invitation_dispatch_config select * from jsonb_populate_record(null::private.invitation_dispatch_config,$1::jsonb)',[JSON.stringify(dispatch.value)]);
  await db.query('delete from vault.secrets where id=any($1::uuid[])',[secrets]);
 }
}
