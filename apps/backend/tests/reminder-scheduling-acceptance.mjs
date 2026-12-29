import {readFileSync} from 'node:fs';
import test from 'node:test';import assert from 'node:assert/strict';
import {connect} from '../scripts/db.mjs';
import {lifecycleFixture} from './crm-lifecycle-fixture.mjs';import {must,call} from './api-client.mjs';import {newUuidV7 as id} from '../scripts/uuid.mjs';

test('P15 native reminder clock covers start-day overnight windows, boundaries and DST',async t=>{
 const db=await connect();t.after(()=>db.end());
 const quiet=async(settings,at)=>(await db.query('select private.reminder_quiet_until($1,$2) result',[settings,at])).rows[0].result;
 const settings={quiet_hours_enabled:true,quiet_hours_weekdays:[1],quiet_hours_start:'22:00',quiet_hours_end:'08:00',timezone_name:'Europe/Istanbul'};
 for(const [at,expected] of [['2026-11-02T20:00:00Z','2026-11-03T05:00:00Z'],['2026-11-03T03:00:00Z','2026-11-03T05:00:00Z'],['2026-11-03T05:00:00Z','2026-11-03T05:00:00Z'],['2026-11-03T20:00:00Z','2026-11-03T20:00:00Z']])assert.equal(+await quiet(settings,at),Date.parse(expected));
 assert.equal(+await quiet({...settings,quiet_hours_enabled:false},'2026-11-02T20:00:00Z'),Date.parse('2026-11-02T20:00:00Z'));
 for(const [end,at,expected] of [['03:30','2026-03-08T06:30:00Z','2026-03-08T07:30:00Z'],['02:30','2026-03-08T07:00:00Z','2026-03-08T07:30:00Z'],['01:30','2026-11-01T05:00:00Z','2026-11-01T06:30:00Z'],['01:30','2026-11-01T05:45:00Z','2026-11-01T06:30:00Z'],['01:30','2026-11-01T06:30:00Z','2026-11-01T06:30:00Z']])assert.equal(+await quiet({...settings,timezone_name:'America/New_York',quiet_hours_weekdays:[6],quiet_hours_end:end},at),Date.parse(expected));
 assert.equal(await quiet({...settings,timezone_name:null},'2026-11-02T20:00:00Z'),null);
});

