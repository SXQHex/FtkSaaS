import test from 'node:test';import assert from 'node:assert/strict';
import {fixturePlatform,must,authUser,asOrganizationManager} from './api-client.mjs';
import {connect} from '../scripts/db.mjs';import {auditFile,reportWorker} from './report-worker-fixture.mjs';
import {segmentFixture} from './crm-lifecycle-fixture.mjs';import {newUuidV7 as id} from '../scripts/uuid.mjs';

// XREQ-089 / WF16: manual run bound to a preview, versioned delete, weekly and segment_entry triggers,
// email action through the P14 transport and runtime-checked followup assignee.
const helpers=f=>{
 const {db,api,managed,configScope,nativeWorker}=f;
 const read=async automation=>(await managed('automation_save_v1',{scope:configScope,automation_id:automation})).items[0];
 const body=async automation=>{const row=await read(automation);return {scope:configScope,automation_id:automation,expected_version:row.versions[0].version,definition:row.current.values.definition};};
 const preview=(automation,center=f.center)=>managed('automation_save_v1',{scope:configScope,automation_id:automation,discovery:'run_preview',execution_center_id:center});
 const jobsFor=async automation=>(await db.query('select job_id,event_key,run_id from private.p05_jobs where automation_id=$1 order by job_id',[automation])).rows;
 let worker;
 const selected=async automation=>{worker??=await nativeWorker();const found=[];for(const job of await worker.claim()){const row=(await db.query('select automation_id from private.p05_jobs where job_id=$1',[job.request.job_id])).rows[0];if(row.automation_id===automation)found.push(job);else assert.equal((await worker.invoke(job)).ok,true);}return found;};
 const invoke=job=>worker.invoke(job);
 const save=definition=>api('automation_save_v1',{scope:configScope,definition}).then(x=>x.primary_id);
 return {read,body,preview,jobsFor,selected,invoke,save};
};

