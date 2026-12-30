import test,{resources} from './p07-diagnostics.mjs';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createHmac} from 'node:crypto';
import {authUser,fixturePlatform,must,call,context,asOrganizationManager} from './api-client.mjs';
import {newUuidV7 as id} from '../scripts/uuid.mjs';
import {timedFetch} from './request-diagnostics.mjs';
import {configurationSql} from '../scripts/configure-invitation-delivery.mjs';
const compiled=await build({entryPoints:['supabase/functions/backend-v1/invitation-delivery.ts'],bundle:true,platform:'browser',format:'esm',write:false});
const {invitationTick:runtimeTick}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const compiledEvents=await build({entryPoints:['supabase/functions/backend-v1/email-events.ts'],bundle:true,platform:'browser',format:'esm',write:false});
const {emailEvents:receiveEmailEvent}=await import('data:text/javascript;base64,'+Buffer.from(compiledEvents.outputFiles[0].text).toString('base64'));
const workerSigning='b'.repeat(64);
// Test-only operational environment; all existing Auth/RPC assertions stay intact.
const invitationTick=(request,env,send,now)=>runtimeTick(request,name=>name==='FTK_INVITATION_TICK_SECRET'?workerSigning:env(name),send,now);
test('XREQ-003: native Auth invitation job scope, durable leases and provider handoff',async t=>{
 const {env}=context(),guard=resources(t),db=await guard.connect(env.DB_URL),{platform,plan}=await fixturePlatform();
 const owner=await authUser('invite-owner'),member=await authUser('invite-recipient'),foreign=await authUser('invite-foreign');
 const account=await must(owner,'account_get_v1');await must(member,'account_get_v1');await must(foreign,'account_get_v1');
 const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Invitation acceptance',initial_plan_id:plan},id())).primary_id;
 const center=(await must(owner,'center_create_v1',{org_id:org,name:'Invitation center',timezone:'Europe/Istanbul'},id())).primary_id;
 const person=(await db.query('select owner_person_id from core.organizations where id=$1',[org])).rows[0].owner_person_id;
 await must(owner,'center_manager_assign_v1',{org_id:org,center_id:center,person_id:person},id());
 const payment=await must(owner,'saas_payment_submit_v1',{org_id:org,center_id:center,amount_minor:'1000',currency:'TRY',reference:'synthetic XREQ-003',occurred_at:new Date().toISOString()},id());
 await must(platform,'saas_payment_verify_v1',{org_id:org,center_id:center,payment_id:payment.primary_id,accepted:true},id());
 const target=(await must(owner,'person_create_v1',{org_id:org,center_id:center,display_name:'Invitation target',contacts:[{kind:'email',value:member.email}]},id())).primary_id;
 const secret=(await db.query("select vault.create_secret('synthetic-resend-invitation-key') id")).rows[0].id;
 await db.query('insert into private.invitation_sender_config(org_id,enabled,from_email,app_origin,resend_secret_id) values($1,true,$2,$3,$4)',[org,'sender@ftksaas.invalid','https://invitation.ftksaas.invalid',secret]);
 const send=()=>must(owner,'account_access_send_v1',{org_id:org,center_id:center,person_id:target},id());
 const status=job=>must(owner,'job_status_get_v1',{org_id:org,center_id:center,job_id:job});
 const worker=async(r,aux)=>{
  const res=await timedFetch('invitation.worker_rpc',env.API_URL+'/rest/v1/rpc/outbox_deliver_v1',{method:'POST',headers:{authorization:'Bearer '+env.SERVICE_ROLE_KEY,apikey:env.SERVICE_ROLE_KEY,'content-type':'application/json','Content-Profile':'api_v1'},body:JSON.stringify({p_request:r,p_actor_auth_id:null,p_session_id:null,p_ids:[],p_aux:aux})});
  assert.equal(res.status,200);return res.json();
 };
 const claim=async()=> (await worker({request_id:id()},{invitation_phase:'claim'}))._internal_invitation;
 let job,lease;const emailEvents=[];
 try{
  await t.test('sender reads pending invitation while another account, tenant and center do not',async()=>{
   job=(await send()).job_id;const pending=await status(job);assert.equal(pending.state,'pending');assert.equal(pending.total_count,1);assert.equal(pending.progress_count,0);assert.equal(pending.result_reference,null);
   for(const [u,b] of [[foreign,{org_id:org,job_id:job}],[owner,{org_id:id(),job_id:job}],[owner,{org_id:org,center_id:id(),job_id:job}]]){
    const denied=await call(u,'job_status_get_v1',b);assert.equal(denied.result.ok,false);assert.equal(denied.result.error.code,'NOT_FOUND');
   }
   const privateRpc=await timedFetch('invitation.denied_rpc',env.API_URL+'/rest/v1/rpc/outbox_deliver_v1',{method:'POST',headers:{authorization:'Bearer '+owner.jwt,apikey:env.ANON_KEY,'Content-Profile':'api_v1','content-type':'application/json'},body:JSON.stringify({p_request:{request_id:id()},p_actor_auth_id:null,p_session_id:null,p_ids:[],p_aux:{invitation_phase:'claim'}})});await privateRpc.arrayBuffer();assert([401,403,404].includes(privateRpc.status));
  });
  await t.test('Cron skips a recent idle tick but dispatches due work and stale health checks',async()=>{
   await db.query('begin');
   try{
    const observed='2080-11-25T12:00:00.000Z';
    const required=async seconds=>(await db.query(
     'select private.invitation_dispatch_needed($1::timestamptz+make_interval(secs=>$2)) needed',[observed,seconds]
    )).rows[0].needed;
    await db.query('insert into private.invitation_ticks(request_id,created_at) values($1,$2)',[id(),observed]);
    await db.query("update core.outbox_jobs set state='retry_wait',next_attempt_at=$2::timestamptz+interval '31 seconds' where id=$1",[job,observed]);
    assert.equal(await required(30),false);
    assert.equal(await required(31),true);
    await db.query('update private.invitation_sender_config set enabled=false where org_id=$1',[org]);
    assert.equal(await required(31),false);
    assert.equal(await required(45),true);

    const emailJob=id();
    await db.query(`insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,lease_until)
     values($1,$2,'transactional_email',$1::uuid::text,'running',1,$3::timestamptz+interval '30 seconds')`,[emailJob,org,observed]);
    await db.query('insert into private.transactional_email_jobs(job_id,org_id,center_id,subject_version) values($1,$2,$3,1)',[emailJob,org,center]);
    assert.equal(await required(29),false);
    assert.equal(await required(30),true);
    const acl=(await db.query(`select
      has_function_privilege('ftk_ops_invitation','private.invitation_dispatch()','execute') dispatch,
      has_function_privilege('service_role','private.invitation_dispatch_needed(timestamptz)','execute') service_probe,
      has_function_privilege('authenticated','private.invitation_dispatch_needed(timestamptz)','execute') authenticated_probe`
    )).rows[0];
    assert.deepEqual(acl,{dispatch:true,service_probe:false,authenticated_probe:false});
   }finally{await db.query('rollback');}
  });
  await t.test('supersession cancels queued old job; same signed tick is consumed once',async()=>{
   const old=job;job=(await send()).job_id;assert.equal((await status(old)).state,'cancelled');
   const preferences=await must(member,'settings_get_v1',{scope:'user'});await must(member,'settings_update_v1',{scope:'user',expected_version:preferences.version,patch:{language:'en'}},id());
   const r={request_id:id()};lease=(await worker(r,{invitation_phase:'claim'}))._internal_invitation;assert.equal(lease.job_id,job);assert.equal(lease.catalog.language,'en');assert.equal(lease.catalog.content.title,'FtkSaaS account access invitation');assert.equal((await db.query("select count(*)::int n from core.account_links where org_id=$1 and person_id=$2 and state='active'",[org,target])).rows[0].n,0);assert.equal((await worker(r,{invitation_phase:'claim'}))._internal_invitation,null);
   assert.equal(await claim(),null);assert.equal((await status(job)).state,'running');
   const denied=await worker({...lease,lease_token:'wrong'},{invitation_phase:'authorize'}).catch(()=>null);assert.equal(denied,null);
  });
  await t.test('expired lease is reclaimed and old completion cannot overwrite the new claim',async()=>{
   await db.query("update core.outbox_jobs set lease_until=now()-interval '1 second' where id=$1",[job]);const old=lease;lease=await claim();assert.equal(lease.job_id,job);assert.notEqual(lease.lease_token,old.lease_token);
   await assert.rejects(worker(old,{invitation_phase:'finish',provider_reference:id()}));
   const result=await worker(lease,{invitation_phase:'finish',retryable:true});assert.equal(result.state,'retry_wait');assert.equal((await status(job)).safe_error_code,'TEMPORARY_FAILURE');
  });
  await t.test('a provider configuration change cannot change an in-flight job credential or message',async()=>{
   const next=(await db.query("select vault.create_secret('synthetic-different-provider-key') id")).rows[0].id;
   await db.query("update private.invitation_sender_config set resend_secret_id=$2,from_email='changed@ftksaas.invalid',app_origin='https://changed.ftksaas.invalid' where org_id=$1",[org,next]);
   try{await db.query('update core.outbox_jobs set next_attempt_at=now() where id=$1',[job]);const c=await claim();assert.equal(c.api_key,'synthetic-resend-invitation-key');assert.equal(c.from_email,'sender@ftksaas.invalid');assert.equal(c.app_origin,'https://invitation.ftksaas.invalid');await worker(c,{invitation_phase:'finish',retryable:true});}
   finally{await db.query("update private.invitation_sender_config set resend_secret_id=$2,from_email='sender@ftksaas.invalid',app_origin='https://invitation.ftksaas.invalid' where org_id=$1",[org,secret]);await db.query('delete from vault.secrets where id=$1',[next]);}
  });
  await t.test('retries outlast three attempts, read a corrected provider key and stop after ten',async()=>{
   const retry=async attempts=>{
    await db.query('update core.outbox_jobs set attempts=$2,next_attempt_at=now() where id=$1',[job,attempts]);
    const c=await claim();assert.equal(c.job_id,job);
    return {key:c.api_key,state:(await worker(c,{invitation_phase:'finish',retryable:true})).state};
   };
   await db.query("select vault.update_secret($1,'synthetic-corrected-provider-key')",[secret]);
   try{assert.deepEqual(await retry(3),{key:'synthetic-corrected-provider-key',state:'retry_wait'});}
   finally{await db.query("select vault.update_secret($1,'synthetic-resend-invitation-key')",[secret]);}
   assert.deepEqual(await retry(9),{key:'synthetic-resend-invitation-key',state:'failed'});
   assert.equal((await status(job)).safe_error_code,'TEMPORARY_FAILURE');assert.equal(await claim(),null);
  });
  await t.test('expired or revoked invitations are cancelled before claim without a provider attempt',async()=>{
   for(const state of ['expired','revoked']){
    job=(await send()).job_id;
    const invitation=(await db.query('select invitation_id from private.invitation_deliveries where job_id=$1',[job])).rows[0].invitation_id;
    if(state==='expired')await db.query("update core.invitations set expires_at=clock_timestamp()-interval '1 second' where id=$1",[invitation]);
    else await db.query("update core.invitations set state='revoked',version=version+1 where id=$1",[invitation]);
    assert.equal(await claim(),null);
    assert.equal((await status(job)).state,'cancelled');
    const stored=(await db.query('select attempts::int,provider_reference,lease_until from core.outbox_jobs where id=$1',[job])).rows[0];
    assert.equal(stored.attempts,0);assert.equal(stored.provider_reference,null);assert.equal(stored.lease_until,null);
   }
  });
  await t.test('expiry or revocation after claim denies final authorization and cancels an unsent job',async()=>{
   for(const state of ['expired','revoked']){
    job=(await send()).job_id;const c=await claim();assert.equal(c.job_id,job);
    assert.equal((await worker(c,{invitation_phase:'authorize'})).authorized,true);
    if(state==='expired')await db.query("update core.invitations set expires_at=clock_timestamp()-interval '1 second' where id=$1",[c.invitation_id]);
    else await db.query("update core.invitations set state='revoked',version=version+1 where id=$1",[c.invitation_id]);
    assert.equal((await worker(c,{invitation_phase:'authorize'})).authorized,false);
    assert.equal((await worker(c,{invitation_phase:'finish',retryable:false})).state,'cancelled');
    assert.equal(await claim(),null);
    const stored=(await db.query('select attempts::int,provider_reference,lease_until from core.outbox_jobs where id=$1',[job])).rows[0];
    assert.equal(stored.attempts,1);assert.equal(stored.provider_reference,null);assert.equal(stored.lease_until,null);
   }
  });
  await t.test('late ambiguous retry cannot resend outside provider idempotency retention',async()=>{
   job=(await send()).job_id;const c=await claim();await worker(c,{invitation_phase:'finish',retryable:true});
   await db.query("update private.invitation_delivery_state set first_attempt_at=now()-interval '24 hours' where job_id=$1",[job]);await db.query('update core.outbox_jobs set next_attempt_at=now() where id=$1',[job]);assert.equal(await claim(),null);assert.equal((await status(job)).state,'failed');
   assert.equal((await db.query('select attempts::int from core.outbox_jobs where id=$1',[job])).rows[0].attempts,1);
  });
  await t.test('missing provider configuration fails only its job and does not block the next one',async()=>{
   job=(await send()).job_id;await db.query('update private.invitation_sender_config set resend_secret_id=$2 where org_id=$1',[org,id()]);
   assert.equal(await claim(),null);assert.equal((await status(job)).state,'failed');assert.equal((await status(job)).safe_error_code,'SERVICE_UNAVAILABLE');
   await db.query('update private.invitation_sender_config set resend_secret_id=$2 where org_id=$1',[org,secret]);job=(await send()).job_id;const c=await claim();assert.equal(c.job_id,job);await worker(c,{invitation_phase:'finish',retryable:false});
  });
  await t.test('inactive center closes both tracking access and delivery',async()=>{
   job=(await send()).job_id;await db.query("update core.centers set state='inactive' where id=$1",[center]);
   try{const denied=await call(owner,'job_status_get_v1',{org_id:org,job_id:job});assert.equal(denied.result.error.code,'NOT_FOUND');assert.equal(await claim(),null);assert.equal((await db.query('select state from core.outbox_jobs where id=$1',[job])).rows[0].state,'cancelled');}
   finally{await db.query("update core.centers set state='active' where id=$1",[center]);}
  });
  await t.test('sender role loss closes job access and prevents dispatch',async()=>{
   job=(await send()).job_id;const roles=(await db.query("update core.role_assignments set state='inactive' where org_id=$1 and person_id=$2 and scope_center_id=$3 and state='active' returning id",[org,person,center])).rows;
   assert(roles.length>0);
   await asOrganizationManager(db,org,person,async()=>{
    try{const denied=await call(owner,'job_status_get_v1',{org_id:org,job_id:job});assert.equal(denied.result.error.code,'NOT_FOUND');assert.equal(await claim(),null);assert.equal((await db.query('select state from core.outbox_jobs where id=$1',[job])).rows[0].state,'cancelled');}
    finally{await db.query("update core.role_assignments set state='active' where id=any($1::uuid[])",[roles.map(r=>r.id)]);}
   });
  });
  await t.test('provider acceptance remains recorded if invitation is revoked before completion',async()=>{
   job=(await send()).job_id;const c=await claim();assert.equal((await worker(c,{invitation_phase:'authorize'})).authorized,true);
   const invitation=(await db.query('select invitation_id from private.invitation_deliveries where job_id=$1',[job])).rows[0].invitation_id;
   await db.query("update core.invitations set state='revoked',version=version+1 where id=$1",[invitation]);
   const provider_reference=id();assert.equal((await worker(c,{invitation_phase:'finish',provider_reference})).state,'succeeded');assert.equal((await status(job)).state,'succeeded');
   assert.equal((await db.query('select state from core.invitations where id=$1',[invitation])).rows[0].state,'revoked');
   assert.equal((await worker(c,{invitation_phase:'finish',provider_reference})).state,'succeeded');
  });
  await t.test('email delivery evidence survives early webhook, duplicate and out-of-order events without another send',async()=>{
   job=(await send()).job_id;const c=await claim(),provider_reference=id(),stamp=new Date().toISOString();
   const ingest=async(kind,at=stamp,event_id='msg_'+id().replaceAll('-',''))=>{
    const r={event_id,provider_reference,kind,occurred_at:at,payload_hash:'a'.repeat(64)};emailEvents.push(event_id);
    assert.equal((await worker(r,{email_event:true})).accepted,true);return r;
   };
   const delivered=await ingest('delivered');assert.equal((await status(job)).email_delivery,null);
   const webhookKey=crypto.getRandomValues(new Uint8Array(32)),webhookId='msg_'+id().replaceAll('-',''),time=String(Math.floor(Date.now()/1000));emailEvents.push(webhookId);
   const raw=JSON.stringify({type:'email.delivered',created_at:stamp,data:{email_id:provider_reference}}),signature=createHmac('sha256',webhookKey).update(webhookId+'.'+time+'.'+raw).digest('base64');
   const signed=new Request(env.API_URL+'/functions/v1/backend-v1/email_provider_events',{method:'POST',headers:{'svix-id':webhookId,'svix-timestamp':time,'svix-signature':'v1,'+signature},body:raw});
   const acknowledged=await receiveEmailEvent(signed,n=>({FTK_RESEND_WEBHOOK_SECRET:'whsec_'+Buffer.from(webhookKey).toString('base64'),SUPABASE_URL:env.API_URL,SUPABASE_SERVICE_ROLE_KEY:env.SERVICE_ROLE_KEY})[n],(url,options)=>timedFetch('email.signed_event_rpc',url,options));assert.equal(acknowledged.status,200);

   assert.equal((await worker(delivered,{email_event:true})).accepted,true);
   assert.equal((await db.query('select count(*)::int n from private.email_provider_events where event_id=$1',[delivered.event_id])).rows[0].n,1);
   await assert.rejects(worker({...delivered,kind:'bounced'},{email_event:true}));
   await worker(c,{invitation_phase:'finish',provider_reference});
   assert.equal((await status(job)).email_delivery.state,'delivered');
   await ingest('accepted');await ingest('delayed');assert.equal((await status(job)).email_delivery.state,'delivered');
   await ingest('bounced',new Date(Date.now()-60000).toISOString());assert.equal((await status(job)).email_delivery.state,'bounced');
   await ingest('delivered');assert.equal((await status(job)).email_delivery.state,'bounced');
   await ingest('complained');const state=await status(job);assert.equal(state.state,'succeeded');assert.equal(state.email_delivery.state,'complained');
   assert.equal(await claim(),null);assert.equal((await db.query('select attempts::int n from core.outbox_jobs where id=$1',[job])).rows[0].n,1);
   const denied=await call(foreign,'job_status_get_v1',{org_id:org,job_id:job});assert.equal(denied.result.error.code,'NOT_FOUND');
   const privileges=(await db.query("select has_function_privilege('authenticated','private.email_event_ingest(jsonb)','execute') f,has_table_privilege('authenticated','private.email_provider_events','select') t")).rows[0];assert.equal(privileges.f,false);assert.equal(privileges.t,false);
   const direct=await timedFetch('email.denied_rpc',env.API_URL+'/rest/v1/rpc/outbox_deliver_v1',{method:'POST',headers:{authorization:'Bearer '+owner.jwt,apikey:env.ANON_KEY,'Content-Profile':'api_v1','content-type':'application/json'},body:JSON.stringify({p_request:delivered,p_actor_auth_id:null,p_session_id:null,p_ids:[],p_aux:{email_event:true}})});await direct.arrayBuffer();assert([401,403,404].includes(direct.status));
  });
  await t.test('delivery retains its declared F26 gate while original sender can still track the cancellation',async()=>{
   job=(await send()).job_id;const features=(await db.query('select features from core.saas_plan_versions where id=$1',[plan])).rows[0].features;
   await db.query("update core.saas_plan_versions set features=array_remove(features,'F26') where id=$1",[plan]);
   try{assert.equal(await claim(),null);assert.equal((await status(job)).state,'cancelled');assert.equal((await db.query('select attempts::int from core.outbox_jobs where id=$1',[job])).rows[0].attempts,0);}
   finally{await db.query('update core.saas_plan_versions set features=$2 where id=$1',[plan,features]);}
  });
  await t.test('reconfiguration closes an already enabled dispatch before Edge secret synchronization',async()=>{
   await db.query('begin');
   try{
    const source={org,origin:'https://invitation.ftksaas.invalid',from:'sender@ftksaas.invalid',providerKey:'re_synthetic_install',anonKey:'synthetic-anon',signingKey:'c'.repeat(64)};
    await db.query(configurationSql(source));await db.query('update private.invitation_dispatch_config set enabled=true where singleton');
    await db.query(configurationSql({...source,signingKey:'d'.repeat(64)}));
    assert.equal((await db.query('select enabled from private.invitation_dispatch_config where singleton')).rows[0].enabled,false);
   }finally{await db.query('rollback');}
  });
  await t.test('provider acceptance persists; invitation token uses native account verification on acceptance',async()=>{
   job=(await send()).job_id;const sent=[],now=Date.now(),at=String(Math.floor(now/1000)),request_id=id();
   const signing=workerSigning,signature=createHmac('sha256',signing).update(at+'.'+request_id).digest('hex');
   const fetcher=async(url,options)=>{
    if(url==='https://api.resend.com/emails'){sent.push(JSON.parse(options.body));return Response.json({id:id()});}
    return timedFetch('invitation.acceptance_rpc',url,options);
   };
   const request=new Request(env.API_URL+'/functions/v1/backend-v1/invitation_delivery_tick',{method:'POST',headers:{'x-ftk-worker-time':at,'x-ftk-worker-signature':signature},body:JSON.stringify({request_id})});
   const result=await invitationTick(request,n=>({SUPABASE_SERVICE_ROLE_KEY:env.SERVICE_ROLE_KEY,SUPABASE_URL:env.API_URL})[n],fetcher,now);assert.equal(result.status,200);assert.equal((await result.json()).accepted,true);
   assert.equal(sent.length,1);assert.deepEqual(sent[0].to,[member.email]);assert.equal((await status(job)).state,'succeeded');
   const link=sent[0].text.match(/https:\/\/invitation\.ftksaas\.invalid\/invite#[^\s]+/)[0],token=new URLSearchParams(new URL(link).hash.slice(1)).get('token');
   assert.equal((await db.query('select count(*)::int n from core.account_links where org_id=$1 and person_id=$2 and state=$3',[org,target,'active'])).rows[0].n,0);
   const denied=await call(foreign,'account_access_accept_v1',{token},id());assert.equal(denied.result.error.code,'INVITATION_UNAVAILABLE');
   await must(member,'account_access_accept_v1',{token},id());assert.equal((await db.query('select count(*)::int n from core.account_links where org_id=$1 and person_id=$2 and state=$3',[org,target,'active'])).rows[0].n,1);
   assert.equal((await status(job)).state,'succeeded');
  });
 }finally{
  await db.query('delete from private.email_provider_events where event_id=any($1::text[])',[emailEvents]);
  await db.query('delete from private.invitation_sender_config where org_id=$1',[org]);await db.query('delete from vault.secrets where id=$1',[secret]);
 }
});