test('P15 native settings inheritance, scheduler freshness and independent reminder email opt-in',async t=>{
 const {db,org,center,owner,ownerPerson,plan,api,nativeWorker}=await lifecycleFixture(t);
 const read=scope=>must(owner,'settings_get_v1',scope);
 const write=async(scope,patch)=>{const current=await read(scope);return must(owner,'settings_update_v1',{...scope,expected_version:current.version,patch},id());};
 const orgScope={scope:'organization',org_id:org},centerScope={scope:'center',org_id:org,center_id:center},userScope={scope:'user'};
 await t.test('Pro inherits org; Business center override needs explicit permission; selected reset is inherited and parent-version bound',async()=>{
  await write(orgScope,{lesson_reminder_hours:3,package_reminder_days:14,payment_reminder_days:7});assert.equal((await read(centerScope)).values.lesson_reminder_hours,3);
  let catalog=await must(owner,'settings_catalog_get_v1',centerScope);assert.equal(catalog.fields.find(f=>f.key==='lesson_reminder_hours').writable,false);
  let denied=await call(owner,'settings_update_v1',{...centerScope,expected_version:(await read(centerScope)).version,patch:{lesson_reminder_hours:1}},id());assert.equal(denied.result.error.code,'FORBIDDEN');
  await db.query("update core.saas_plan_versions set name='business' where id=$1",[plan]);await write(orgScope,{reminder_center_overrides_enabled:true,lesson_reminders_enabled:false});await write(centerScope,{lesson_reminder_hours:1,lesson_reminders_enabled:true});assert.equal((await read(centerScope)).values.lesson_reminder_hours,1);
  let preview=await must(owner,'settings_reset_preview_v1',{...centerScope,fields:['lesson_reminders_enabled']});assert.equal(preview.after.lesson_reminders_enabled,false);
  await write(orgScope,{lesson_reminder_hours:24});denied=await call(owner,'settings_reset_apply_v1',{...centerScope,expected_version:(await read(centerScope)).version,preview:{id:preview.id,token:preview.token}},id());assert.equal(denied.result.error.code,'PREVIEW_STALE');
  preview=await must(owner,'settings_reset_preview_v1',{...centerScope,fields:['lesson_reminders_enabled','lesson_reminder_hours']});await must(owner,'settings_reset_apply_v1',{...centerScope,expected_version:(await read(centerScope)).version,preview:{id:preview.id,token:preview.token}},id());assert.equal((await read(centerScope)).values.lesson_reminders_enabled,preview.after.lesson_reminders_enabled);assert.equal((await read(centerScope)).values.lesson_reminder_hours,24);
  await write(orgScope,{lesson_reminders_enabled:true,lesson_reminder_hours:1});await db.query("update core.saas_plan_versions set name='pro' where id=$1",[plan]);assert.equal((await read(centerScope)).values.lesson_reminder_hours,1);
 });
 await t.test('partial quiet settings validate the whole effective window without opening digest or external channels',async()=>{
  let denied=await call(owner,'settings_update_v1',{...userScope,expected_version:(await read(userScope)).version,patch:{quiet_hours_enabled:true}},id());assert.equal(denied.result.error.code,'VALIDATION_FAILED');
  await write(userScope,{timezone_name:'UTC',quiet_hours_start:'22:00',quiet_hours_end:'08:00',quiet_hours_weekdays:[1,2,3,4,5,6,7]});await write(userScope,{quiet_hours_enabled:true});
  denied=await call(owner,'settings_update_v1',{...userScope,expected_version:(await read(userScope)).version,patch:{quiet_hours_end:'22:00'}},id());assert.equal(denied.result.error.code,'VALIDATION_FAILED');
  const catalog=await must(owner,'settings_catalog_get_v1',userScope);assert.equal(catalog.notification_delivery.quiet_hours.controls_available,true);assert.equal(catalog.notification_delivery.digest.controls_available,false);await write(userScope,{quiet_hours_enabled:false});
 });
 await api('student_activate_v1',{person_id:ownerPerson});
 const discipline=(await must(owner,'discipline_save_v1',{org_id:org,name:'Reminder discipline',state:'active'},id())).primary_id;await api('center_discipline_set_v1',{discipline_id:discipline,state:'active'});
 const policy=(await api('policy_publish_v1',{center_id:null,key:'student_cancel_group',value:{kind:'cancellation',terms:{cutoff_minutes:0,before_cutoff:'release',after_cutoff:'release',no_show:'consume'}},effective_at:new Date(Date.now()-1000).toISOString(),mandatory:false})).primary_id;
 const session=async hours=>{const sid=id(),rid=id(),start=new Date(Date.now()+hours*3600000);await db.query("insert into core.sessions(id,org_id,center_id,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state) values($1,$2,$3,$4,'group',$5,$6,10,10,'planned','open')",[sid,org,center,discipline,start,new Date(+start+3600000)]);await db.query("insert into core.reservations(id,org_id,center_id,session_id,person_id,mode,state,policy_version_id) values($1,$2,$3,$4,$5,'flexible','active',$6)",[rid,org,center,sid,ownerPerson,policy]);return {sid,rid};};
 const {claim,invoke}=await nativeWorker();const held=new Map();const targetClaim=async rid=>{if(held.has(rid)){const job=held.get(rid);held.delete(rid);return job;}let selected;for(const j of await claim()){const c=(await db.query('select target_id from private.p05_jobs where job_id=$1',[j.request.job_id])).rows[0];if(c.target_id===rid)selected=j;else if(j.operation==='reminder_schedule_v1')held.set(c.target_id,j);else assert.equal((await invoke(j)).ok,true);}return selected;};
 const first=await session(2);assert.equal(await targetClaim(first.rid),undefined);
 await write(orgScope,{lesson_reminder_hours:3});let job=await targetClaim(first.rid);assert(job);await write(orgScope,{lesson_reminder_hours:1});assert.equal((await invoke(job)).data.state,'pending');assert.equal((await db.query('select attempts::int attempts from core.outbox_jobs where id=$1',[job.request.job_id])).rows[0].attempts,0);
 await write(orgScope,{lesson_reminder_hours:3});await db.query('update core.outbox_jobs set next_attempt_at=now() where id=$1',[job.request.job_id]);job=await targetClaim(first.rid);const result=await invoke(job);assert.equal(result.ok,true);assert.deepEqual(await invoke(job),result);assert.equal((await db.query('select count(*)::int n from core.notifications where subject_id=$1 and kind=\'reminder\'',[first.rid])).rows[0].n,1);assert.equal((await db.query('select count(*)::int n from private.transactional_email_jobs where job_id=$1',[result.data.result_reference.id])).rows[0].n,0);
 await t.test('legacy succeeded generation stays deduplicated across migration while opted out',async()=>{
  const memberScope={scope:'member',org_id:org};await write(memberScope,{in_app_reminders:false});
  await db.query('update private.p05_jobs set reminder_source_version=null where job_id=$1',[job.request.job_id]);await db.query("update core.outbox_jobs set dedupe_key='p05.lesson:'||$2::uuid::text where id=$1",[job.request.job_id,first.rid]);
  const source=readFileSync('database/reminder-workers.sql','utf8'),begin=source.indexOf('update private.p05_jobs c set reminder_source_version'),end=source.indexOf('-- Keep the mature claim');assert(begin>=0&&end>begin);await db.query(source.slice(begin,end));
  assert.equal((await db.query('select reminder_source_version from private.p05_jobs where job_id=$1',[job.request.job_id])).rows[0].reminder_source_version,(await db.query("select private.reminder_source_generation($1,'lesson',$2) value",[org,first.rid])).rows[0].value);
  await write(memberScope,{in_app_reminders:true});assert.equal(await targetClaim(first.rid),undefined);assert.equal((await db.query("select count(*)::int n from core.notifications where org_id=$1 and subject_id=$2 and kind='reminder'",[org,first.rid])).rows[0].n,1);
 });
 await t.test('rescheduled source gets a new generation while cancellation and old leases produce no duplicate notice',async()=>{
  await write(orgScope,{lesson_reminder_hours:24});const changed=await session(4),old=await targetClaim(changed.rid);assert(old);await db.query("update core.sessions set starts_at=starts_at+interval '1 hour',ends_at=ends_at+interval '1 hour',version=version+1 where id=$1",[changed.sid]);assert.equal((await invoke(old)).data.result_reference.type,'outbox_jobs');const current=await targetClaim(changed.rid);assert(current);assert.equal((await invoke(current)).ok,true);assert.equal((await db.query('select count(*)::int n from core.notifications where subject_id=$1 and kind=\'reminder\'',[changed.rid])).rows[0].n,1);
  const cancelled=await session(6),pending=await targetClaim(cancelled.rid);await db.query("update core.sessions set state='cancelled',version=version+1 where id=$1",[cancelled.sid]);assert.equal((await invoke(pending)).data.result_reference.type,'outbox_jobs');assert.equal((await db.query('select count(*)::int n from core.notifications where subject_id=$1 and kind=\'reminder\'',[cancelled.rid])).rows[0].n,0);
 });
 await t.test('package expiry, outstanding payment and confirmed event use their own live source and timing',async()=>{
  const product=(await api('product_publish_v1',{terms:{name:'P15 package',kind:'credits',booking_mode:'flexible',credits:10,price_minor:'1000',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]}})).primary_id;
  const preview=await api('sale_preview_v1',{person_id:ownerPerson,product_version_id:product,start_date:new Date(Date.now()-86400000).toISOString().slice(0,10),end_date:new Date(Date.now()+5*86400000).toISOString().slice(0,10)});const sale=(await api('sale_apply_v1',{preview:{id:preview.id,token:preview.token}})).primary_id;
  const debt=(await db.query('update core.debts set due_at=now()+interval \'2 days\',version=version+1 where org_id=$1 and sale_id=$2 returning id',[org,sale])).rows[0].id;
  const packageContext=(await db.query("select private.reminder_context($1,$2,$3,'entitlement',$4) ctx",[org,center,ownerPerson,sale])).rows[0].ctx;assert.equal(packageContext.subject_type,'sales');const paymentContext=(await db.query("select private.reminder_context($1,$2,$3,'payment',$4) ctx",[org,center,ownerPerson,debt])).rows[0].ctx;assert.equal(paymentContext.subject_type,'debts');
  for(const target of [sale,debt]){const job=await targetClaim(target);assert(job);const result=await invoke(job);assert.equal(result.data.result_reference.type,'notifications');}
  await api('collection_record_v1',{person_id:ownerPerson,debt_ids:[debt],amount_minor:'1000',currency:'TRY',occurred_at:new Date().toISOString()});assert.equal((await db.query("select private.reminder_context($1,$2,$3,'payment',$4) ctx",[org,center,ownerPerson,debt])).rows[0].ctx,null);
  const starts=new Date(Date.now()+2*3600000),terms={fee_minor:'0',currency:'TRY',full_payment_required:false,allowed_product_version_ids:[],cancellation:{before_cutoff:'release',after_cutoff:'consume',no_show:'consume'},refund:{method:'none'}};
  const event=(await api('event_save_v1',{name:'P15 service event',interval:{starts_at:starts.toISOString(),ends_at:new Date(+starts+3600000).toISOString()},timezone:'UTC',venue:{kind:'external',name:'P15',address:'Synthetic',timezone:'UTC'},capacity:{nominal:10,maximum:10},terms,discipline_ids:[],assignments:[{person_id:ownerPerson,duty:'instructor',fee_minor:'0',currency:'TRY'}]})).primary_id;await api('event_publish_v1',{event_id:event,published:true});const registration=(await api('event_register_v1',{event_id:event,person_id:ownerPerson})).primary_id;
  const job=await targetClaim(registration);assert(job);assert.equal((await invoke(job)).data.result_reference.type,'notifications');const row=(await db.query("select payload from core.notifications where org_id=$1 and subject_id=$2 and kind='reminder'",[org,registration])).rows[0];assert.equal(row.payload.template_key,'p05.event');
  const cancellation=await api('event_cancel_preview_v1',{event_id:event,reason:'P15 cancellation'});await api('event_cancel_apply_v1',{preview:{id:cancellation.id,token:cancellation.token}});assert.equal((await db.query("select private.reminder_context($1,$2,$3,'event',$4) ctx",[org,center,ownerPerson,registration])).rows[0].ctx,null);
 });
 await t.test('empty reminder discovery does not rebuild the context of sources that are not due or already queued',async()=>{
  await write(orgScope,{lesson_reminders_enabled:true,lesson_reminder_hours:24});
  await db.query('begin');
  try{
   await db.query("set local track_functions='pl'");
   const contexts=async()=>Number((await db.query("select coalesce((select calls from pg_stat_xact_user_functions where funcid='private.reminder_context(uuid,uuid,uuid,text,uuid)'::regprocedure),0)::int n")).rows[0].n);
   const seed=async()=>{const before=await contexts();await db.query('select private.reminder_jobs_seed($1,$2)',[org,Array.from({length:200},()=>id())]);return await contexts()-before;};
   const queued=async rid=>(await db.query("select count(*)::int n from private.p05_jobs where org_id=$1 and target_id=$2 and operation='reminder_schedule_v1'",[org,rid])).rows[0].n;
   await seed();
   const later=[];for(let i=0;i<25;i++)later.push(await session(48+i));
   assert.equal(await seed(),0);for(const row of later)assert.equal(await queued(row.rid),0);
   const due=await session(23);assert.equal(await seed(),2);assert.equal(await queued(due.rid),1);
   assert.equal(await seed(),0);assert.equal(await queued(due.rid),1);
   await db.query("update core.sessions set starts_at=starts_at-interval '1 hour',ends_at=ends_at-interval '1 hour',version=version+1 where id=$1",[due.sid]);
   assert.equal(await seed(),2);assert.equal(await queued(due.rid),2);
   const unreachable=await session(22);await db.query('update core.account_links set verified_at=null where org_id=$1 and person_id=$2',[org,ownerPerson]);
   assert.equal(await seed(),0,'a member without an account costs no context');assert.equal(await queued(unreachable.rid),0);
  }finally{await db.query('rollback');}
 });
 await t.test('a claim looks for new work only when prepared jobs run out, and still finds work that became due meanwhile',async()=>{
  await db.query('begin');
  try{
   await db.query("set local track_functions='pl'");
   await db.query('insert into private.p05_worker_scopes values(session_user,$1)',[org]);
   const searches=async()=>Number((await db.query("select coalesce((select calls from pg_stat_xact_user_functions where funcid='private.reminder_jobs_seed(uuid,uuid[])'::regprocedure),0)::int n")).rows[0].n);
   const take=async(limit=1)=>{const before=await searches(),{jobs}=(await db.query('select private.p05_jobs_claim($1,$2,$3) jobs',[org,Array.from({length:512},()=>id()),limit])).rows[0];
    const targets=(await db.query('select target_id from private.p05_jobs where job_id=any($1)',[jobs.map(j=>j.request.job_id)])).rows.map(r=>r.target_id);return {targets,searches:await searches()-before};};
   await take(50);
   const [first,second]=[await session(20),await session(21)];
   assert.deepEqual(await take(),{targets:[first.rid],searches:1});
   const meanwhile=await session(19);
   assert.deepEqual(await take(),{targets:[second.rid],searches:0});
   assert.deepEqual(await take(),{targets:[meanwhile.rid],searches:1});
   assert.deepEqual(await take(),{targets:[],searches:1});
  }finally{await db.query('rollback');}
 });
 await t.test('historical paid plan cannot reopen current F27 loss or Starter; mandatory F26 remains claimable',async()=>{
  const historicalPlan=id(),historicalSubscription=id(),future=await session(8);
  await db.query("insert into core.saas_plan_versions select (jsonb_populate_record(null::core.saas_plan_versions,to_jsonb(p)||jsonb_build_object('id',$2::uuid))).* from core.saas_plan_versions p where p.id=$1",[plan,historicalPlan]);
  await db.query("insert into core.saas_subscriptions select (jsonb_populate_record(null::core.saas_subscriptions,to_jsonb(s)||jsonb_build_object('id',$2::uuid,'created_at',now()-interval '90 days','plan_version_id',$3::uuid,'starts_at',now()-interval '90 days','period_end',now()-interval '60 days','grace_until',now()-interval '59 days','state','ended'))).* from core.saas_subscriptions s where s.org_id=$1 order by s.created_at desc,s.id desc limit 1",[org,historicalSubscription,historicalPlan]);
  try{
   const nid=id(),jid=id();await db.query("insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload) values($1,$2,$3,'security',$3,'{}')",[nid,org,ownerPerson]);await db.query("insert into core.outbox_jobs(id,org_id,notification_id,kind,dedupe_key,state,attempts,next_attempt_at) values($1::uuid,$2,$3,'in_app',$1::text,'pending',0,now())",[jid,org,nid]);await db.query("update core.saas_plan_versions set features=array_remove(features,'F27') where id=$1",[plan]);
   assert.equal((await db.query("select private.reminder_licensed($1) licensed,private.reminder_field_writable('organization','lesson_reminder_hours',$1) writable",[org])).rows[0].licensed,false);assert.equal((await db.query("select private.reminder_field_writable('organization','lesson_reminder_hours',$1) writable",[org])).rows[0].writable,false);
   const selected=await targetClaim(nid);assert(selected);assert.equal((await invoke(selected)).ok,true);assert.equal((await db.query('select count(*)::int n from private.p05_jobs where org_id=$1 and target_id=$2',[org,future.rid])).rows[0].n,0);
   await db.query("update core.saas_plan_versions set name='starter' where id=$1",[plan]);assert.equal((await db.query("select private.reminder_licensed($1) licensed,private.reminder_field_writable('member','package_reminders_enabled',$1) writable",[org])).rows[0].licensed,false);assert.equal((await db.query("select private.reminder_field_writable('member','package_reminders_enabled',$1) writable",[org])).rows[0].writable,false);
  }finally{await db.query("update core.saas_plan_versions set name='pro' where id=$1",[plan]);await db.query('delete from core.saas_subscriptions where id=$1',[historicalSubscription]);await db.query('delete from core.saas_plan_versions where id=$1',[historicalPlan]);}
 });
});