test('XREQ-089 manual run preview, followup assignee and versioned delete keep history',async t=>{
 const f=await segmentFixture(t),{db,org,center,api,denied,managed,configScope,segment,target,excluded,ownerPerson,person}=f;
 const {read,body,preview,jobsFor,selected,invoke,save}=helpers(f);
 const outsider=await person('Synthetic assignee without CRM authority');
 const definition={name:'Weekly assigned followup',trigger:{kind:'weekly'},segment_id:segment,action:{kind:'create_followup',channel:'in_app',template_key:'synthetic.weekly',assigned_to:ownerPerson},execution_center_ids:[center],enabled:false};
 await denied('automation_save_v1',{scope:configScope,definition:{...definition,action:{...definition.action,assigned_to:outsider}}},'FORBIDDEN');
 const automation=await save(definition);
 assert.equal((await selected(automation)).length,0,'disabled automation is never scheduled');
 const shown=await preview(automation),summary=shown.automation_run_preview;
 assert.equal(summary.automation_id,automation);assert.equal(summary.action_kind,'create_followup');assert.equal(summary.action_channel,'in_app');
 assert.equal(summary.target_count,1);assert.equal(summary.eligible_count,1);assert.equal(summary.skipped_count,0);assert.equal(summary.blocked_reason,null);assert.match(summary.preview_fingerprint,/^[a-f0-9]{64}$/);
 assert.deepEqual(shown.items.map(x=>x.automation_run_target.person_id),[target]);assert(!shown.items.some(x=>x.automation_run_target.person_id===excluded));
 assert.equal(shown.items[0].automation_run_target.outcome,'eligible');assert.equal(shown.items[0].automation_run_target.skip_reason,null);
 const current=await body(automation);
 await denied('automation_save_v1',{...current,run_now:{execution_center_id:center,preview_fingerprint:'0'.repeat(64)}},'PREVIEW_STALE');
 await denied('automation_save_v1',{...current,expected_version:current.expected_version+1,run_now:{execution_center_id:center,preview_fingerprint:summary.preview_fingerprint}},'VERSION_CONFLICT');
 await denied('automation_save_v1',{...current,definition:{...current.definition,name:'Changed while running'},run_now:{execution_center_id:center,preview_fingerprint:summary.preview_fingerprint}},'VALIDATION_FAILED');
 const runKey=id(),run={...current,run_now:{execution_center_id:center,preview_fingerprint:summary.preview_fingerprint}};
 const started=await api('automation_save_v1',run,runKey);assert.equal(started.primary_id,automation);assert.equal((await api('automation_save_v1',run,runKey)).replayed,true);
 const created=await jobsFor(automation);assert.equal(created.length,1);assert(created[0].run_id);assert.match(created[0].event_key,/:manual:/);
 assert.equal((await read(automation)).current.values.definition.enabled,false,'manual run does not enable the automation');
 const jobs=await selected(automation);assert.equal(jobs.length,1);const result=await invoke(jobs[0]);assert.equal(result.ok,true);assert.deepEqual(await invoke(jobs[0]),result);
 const job=(await read(automation)).current.values.recent_jobs.find(j=>j.id===created[0].job_id);
 assert.equal(job.state,'succeeded');assert.equal(job.initiator_kind,'manual');assert.equal(job.run_id,created[0].run_id);assert.equal(job.initiator_person_id,ownerPerson);assert(job.created_at);assert.equal(job.email_job,null);assert.equal(job.result_reference.type,'crm_activities');
 const summaryRun=(await read(automation)).current.values.recent_runs[0];
 assert.equal(summaryRun.run_id,created[0].run_id);assert.equal(summaryRun.initiator_kind,"manual");assert.equal(summaryRun.initiator_person_id,ownerPerson);assert.equal(summaryRun.state,"succeeded");assert.equal(summaryRun.job_count,1);assert.equal(summaryRun.succeeded_count,1);assert.equal(summaryRun.email_accepted_count,0);
 const activity=job.result_reference.id;
 // XREQ-104: the run is one row of the center audit, in its order, filters, count and file.
 await db.query("update core.saas_plan_versions set features=(select array_agg(distinct x) from unnest(features||array['F33']) x) where id=$1",[f.plan]);
 const audit=async(extra={},user=f.owner)=>{const page=await must(user,'audit_list_v1',{org_id:org,center_id:center,...extra,page:{limit:200}});assert.equal(page.total_count,page.items.length);return page.items;};
 const all=await audit(),runRow=all.find(x=>x.id===created[0].run_id);assert(runRow);
 assert.deepEqual([runRow.action,runRow.module,runRow.result,runRow.subject,runRow.subject_title,runRow.automation_run.run_id],['automation_run_v1','M17','recorded',{type:'automations',id:automation},'Weekly assigned followup',runRow.id]);
 assert.deepEqual([runRow.tracking_items,runRow.automation_run.state,runRow.automation_run.job_count,runRow.automation_run.succeeded_count],[[{kind:'automation_run',id:runRow.id}],'succeeded',1,1]);
 assert.deepEqual(all.map(x=>Date.parse(x.created_at)),all.map(x=>Date.parse(x.created_at)).sort((x,y)=>x-y));assert.equal(all.filter(x=>x.action==='automation_run_v1').length,1);
 for(const extra of [{module:'M17'},{query:'automation_run',module:'M17'},{query:'çalışma',query_actions:['automation_run_v1']},{interval:{starts_at:runRow.created_at,ends_at:new Date(Date.parse(runRow.created_at)+1).toISOString()},module:'M17'}])assert.deepEqual((await audit(extra)).map(x=>x.id),[runRow.id],JSON.stringify(extra));
 for(const extra of [{module:'M04'},{outcome:'failed'},{interval:{starts_at:'2020-01-01T00:00:00Z',ends_at:'2020-01-02T00:00:00Z'}}])assert(!(await audit(extra)).some(x=>x.id===runRow.id));
 const followed=await must(f.owner,'tracking_directory_get_v1',{org_id:org,center_id:center,kind:'tracked',page:{}});assert.deepEqual(followed.items.map(x=>[x.kind,x.id]),[['automation_run',runRow.id]]);
 const file=await auditFile(await reportWorker(t,await connect(),org),f.owner,org,center,{module:'M17'});assert.equal(file.row_count,1);assert(file.lines[1].startsWith(`"${runRow.id}"`)&&file.lines[1].includes('"Otomasyon","Otomasyon çalıştırma"'),file.lines[1]);
 assert.equal((await db.query('select assigned_person_id from private.automation_followup_assignments where activity_id=$1',[activity])).rows[0].assigned_person_id,ownerPerson);
 const followups=await managed('crm_activity_save_v1',{directory:'followups',state:'pending'});const row=followups.items.find(x=>x.crm_discovery.activity_id===activity);
 assert(row);assert.equal(row.crm_discovery.assigned_to,ownerPerson);assert.equal(row.crm_discovery.person_id,target);
 const jobsPage=await managed('automation_save_v1',{scope:configScope,automation_id:automation,discovery:'jobs',state:'all'});assert.equal(jobsPage.automation_queue_summary.retry_available,0);
 // The seven-day per-person rule also covers manual runs.
 const again=(await preview(automation)).automation_run_preview;
 assert.equal(again.eligible_count,0);assert.equal(again.skipped_count,1);assert.equal(again.blocked_reason,'no_eligible_targets');assert.equal(again.preview_fingerprint,null);
 assert.equal((await preview(automation)).items[0].automation_run_target.skip_reason,'recent_run');
 // Versioned delete keeps job history and receipts, cancels nothing finished and hides the automation.
 const latest=await body(automation);
 await denied('automation_save_v1',{...latest,expected_version:latest.expected_version+1,delete:true},'VERSION_CONFLICT');
 const deleteKey=id();await api('automation_save_v1',{...latest,delete:true},deleteKey);assert.equal((await api('automation_save_v1',{...latest,delete:true},deleteKey)).replayed,true);
 const listed=await managed('automation_save_v1',{scope:configScope});assert(!listed.items.some(x=>x.current.values.definition&&x.id===automation));
 assert.equal((await managed('automation_save_v1',{scope:configScope,automation_id:automation})).items.length,0);
 assert.equal((await jobsFor(automation)).length,1);assert.equal((await db.query("select state from core.outbox_jobs where id=$1",[created[0].job_id])).rows[0].state,'succeeded');
 const history=await managed('automation_save_v1',{scope:configScope,discovery:'jobs',state:'all'});const kept=history.items.find(x=>x.automation_job.id===created[0].job_id);
 assert(kept);assert.equal(kept.automation_job.automation_name,definition.name);assert.equal(kept.automation_job.run_id,created[0].run_id);
 await denied('management_state_get_v1',{operation:'automation_save_v1',selector:{operation:'automation_save_v1',key:{scope:configScope,automation_id:automation,discovery:'run_preview',execution_center_id:center}},page:{}},'NOT_FOUND');
 assert.equal((await db.query('select count(*)::int n from private.p05_automation_activities where automation_id=$1',[automation])).rows[0].n,1);
 await denied('automation_save_v1',{...latest,expected_version:latest.expected_version+1,definition:{...latest.definition,name:'After delete'}},'NOT_FOUND');
 await denied('automation_save_v1',{...latest,expected_version:latest.expected_version+1,delete:true},'NOT_FOUND');
 assert.equal((await db.query('select count(*)::int n from core.automations where org_id=$1 and id=$2',[org,automation])).rows[0].n,1);
});

test('XREQ-089 delete cancels queued work and pending manual jobs never run after delete',async t=>{
 const f=await segmentFixture(t),{db,center,api,denied,configScope,segment}=f;
 const {body,preview,jobsFor,selected,save}=helpers(f);
 const automation=await save({name:'Queued then deleted',trigger:{kind:'weekly'},segment_id:segment,action:{kind:'send_reminder',channel:'in_app',template_key:'synthetic.weekly',title:'Synthetic weekly reminder'},execution_center_ids:[center],enabled:false});
 const current=await body(automation),fingerprint=(await preview(automation)).automation_run_preview.preview_fingerprint;
 await api('automation_save_v1',{...current,run_now:{execution_center_id:center,preview_fingerprint:fingerprint}});
 const [queued]=await jobsFor(automation);assert.equal((await db.query('select state from core.outbox_jobs where id=$1',[queued.job_id])).rows[0].state,'pending');
 await api('automation_save_v1',{...(await body(automation)),delete:true});
 const cancelled=(await db.query('select j.state,c.safe_error_code from core.outbox_jobs j join private.p05_jobs c on c.job_id=j.id where j.id=$1',[queued.job_id])).rows[0];assert.equal(cancelled.state,'cancelled');assert.equal(cancelled.safe_error_code,'AUTOMATION_DELETED');
 assert.equal((await selected(automation)).length,0);
 await denied('automation_save_v1',{...current,expected_version:current.expected_version+2,retry_job:{id:queued.job_id,version:1}},'NOT_FOUND');
});

test('XREQ-089 scheduled weekly cooldown and segment_entry baseline then entry',async t=>{
 const f=await segmentFixture(t),{db,center,api,segment,target,person}=f;
 const {selected,invoke,save,read}=helpers(f);
 const weekly=await save({name:'Weekly reminder',trigger:{kind:'weekly'},segment_id:segment,action:{kind:'send_reminder',channel:'in_app',template_key:'synthetic.weekly',title:'Synthetic weekly'},execution_center_ids:[center],enabled:true});
 const first=await selected(weekly);assert.equal(first.length,1);assert.equal((await invoke(first[0])).ok,true);
 assert.equal((await db.query('select count(*)::int n from core.automation_runs where automation_id=$1 and person_id=$2',[weekly,target])).rows[0].n,1);
 assert.equal((await selected(weekly)).length,0,'weekly runs at most once per person in seven days');
 const job=(await read(weekly)).current.values.recent_jobs[0];assert.equal(job.initiator_kind,'automation');assert(job.run_id);assert.equal(job.initiator_person_id,null);
 const scheduled=(await read(weekly)).current.values.recent_runs;assert.equal(scheduled.length,1);assert.equal(scheduled[0].run_id,job.run_id);assert.equal(scheduled[0].initiator_kind,'automation');assert.equal(scheduled[0].state,'succeeded');
 const entry=await save({name:'Segment entry followup',trigger:{kind:'segment_entry'},segment_id:segment,action:{kind:'create_followup',channel:'in_app',template_key:'synthetic.entry'},execution_center_ids:[center],enabled:true});
 assert.equal((await selected(entry)).length,0,'existing members only form the baseline');
 assert.equal((await db.query('select count(*)::int n from private.automation_segment_members where automation_id=$1 and person_id=$2',[entry,target])).rows[0].n,1);
 const newcomer=await person('Synthetic segment newcomer');await api('lead_save_v1',{person_id:newcomer,source:'phone',interest:'eligible'});await api('student_activate_v1',{person_id:newcomer});
 const entered=await selected(entry);assert.equal(entered.length,1);
 assert.match((await db.query('select event_key from private.p05_jobs where job_id=$1',[entered[0].request.job_id])).rows[0].event_key,/segment_entry/);
 assert.equal((await invoke(entered[0])).ok,true);assert.equal((await selected(entry)).length,0,'one entry produces one job');
});

test('XREQ-089 email action uses the automation template catalog and the P14 reminder transport',async t=>{
 const f=await segmentFixture(t),{db,org,center,api,denied,managed,configScope,segment,person}=f;
 const {body,preview,jobsFor,selected,invoke,save,read}=helpers(f);const {platform}=await fixturePlatform();
 const code='automation.qa'+id().replaceAll('-','').slice(-12),templates=()=>managed('automation_save_v1',{scope:configScope,discovery:'templates'});
 const emailPreview=automation=>managed('automation_save_v1',{scope:configScope,automation_id:automation,discovery:'run_preview',execution_center_id:center,include_email_effect:true});
 const definition={name:'Email reminder',trigger:{kind:'weekly'},segment_id:segment,action:{kind:'send_reminder',channel:'email',template_key:code},execution_center_ids:[center],enabled:false};
 await denied('automation_save_v1',{scope:configScope,definition},'NOT_FOUND');
 for(const language of ['tr','en'])await must(platform,'content_catalog_save_v1',{scope_key:'platform',code,channel:'email',language,version:1,source_version:'1',action:'publish',content:{title:'Synthetic automation mail',text:'Synthetic {{app_url}}'}},id());
 const catalog=(await templates()).automation_templates;assert(catalog.some(x=>x.template_key===code&&x.scope==='platform'&&x.version===1));
 assert(catalog.every(x=>/^automation\./.test(x.template_key)));
 await denied('automation_save_v1',{scope:configScope,definition:{...definition,enabled:true}},'POLICY_NOT_CONFIGURED');
 const automation=await save(definition);
 const closed=(await preview(automation)).automation_run_preview;assert.equal(closed.blocked_reason,'email_channel_unavailable');assert.equal(closed.preview_fingerprint,null);
 const secret=(await db.query("select vault.create_secret('synthetic-xreq089-provider-key') id")).rows[0].id;
 await db.query('insert into private.invitation_sender_config(org_id,enabled,transactional_enabled,from_email,app_origin,resend_secret_id) values($1,true,true,$2,$3,$4)',[org,'sender@ftksaas.invalid','https://xreq089.ftksaas.invalid',secret]);
 // A segment member with a verified sign-in is the only possible email recipient.
 const member=await person('Synthetic email member'),memberUser=await authUser('xreq089-member'),account=await must(memberUser,'account_get_v1');
 await api('lead_save_v1',{person_id:member,source:'phone',interest:'eligible'});await api('student_activate_v1',{person_id:member});
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($4,$1,$2,$3,'active',now())",[org,account.id,member,id()]);
 const optedOut=await emailPreview(automation);const ownerTarget=optedOut.items.find(x=>x.automation_run_target.person_id===member);
 assert.equal(ownerTarget.automation_run_target.skip_reason,'email_not_allowed');assert.equal(optedOut.automation_run_preview.blocked_reason,'no_eligible_targets');
 assert.deepEqual(ownerTarget.automation_run_target.email_effect,{permission:'disabled',quiet_until:null,timezone:null});
 const unverified=optedOut.items.find(x=>x.automation_run_target.person_id===f.target);
 assert.deepEqual(unverified.automation_run_target.email_effect,{permission:'unavailable',quiet_until:null,timezone:null});
 const reminderPreference=(await must(memberUser,'notifications_list_v1',{org_id:org,page:{limit:1,sort:'created_at_asc'},unread_only:false})).reminder_email_preference;
 await must(memberUser,'notification_preferences_set_v1',{org_id:org,channel:'email',purpose:'reminder',enabled:true,expected_version:reminderPreference.version},id());
 // Recipient quiet hours defer the email job; it stays out of the shared email queue during this test.
 const userSettings=await must(memberUser,'settings_get_v1',{scope:'user'});
 await must(memberUser,'settings_update_v1',{scope:'user',expected_version:userSettings.version,patch:{timezone_name:'UTC',quiet_hours_enabled:true,quiet_hours_start:new Date(Date.now()-120000).toISOString().slice(11,16),quiet_hours_end:new Date(Date.now()+1800000).toISOString().slice(11,16),quiet_hours_weekdays:[1,2,3,4,5,6,7]}},id());
 const ready=(await preview(automation)).automation_run_preview;assert.equal(ready.eligible_count,1);assert.equal(ready.blocked_reason,null);
 const segmentPreview=await managed('segment_save_v1',{scope:configScope,discovery:'preview',execution_center_id:center,definition:f.definition,include_email_effect:true});
 const impact=segmentPreview.items.find(x=>x.segment_match.person_id===member).segment_match.email_effect;
 assert.deepEqual(Object.keys(impact).sort(),['permission','quiet_until','timezone']);
 assert.equal(impact.permission,'allowed');assert.equal(impact.timezone,'UTC');assert(Date.parse(impact.quiet_until)>Date.now());
 assert.deepEqual((await emailPreview(automation)).items.find(x=>x.automation_run_target.person_id===member).automation_run_target.email_effect,impact);
 await api('automation_save_v1',{...(await body(automation)),run_now:{execution_center_id:center,preview_fingerprint:ready.preview_fingerprint}});
 const [queued]=await jobsFor(automation),[job]=await selected(automation);assert.equal(job.request.job_id,queued.job_id);assert.equal((await invoke(job)).ok,true);
 const mail=(await db.query("select id,kind,payload from core.notifications where org_id=$1 and recipient_person_id=$2 and kind='automation_email'",[org,member])).rows;
 assert.equal(mail.length,1);assert.equal(mail[0].payload.template_key,code);assert.equal(mail[0].payload.automation_id,automation);
 // Take the job out of the shared email queue at once: this suite never calls the global email claim.
 const emailJob=(await db.query("update core.outbox_jobs j set state='cancelled',version=j.version+1 from private.transactional_email_jobs t where t.job_id=j.id and j.id=$1 and j.state='pending' returning t.purpose",[mail[0].id])).rows[0];
 assert.equal(emailJob.purpose,'reminder');
 const notBefore=(await db.query('select private.reminder_email_not_before(n) at from core.notifications n where n.id=$1',[mail[0].id])).rows[0].at;assert(notBefore>new Date(),'recipient quiet hours defer automation email');
 assert.equal(Date.parse(impact.quiet_until),+notBefore);
 const view=(await read(automation)).current.values.recent_jobs.find(j=>j.id===queued.job_id);assert.equal(view.state,'succeeded');assert(view.email_job);
});

test('XREQ-089 one run retry atomically requeues the exact approved failed set',async t=>{
 const f=await segmentFixture(t),{db,center,api,denied,managed,configScope,segment,target,person}=f;
 const {body,preview,selected,invoke,save}=helpers(f);
 const addMember=async name=>{
  const member=await person(name);
  await api('lead_save_v1',{person_id:member,source:'phone',interest:'eligible'});
  await api('student_activate_v1',{person_id:member});
  return member;
 };
 const [first,second,ineligible]=[
  await addMember('First retry candidate'),await addMember('Second retry candidate'),await addMember('No longer eligible')
 ];
 const definition={name:'Retry one run',trigger:{kind:'weekly'},segment_id:segment,
  action:{kind:'create_followup',channel:'in_app',template_key:'synthetic.retry'},execution_center_ids:[center],enabled:false};
 const start=async automation=>{
  const p=(await preview(automation)).automation_run_preview;
  await api('automation_save_v1',{...(await body(automation)),run_now:{execution_center_id:center,preview_fingerprint:p.preview_fingerprint}});
  return (await db.query("select run_id from private.p05_jobs where automation_id=$1 limit 1",[automation])).rows[0].run_id;
 };
 const automation=await save(definition),runId=await start(automation);
 const {rows:[success]}=await db.query('select job_id from private.p05_jobs where run_id=$1 and person_id=$2',[runId,target]);
 const claimed=(await selected(automation)).find(job=>job.request.job_id===success.job_id);
 assert(claimed);assert.equal((await invoke(claimed)).ok,true);
 const other=await save({...definition,name:'Other run'});
 const otherRun=await start(other);
 await db.query("update core.outbox_jobs j set state='failed',attempts=3,lease_until=null,version=version+1 from private.p05_jobs c where c.job_id=j.id and (c.run_id=$1 and c.person_id<>$3 or c.run_id=$2 and c.person_id=$3)",[runId,otherRun,target]);
 await db.query("update core.center_relationships set state='inactive' where center_id=$1 and person_id=$2 and kind='student'",[center,ineligible]);
 const jobsKey={scope:configScope,discovery:'jobs',run_id:runId,include_retry_fingerprint:true};
 const page=await api('management_state_get_v1',{operation:'automation_save_v1',selector:{operation:'automation_save_v1',key:jobsKey},page:{limit:1}});
 const old=page.automation_queue_summary;
 assert.equal(page.items.length,1);assert.equal(old.retry_available,2);assert.match(old.retry_fingerprint,/^[a-f0-9]{64}$/);
 const existing=await body(automation);
 const cmd=fingerprint=>({...existing,retry_run:{run_id:runId,preview_fingerprint:fingerprint}});
 await denied('automation_save_v1',{...cmd(old.retry_fingerprint),retry_run:{run_id:otherRun,preview_fingerprint:old.retry_fingerprint}},'NOT_FOUND');
 await db.query('update core.outbox_jobs j set version=version+1 from private.p05_jobs c where c.job_id=j.id and c.run_id=$1 and c.person_id=$2',[runId,first]);
 await denied('automation_save_v1',cmd(old.retry_fingerprint),'PREVIEW_STALE');
 const before=(await managed('automation_save_v1',jobsKey)).automation_queue_summary;
 assert.equal(before.retry_available,2);assert.notEqual(before.retry_fingerprint,old.retry_fingerprint);

 const operationKey=id(),request=cmd(before.retry_fingerprint);
 await api('automation_save_v1',request,operationKey);
 assert.equal((await api('automation_save_v1',request,operationKey)).replayed,true);
 await denied('automation_save_v1',request,'PREVIEW_STALE');
 const current=(await managed('automation_save_v1',jobsKey));
 const byPerson=new Map(current.items.map(({automation_job:j})=>[j.person_id,j]));
 assert.equal(current.automation_queue_summary.retry_fingerprint,null);
 for(const member of [first,second]){
  assert.equal(byPerson.get(member).state,'pending');assert.equal(byPerson.get(member).attempts,0);
 }
 assert.equal(byPerson.get(target).state,'succeeded');
 assert.equal(byPerson.get(ineligible).state,'failed');
 assert.equal((await managed('automation_save_v1',{...jobsKey,run_id:otherRun})).automation_queue_summary.failed,1);
});

test('XREQ-089 scheduled run reports partial when one person fails',async t=>{
 let cleanup;t.after(async()=>{if(cleanup)await cleanup();});
 const f=await segmentFixture(t),{db,org,center,api,segment,target,person}=f;
 const {selected,invoke,save,read}=helpers(f);
 const failing=await person('Synthetic failing member');await api('lead_save_v1',{person_id:failing,source:'phone',interest:'eligible'});await api('student_activate_v1',{person_id:failing});
 const name='xreq089_fail_'+id().replaceAll('-','');
 await db.query(`create function private.${name}() returns trigger language plpgsql set search_path='' as $$begin if new.person_id='${failing}'::uuid then raise exception using errcode='23514',message='synthetic failure';end if;return new;end$$`);
 await db.query(`create trigger ${name} before insert on core.crm_activities for each row execute function private.${name}()`);
 cleanup=async()=>{await db.query(`drop trigger if exists ${name} on core.crm_activities`);await db.query(`drop function if exists private.${name}()`);};
 const automation=await save({name:'Weekly partial',trigger:{kind:'weekly'},segment_id:segment,action:{kind:'create_followup',channel:'in_app',template_key:'synthetic.partial'},execution_center_ids:[center],enabled:true});
 let jobs=await selected(automation);assert.equal(jobs.length,2);
 const runIds=new Set((await db.query('select run_id from private.p05_jobs where automation_id=$1',[automation])).rows.map(x=>x.run_id));assert.equal(runIds.size,1,'one scheduled pass is one run');
 for(const job of jobs)await invoke(job);
 let run=(await read(automation)).current.values.recent_runs[0];assert.equal(run.state,'in_progress');assert.equal(run.job_count,2);assert.equal(run.succeeded_count,1);assert.equal(run.in_progress_count,1);
 for(let attempt=2;attempt<=3;attempt++){
  await db.query("update core.outbox_jobs j set next_attempt_at=now() from private.p05_jobs c where c.job_id=j.id and c.automation_id=$1 and j.state='retry_wait'",[automation]);
  jobs=await selected(automation);assert.equal(jobs.length,1);assert.equal((await invoke(jobs[0])).ok,false);
 }
 run=(await read(automation)).current.values.recent_runs[0];
 assert.equal(run.state,'partial');assert.equal(run.initiator_kind,'automation');assert.equal(run.initiator_person_id,null);
 assert.equal(run.succeeded_count,1);assert.equal(run.failed_count,1);assert.equal(run.in_progress_count,0);assert.equal(run.retry_available_count,1);
 // The run says what it did and why a person was not reached, also after its definition changes.
 assert.equal(run.action_kind,'create_followup');assert.deepEqual(run.failure_reasons,[{code:'INTEGRITY_VIOLATION',count:1}]);
 await db.query('update core.automations set version=version+1 where id=$1',[automation]);
 assert.equal((await db.query("select private.automation_run_view(r)->>'action_kind' v from private.automation_job_runs r where r.automation_id=$1",[automation])).rows[0].v,'create_followup');
 assert.equal((await db.query('select count(*)::int n from core.automation_runs where automation_id=$1 and person_id=$2',[automation,target])).rows[0].n,1);
});

test('XREQ-089 scope-wide run discovery lists runs with initiator name and reads job rows by run',async t=>{
 const f=await segmentFixture(t),{db,org,center,api,denied,managed,configScope,segment,ownerPerson,target}=f;
 const {body,preview,jobsFor,selected,invoke,save}=helpers(f);
 const definition=name=>({name,trigger:{kind:'weekly'},segment_id:segment,action:{kind:'create_followup',channel:'in_app',template_key:'synthetic.runs'},execution_center_ids:[center],enabled:false});
 const runNow=async automation=>{const fingerprint=(await preview(automation)).automation_run_preview.preview_fingerprint;await api('automation_save_v1',{...(await body(automation)),run_now:{execution_center_id:center,preview_fingerprint:fingerprint}});return (await jobsFor(automation))[0];};
 const first=await save(definition('First run source')),second=await save(definition('Second run source'));
 const firstJob=await runNow(first);const [job]=await selected(first);assert.equal((await invoke(job)).ok,true);
 const secondJob=await runNow(second);
 const owner=(await db.query('select display_name from core.people where org_id=$1 and id=$2',[org,ownerPerson])).rows[0].display_name;
 const runs=(k={},page={})=>api('management_state_get_v1',{operation:'automation_save_v1',selector:{operation:'automation_save_v1',key:{scope:configScope,discovery:'runs',...k}},page});
 const all=await runs();
 assert.deepEqual(all.items.map(x=>x.entity),[{type:'automation_runs',id:secondJob.run_id},{type:'automation_runs',id:firstJob.run_id}],'newest run first by default');
 const [pending,done]=all.items.map(x=>x.automation_run);
 assert.equal(all.items[0].state,'in_progress');assert.equal(pending.state,'in_progress');assert.equal(pending.in_progress_count,1);
 assert.equal(pending.automation_id,second);assert.equal(pending.automation_name,'Second run source');
 assert.equal(done.automation_id,first);assert.equal(done.automation_name,'First run source');assert.equal(done.state,'succeeded');
 for(const run of [pending,done]){assert.equal(run.initiator_kind,'manual');assert.equal(run.initiator_person_id,ownerPerson);assert.equal(run.initiator_display_name,owner);assert.equal(run.target_count,1);assert.equal(run.job_count,1);assert.equal(run.center_id,center);}
 assert.deepEqual((await runs({state:'succeeded'})).items.map(x=>x.entity.id),[firstJob.run_id]);
 assert.deepEqual((await runs({automation_id:second})).items.map(x=>x.entity.id),[secondJob.run_id]);
 assert.deepEqual((await runs({interval:{starts_at:new Date(Date.now()+60000).toISOString(),ends_at:new Date(Date.now()+120000).toISOString()}})).items,[]);
 const page1=await runs({},{limit:1});assert.equal(page1.items.length,1);assert(page1.next_cursor);
 const page2=await runs({},{limit:1,cursor:page1.next_cursor});assert.deepEqual(page2.items.map(x=>x.entity.id),[firstJob.run_id]);assert.equal(page2.next_cursor,null);
 // The detail's recent_runs uses the same summary.
 assert.deepEqual((await managed('automation_save_v1',{scope:configScope,automation_id:first})).items[0].current.values.recent_runs[0],done);
 // Job rows of one run, with the queue summary scoped to that run.
 const rows=await managed('automation_save_v1',{scope:configScope,discovery:'jobs',state:'all',run_id:firstJob.run_id});
 assert.deepEqual(rows.items.map(x=>x.automation_job.id),[firstJob.job_id]);assert.equal(rows.items[0].automation_job.person_id,target);
 assert.equal(rows.automation_queue_summary.total,1);assert.equal(rows.automation_queue_summary.succeeded,1);
 const jobsKey=k=>({operation:'automation_save_v1',selector:{operation:'automation_save_v1',key:{scope:configScope,discovery:'jobs',...k}},page:{}});
 await denied('management_state_get_v1',jobsKey({run_id:id()}),'NOT_FOUND');
 await denied('management_state_get_v1',jobsKey({automation_id:second,run_id:firstJob.run_id}),'NOT_FOUND');
 // Runs follow the live center manager role of the reader.
 await db.query("update core.role_assignments set state='inactive' where org_id=$1 and role='center_manager' and scope_center_id=$2",[org,center]);
 await asOrganizationManager(db,org,(await db.query('select owner_person_id from core.organizations where id=$1',[org])).rows[0].owner_person_id,()=>
  denied('management_state_get_v1',{operation:'automation_save_v1',selector:{operation:'automation_save_v1',key:{scope:configScope,discovery:'runs'}},page:{}},'FORBIDDEN'));
});
