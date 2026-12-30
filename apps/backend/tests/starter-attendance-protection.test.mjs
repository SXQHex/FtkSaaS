import './settings-domain-closure-acceptance.mjs';
import './settings-behavior-acceptance.mjs';
import test from 'node:test';
import {verifyAttendanceCorrectionScope} from './attendance-correction-dependencies-acceptance.mjs';
import {attendanceLockAcceptance} from './attendance-lock-acceptance.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {authUser,fixturePlatform,must,call,asOrganizationManager} from './api-client.mjs';
import {connect} from '../scripts/db.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';
async function attendanceFixture(t){
 const {platform}=await fixturePlatform(),owner=await authUser('starter-owner'),outsider=await authUser('starter-outsider');
 const db=await connect();t.after(()=>db.end());const rows=async(q,a=[])=>(await db.query(q,a)).rows;
 const contract=JSON.parse(fs.readFileSync('../../packages/api-contracts/schema/contract.json'));
 const plan=key(),features=Object.entries(contract['x-contract'].feature_delivery).filter(([,f])=>f.plans.starter).map(([k])=>k);
 await db.query("insert into core.saas_plan_versions(id,name,effective_at,price_minor,currency,period,limits,features) values($1,'starter',now(),1000,'TRY','monthly',$2,$3)",[plan,{entries:[{key:'active_students',value:500},{key:'centers',value:1},{key:'instructors',value:50}]},features]);
 const account=await must(owner,'account_get_v1');
 const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Starter acceptance',initial_plan_id:plan},key())).primary_id;
 const center=(await must(owner,'center_create_v1',{org_id:org,name:'Starter',timezone:'Europe/Istanbul'},key())).primary_id;
 const scope=b=>({org_id:org,center_id:center,...b}),mut=(op,b={},k=key(),u=owner)=>must(u,op,scope(b),k);
 const fail=async(op,b,code,u=owner,k=key())=>{const r=await call(u,op,scope(b),k);assert.equal(r.result.ok,false,JSON.stringify(r.result));assert.equal(r.result.error.code,code,JSON.stringify(r.result));return r;};
 const person=(await rows('select owner_person_id from core.organizations where id=$1',[org]))[0].owner_person_id;
 await mut('center_manager_assign_v1',{person_id:person});
 const pay=await mut('saas_payment_submit_v1',{amount_minor:'1000',currency:'TRY',reference:'synthetic starter',occurred_at:new Date().toISOString()});
 await mut('saas_payment_verify_v1',{payment_id:pay.primary_id,accepted:true},key(),platform);
 const discipline=(await must(owner,'discipline_save_v1',{org_id:org,name:'Starter lesson',state:'active'},key())).primary_id;
 await mut('center_discipline_set_v1',{discipline_id:discipline,state:'active'});
 async function linked(label,role){
  const p=(await mut('person_create_v1',{display_name:label,contacts:[]})).primary_id;await mut('student_activate_v1',{person_id:p});
  const u=await authUser(label),a=await must(u,'account_get_v1');
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,a.id,p]);
  const grant=role?await mut('role_assign_v1',{person_id:p,role,scope:{center_id:center}}):null;
  return {p,u,a,grant};
 }
 const student=await linked('starter-student'),instructor=await linked('starter-instructor','instructor');
 await mut('availability_save_v1',{resource:{kind:'person',id:instructor.p},rule:{weekdays:[1,2,3,4,5,6,7],local_start:'00:00:00',local_end:'24:00:00',valid_from:'2020-01-01'}});
 const room=(await mut('room_save_v1',{name:'Starter single room',capacity:50})).primary_id;
 await mut('availability_save_v1',{resource:{kind:'room',id:room},rule:{weekdays:[1,2,3,4,5,6,7],local_start:'00:00:00',local_end:'24:00:00',valid_from:'2020-01-01'}});
 let sessionIndex=0,pastSessionIndex=0;
 const syncFixtureBookings=async sid=>{
  // Keep every open reservation's resource evidence intact; each elapsed fixture gets its own day.
  await db.query("update core.resource_bookings b set starts_at=s.starts_at,ends_at=s.ends_at from core.sessions s where b.org_id=$1 and s.org_id=b.org_id and s.id=b.session_id and s.id=$2 and b.state='active'",[org,sid]);
 };
 const fixturePastSession=async sid=>{const start=new Date();start.setUTCHours(9,0,0,0);if(+start>=Date.now())start.setUTCDate(start.getUTCDate()-1);start.setUTCDate(start.getUTCDate()-pastSessionIndex++);await db.query('update core.sessions set starts_at=$1,ends_at=$2 where id=$3',[start,new Date(+start+3600000),sid]);await syncFixtureBookings(sid);};
 const effective_at=new Date(Date.now()-10000).toISOString();
 const publish=(k,value)=>mut('policy_publish_v1',{center_id:null,key:k,value,effective_at:new Date().toISOString(),mandatory:false});
 // This suite exercises explicit unpaid/negative-credit policy choices. Verify
 // the new-org defaults first, then configure this fixture through the real API.
 const defaults=await mut('policies_get_v1',{keys:['debt_booking','debt_participation']});assert.equal(defaults.length,2);assert(defaults.every(p=>p.value.value===true));
 await publish('debt_booking',{kind:'boolean',value:false});
 await publish('debt_participation',{kind:'boolean',value:false});
 await publish('participation_block_credit',{kind:'blocked_credit',effect:'release'});
 await publish('negative_default',{kind:'integer',value:2});await publish('negative_upper',{kind:'integer',value:2});
 await publish('student_cancel_group',{kind:'cancellation',terms:{cutoff_minutes:0,before_cutoff:'release',after_cutoff:'release',no_show:'release'}});
 await publish('reservation_window',{kind:'window',opens_minutes_before:10080,closes_minutes_before:0,manager_exception:false});
 await publish('negative_valuation',{kind:'valuation',discipline_id:discipline,format:'group',amount_minor:'100',currency:'TRY'});
 const makeSession=async(extra={})=>{const start=new Date(Date.now()+86400000);const n=sessionIndex++;start.setUTCDate(start.getUTCDate()+Math.floor(n/6));start.setUTCHours(6+(n%6)*2,0,0,0);return mut('session_create_v1',{discipline_id:discipline,format:'group',interval:{starts_at:start.toISOString(),ends_at:new Date(+start+3600000).toISOString()},resources:[{kind:'room',id:room}],assignments:[{person_id:instructor.p,duty:'instructor'}],capacity:{total:8},...extra});};
 const book=(sid,p=student.p,k=key())=>mut('reservation_create_v1',{session_id:sid,person_id:p,mode:'flexible'},k);
 const get=sid=>must(owner,'attendance_get_v1',scope({session_id:sid}));
 const token=p=>({id:p.id,token:p.token});
 const preview=change=>must(owner,'reservation_impact_preview_v1',scope({change,reason:'Explicit impact approval'}));
 const orgSettings={org_id:org,scope:'organization'};
 const settings=await must(owner,'settings_get_v1',orgSettings);
 assert.equal(settings.values.personal_negative_limits_enabled,false);
 const initialLimit=await mut('negative_limits_get_v1',{person_id:student.p,discipline_id:discipline,include_delegation:true});
 assert.equal(initialLimit.personal_override_enabled,false);
 assert.equal(initialLimit.default_limit,2);assert.equal(initialLimit.effective_limit,2);
 await fail('reservation_impact_preview_v1',{change:{kind:'negative_limit',person_id:student.p,discipline_id:discipline,allowed_negative_credits:1},reason:'Delegation requires explicit opt-in'},'FORBIDDEN');
 await must(owner,'settings_update_v1',{...orgSettings,expected_version:settings.version,patch:{personal_negative_limits_enabled:true}},key());
 assert.equal((await mut('negative_limits_get_v1',{person_id:student.p,discipline_id:discipline,include_delegation:true})).personal_override_enabled,true);

 return {platform,owner,outsider,db,rows,contract,plan,features,account,org,center,scope,mut,fail,person,pay,discipline,linked,student,instructor,room,syncFixtureBookings,fixturePastSession,effective_at,publish,makeSession,book,get,token,preview};
}

test('Starter protected reservation, attendance revisions and rollback',async t=>{
 const {platform,owner,outsider,db,rows,contract,plan,features,account,org,center,scope,mut,fail,person,pay,discipline,linked,student,instructor,room,syncFixtureBookings,fixturePastSession,effective_at,publish,makeSession,book,get,token,preview}=await attendanceFixture(t);
 let sid,rid,impact;
 await t.test('Starter creates class/program with instructor and no pay agreement',async()=>{
  const cls=(await mut('class_save_v1',{name:'Starter class',discipline_id:discipline,external_open:false})).primary_id;
  const p=await must(owner,'program_preview_v1',scope({class_id:cls,schedule:{room_id:room,weekdays:[1],local_start:'12:00:00',duration_minutes:60,starts_on:'2027-01-04',ends_on:'2027-01-12',assignments:[{person_id:instructor.p,duty:'instructor'}],capacity:{total:8}}}));
  assert.deepEqual(p.blockers,[]);assert(!p.sessions[0].assignments[0].agreement_id);
  await mut('program_apply_v1',{preview:token(p)});
  sid=(await makeSession()).primary_id;rid=(await book(sid)).primary_id;
  assert.equal((await rows('select count(*)::int n from core.instructor_agreements where org_id=$1',[org]))[0].n,0);
 });
 await t.test('subscriber identity is consistent in authorized reservation, attendance, finance and limit reads',async()=>{
  const personView=await must(owner,'person_get_v1',scope({person_id:student.p}));
  const number=personView.subscriber_number;assert.match(number,/^[1-9][0-9]+$/);
  const before=await rows('select last_number::text n from private.subscriber_counters where org_id=$1',[org]);
  const roster=await must(student.u,'reservation_list_v1',scope({person_id:student.p,session_id:sid,page:{}}));
  assert.equal(roster.items.find(x=>x.id===rid).subscriber_number,number);
  assert.equal((await get(sid)).entries.find(x=>x.reservation_id===rid).subscriber_number,number);
  const finance=await must(student.u,'finance_get_v1',scope({person_id:student.p,currency:'TRY',page:{}}));
  assert.equal(finance.subscriber_number,number);assert.equal(finance.person_id,student.p);
  const limits=await must(owner,'negative_limits_get_v1',scope({person_id:student.p,discipline_id:discipline}));
  assert.equal(limits.subscriber_number,number);
  const managerFinance=await must(owner,'finance_get_v1',scope({person_id:person,currency:'TRY',page:{}}));
  assert.equal(managerFinance.subscriber_number,null);
  assert.deepEqual(await rows('select last_number::text n from private.subscriber_counters where org_id=$1',[org]),before);
  await fail('finance_get_v1',{person_id:student.p,currency:'TRY',page:{}},'NOT_FOUND',outsider);
 });
 await t.test('Starter keeps paid and self-service plan boundaries conditional',async()=>{
  await mut('class_save_v1',{name:'Starter self-service class',discipline_id:discipline,external_open:true});
  await fail('role_assign_v1',{person_id:instructor.p,role:'staff',scope:{center_id:center}},'PLAN_FEATURE_UNAVAILABLE');
  const self=await mut('reservation_create_v1',{session_id:(await makeSession()).primary_id,person_id:student.p,mode:'flexible'},key(),student.u);
  await mut('reservation_cancel_v1',{reservation_id:self.primary_id,expected_version:self.version,reason:'End self-service acceptance fixture'},key(),student.u);
  await fail('session_create_v1',{discipline_id:discipline,format:'group',interval:{starts_at:new Date(Date.now()+60000).toISOString(),ends_at:new Date(Date.now()+3660000).toISOString()},resources:[],assignments:[{person_id:instructor.p,duty:'instructor',agreement_id:key()}],capacity:{total:8}},'PLAN_FEATURE_UNAVAILABLE');
  const terms={name:'Plan boundary',kind:'credits',booking_mode:'flexible',credits:2,price_minor:'1000',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]};
  await fail('product_publish_v1',{terms:{...terms,freeze:{enabled:true,extends_validity:false}}},'PLAN_FEATURE_UNAVAILABLE');
  const {credits,...timed}=terms;await fail('product_publish_v1',{terms:{...timed,kind:'timed'}},'PLAN_FEATURE_UNAVAILABLE');
 });
 await t.test('foreign tenant identifiers cannot select attendance or a personal limit',async()=>{
  const a=await must(outsider,'account_get_v1');
  const foreign=(await must(platform,'organization_create_v1',{verified_account_id:a.id,name:'Foreign Starter',initial_plan_id:plan},key())).primary_id;
  const c=(await must(outsider,'center_create_v1',{org_id:foreign,name:'Foreign',timezone:'Europe/Berlin'},key())).primary_id;
  const ownerId=(await rows('select owner_person_id from core.organizations where id=$1',[foreign]))[0].owner_person_id;
  await must(outsider,'center_manager_assign_v1',{org_id:foreign,center_id:c,person_id:ownerId},key());
  const pay=await must(outsider,'saas_payment_submit_v1',{org_id:foreign,center_id:c,amount_minor:'1000',currency:'TRY',reference:'synthetic foreign',occurred_at:new Date().toISOString()},key());
  await must(platform,'saas_payment_verify_v1',{org_id:foreign,center_id:c,payment_id:pay.primary_id,accepted:true},key());
  await fail('attendance_get_v1',{org_id:foreign,center_id:c,session_id:sid},'NOT_FOUND',outsider);
  await fail('negative_limits_get_v1',{org_id:foreign,center_id:c,person_id:student.p,discipline_id:discipline},'NOT_FOUND',outsider);
 });
 await t.test('impact preview is read-only and exact acknowledgment is mandatory',async()=>{
  const change={kind:'negative_limit',person_id:student.p,discipline_id:discipline,allowed_negative_credits:0};
  impact=await preview(change);assert.deepEqual(impact.affected.map(x=>x.reservation_id),[rid]);
  const l=await must(owner,'negative_limits_get_v1',scope({person_id:student.p,discipline_id:discipline}));assert.equal(l.effective_limit,2);
  await fail('reservation_impact_apply_v1',{preview:token(impact.preview),accepted_reservation_ids:[]},'VALIDATION_FAILED');
  await fail('negative_limit_set_v1',{person_id:student.p,discipline_id:discipline,allowed_negative_credits:0,reason:'Explicit impact approval',expected_version:l.version+1,impact_approval:token(impact.preview),accepted_reservation_ids:[rid]},'VERSION_CONFLICT');
  const setBody={person_id:student.p,discipline_id:discipline,allowed_negative_credits:0,reason:'Explicit impact approval',expected_version:l.version,impact_approval:token(impact.preview),accepted_reservation_ids:[rid]},setKey=key();
  await mut('negative_limit_set_v1',setBody,setKey);
  const settingsScope={org_id:org,scope:'organization'};let settings=await must(owner,'settings_get_v1',settingsScope);
  await must(owner,'settings_update_v1',{...settingsScope,expected_version:settings.version,patch:{personal_negative_limits_enabled:false}},key());
  await fail('negative_limit_set_v1',setBody,'FORBIDDEN',owner,setKey);
  await fail('reservation_impact_preview_v1',{change,reason:'Delegation was revoked'},'FORBIDDEN');
  settings=await must(owner,'settings_get_v1',settingsScope);await must(owner,'settings_update_v1',{...settingsScope,expected_version:settings.version,patch:{personal_negative_limits_enabled:true}},key());
  const v=await get(sid);assert(v.entries[0].protected);assert.equal(v.entries[0].result,'unmarked');
  const d=(await rows('select state from core.credit_deficits where reservation_id=$1',[rid]))[0];assert.equal(d.state,'reserved');
  const another=(await makeSession()).primary_id;await fail('reservation_create_v1',{session_id:another,person_id:student.p,mode:'flexible'},'CREDIT_LIMIT_EXCEEDED');
  await fail('attendance_block_v1',{reservation_id:rid,expected_version:v.entries[0].version,reason:'credit_limit_exceeded'},'FORBIDDEN');
 });
 await t.test('draft does not consume; closure and reasoned correction consume/release atomically',async()=>{
  // Fixture supplies a planned lesson whose actual start has passed. No historical balance is synthesized.
  await fixturePastSession(sid);
  let v=await get(sid);
  await mut('attendance_mark_v1',{reservation_id:rid,expected_version:v.entries[0].version,result:'attended'});
  assert.equal((await rows('select state from core.credit_deficits where reservation_id=$1',[rid]))[0].state,'reserved');
  v=await get(sid);const k=key(),closed=await mut('attendance_close_v1',{session_id:sid,expected_version:v.session_version},k);
  assert((await mut('attendance_close_v1',{session_id:sid,expected_version:v.session_version},k)).replayed);
  assert.equal((await rows('select state from core.credit_deficits where reservation_id=$1',[rid]))[0].state,'consumed');
  assert.equal((await rows('select count(*)::int n from core.earnings where org_id=$1',[org]))[0].n,0);
  for(const table of ['audit_events','outbox_jobs'])assert.equal((await rows('select count(*)::int n from core.'+table+' where '+(table==='outbox_jobs'?'dedupe_key':'operation_id')+'=$1',[closed.operation_id]))[0].n,1);
  const p=await must(owner,'attendance_correct_preview_v1',scope({session_id:sid,corrections:[{reservation_id:rid,result:'no_show'}],reason:'Correct recorded result'}));
  await mut('attendance_correct_apply_v1',{preview:token(p)});
  assert.equal((await rows('select state from core.credit_deficits where reservation_id=$1',[rid]))[0].state,'released');
  assert.deepEqual((await rows('select revision,corrects_id,reason from core.attendance_closures where session_id=$1 order by revision',[sid])).map(x=>Number(x.revision)),[1,2]);
 });

 await t.test('same-key correction race produces one revision; stale correction cannot close twice',async()=>{
  const p=await must(owner,'attendance_correct_preview_v1',scope({session_id:sid,corrections:[{reservation_id:rid,result:'attended'}],reason:'Restore correct attended result'}));
  assert.equal(p.effects[0].action,'consume');assert.equal(p.effects[0].quantity,1);
  const stale=await must(owner,'attendance_correct_preview_v1',scope({session_id:sid,corrections:[{reservation_id:rid,result:'attended'}],reason:'Concurrent correction scope'}));
  const k=key(),rs=await Promise.all([mut('attendance_correct_apply_v1',{preview:token(p)},k),mut('attendance_correct_apply_v1',{preview:token(p)},k)]);
  assert.equal(rs.filter(x=>x.replayed).length,1);
  await fail('attendance_correct_apply_v1',{preview:token(p)},'PREVIEW_STALE');
  await fail('attendance_correct_apply_v1',{preview:token(stale)},'PREVIEW_STALE');
  assert.equal((await rows('select count(*)::int n from core.attendance_closures where session_id=$1',[sid]))[0].n,3);
 });
 await t.test('limit preview becomes stale on relevant version changes but ignores unrelated people',async()=>{
  let p=await preview({kind:'negative_limit',person_id:student.p,discipline_id:discipline,allowed_negative_credits:2});
  await linked('unrelated-person');await mut('reservation_impact_apply_v1',{preview:token(p.preview),accepted_reservation_ids:[]});
  p=await preview({kind:'negative_limit',person_id:student.p,discipline_id:discipline,allowed_negative_credits:1});
  const extra=(await makeSession()).primary_id;await book(extra);
  await fail('reservation_impact_apply_v1',{preview:token(p.preview),accepted_reservation_ids:[]},'PREVIEW_STALE');
 });
 await t.test('late correction outbox failure rolls back linked revision, rights, audit and receipt',async()=>{
  const pv=await must(owner,'attendance_correct_preview_v1',scope({session_id:sid,corrections:[{reservation_id:rid,result:'no_show'}],reason:'Late failure correction'}));
  const snapshot=async()=>{const out={};for(const table of ['reservations','sessions','credit_deficits','attendance_entries','attendance_closures','operation_receipts','audit_events','outbox_jobs'])out[table]=await rows('select to_jsonb(q) v from core.'+table+' q where org_id=$1 order by id',[org]);out.history=await rows('select to_jsonb(q) v from private.lesson_deficit_movements q where org_id=$1 order by id',[org]);return out;};
  const before=await snapshot(),fn='lesson_outbox_'+key().replaceAll('-','');
  await db.query('create function private.'+fn+"() returns trigger language plpgsql set search_path='' as $$begin raise exception using errcode='P0001',message='INTEGRITY_VIOLATION';end$$");
  await db.query('create trigger '+fn+" before insert on core.outbox_jobs for each row when(new.org_id='"+org+"'::uuid) execute function private."+fn+'()');
  try{await fail('attendance_correct_apply_v1',{preview:token(pv)},'INTEGRITY_VIOLATION');assert.deepEqual(await snapshot(),before);}
  finally{await db.query('drop trigger '+fn+' on core.outbox_jobs');await db.query('drop function private.'+fn+'()');}
  await mut('attendance_correct_apply_v1',{preview:token(pv)});
 });

});

test('Starter instructor redaction and live operational authority',async t=>{
 const {platform,owner,outsider,db,rows,contract,plan,features,account,org,center,scope,mut,fail,person,pay,discipline,linked,student,instructor,room,syncFixtureBookings,fixturePastSession,effective_at,publish,makeSession,book,get,token,preview}=await attendanceFixture(t);
 let sid,rid,impact;
 await t.test('assigned instructor reads redacted draft; student, outsider and wrong center cannot mutate',async()=>{
  const assigned=(await makeSession({assignments:[{person_id:instructor.p,duty:'instructor'}]})).primary_id;
  const own=(await book(assigned,(await linked('assigned-student')).p)).primary_id;
  // Keep the full elapsed lesson inside configured Istanbul availability at any runner time.
  await fixturePastSession(assigned);
  let v=await get(assigned);await mut('attendance_mark_v1',{reservation_id:own,expected_version:v.entries[0].version,result:'attended'},key(),instructor.u);
  v=await must(instructor.u,'attendance_get_v1',scope({session_id:assigned}));assert.equal(v.entries[0].eligibility_snapshot,null);
  await publish('debt_participation',{kind:'boolean',value:true});
  await db.query("insert into core.debts(id,org_id,center_id,person_id,amount_minor,currency,due_at,state) select $1,$2,$3,person_id,100,'TRY',now(),'open' from core.reservations where id=$4",[key(),org,center,own]);
  const draft=await get(assigned);await mut('attendance_block_v1',{reservation_id:own,expected_version:draft.entries[0].version,reason:'debt_policy'});
  const redacted=await must(instructor.u,'attendance_get_v1',scope({session_id:assigned}));
  assert.equal(redacted.entries[0].result,'blocked');assert(!('blocked_reason' in redacted.entries[0]));assert.equal(redacted.entries[0].eligibility_snapshot,null);
  assert.equal((await get(assigned)).entries[0].blocked_reason,'debt_policy');
  await publish('debt_participation',{kind:'boolean',value:false});
  await fail('attendance_get_v1',{session_id:assigned},'FORBIDDEN',student.u);
  await fail('attendance_get_v1',{session_id:assigned},'NOT_FOUND',outsider);
  await fail('attendance_get_v1',{session_id:assigned,center_id:key()},'NOT_FOUND');
  const cls=(await mut('class_save_v1',{name:'Legacy role authority',discipline_id:discipline,external_open:false})).primary_id;
  await mut('class_assignment_set_v1',{class_id:cls,person_id:instructor.p,duty:'instructor'});
  const legacy=(await makeSession({class_id:cls,interval:{starts_at:'2027-02-01T12:00:00Z',ends_at:'2027-02-01T13:00:00Z'}})).primary_id;
  await db.query("update core.sessions set assignment_mode='legacy' where id=$1",[legacy]);
  await db.query("update core.session_assignments set state='inactive' where session_id=$1",[legacy]);
  assert.equal((await must(instructor.u,'attendance_get_v1',scope({session_id:legacy}))).session_id,legacy);
  await db.query("update core.sessions set assignment_mode='explicit' where id=$1",[legacy]);
  await fail('attendance_get_v1',{session_id:legacy},'FORBIDDEN',instructor.u);
  const revokeImpact=await mut('role_revoke_preview_v1',{assignment_id:instructor.grant.primary_id,expected_version:instructor.grant.version});
  await mut('role_revoke_v1',{impact_approval:{id:revokeImpact.id,token:revokeImpact.token},assignment_id:instructor.grant.primary_id,expected_version:instructor.grant.version,reason:'Live role revoke'});
  await fail('attendance_get_v1',{session_id:assigned},'FORBIDDEN',instructor.u);
  await fail('attendance_close_v1',{session_id:assigned,expected_version:v.session_version},'FORBIDDEN',instructor.u);
  instructor.grant=await mut('role_assign_v1',{person_id:instructor.p,role:'instructor',scope:{center_id:center}});
 });
 await t.test('live center authority revocation rejects an old-session receipt replay',async()=>{
  const p=await preview({kind:'negative_limit',person_id:student.p,discipline_id:discipline,allowed_negative_credits:3}),k=key();
  await mut('reservation_impact_apply_v1',{preview:token(p.preview),accepted_reservation_ids:[]},k);
  await mut('center_manager_revoke_v1',{person_id:person,expected_version:1,reason:'No operational role from owner'});
  await asOrganizationManager(db,org,person,async()=>{
   await fail('reservation_impact_apply_v1',{preview:token(p.preview),accepted_reservation_ids:[]},'FORBIDDEN',owner,k);
  });
  await mut('center_manager_assign_v1',{person_id:person});
 });
});

test('Starter package ledger, paid daily journey and closure atomicity',async t=>{
 const {platform,owner,outsider,db,rows,contract,plan,features,account,org,center,scope,mut,fail,person,pay,discipline,linked,student,instructor,room,syncFixtureBookings,fixturePastSession,effective_at,publish,makeSession,book,get,token,preview}=await attendanceFixture(t);
 let sid,rid,impact;
 await t.test('package-backed closure and correction use the same entitlement ledger',async()=>{
  const p=await linked('package-student');
  const product=(await mut('product_publish_v1',{terms:{name:'Starter lesson · rights',kind:'credits',booking_mode:'flexible',credits:2,price_minor:'1000',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:discipline,usage_targets:['lesson']}]}})).primary_id;
  const pv=await must(owner,'sale_preview_v1',scope({person_id:p.p,product_version_id:product,start_date:'2026-01-01',end_date:new Date(Date.now()+30*86400000).toISOString().slice(0,10)}));
  const sale=(await mut('sale_apply_v1',{preview:token(pv)})).primary_id;
  const ses=(await makeSession()).primary_id,rv=(await mut('reservation_create_v1',{session_id:ses,person_id:p.p,source_sale_id:sale,mode:'flexible'})).primary_id;
  await fixturePastSession(ses);
  let v=await get(ses);await mut('attendance_mark_v1',{reservation_id:rv,expected_version:v.entries[0].version,result:'attended'});
  assert.equal((await rows('select state from core.entitlement_allocations where reservation_id=$1',[rv]))[0].state,'reserved');
  v=await get(ses);await mut('attendance_close_v1',{session_id:ses,expected_version:v.session_version});
  assert.equal((await rows('select state from core.entitlement_allocations where reservation_id=$1',[rv]))[0].state,'consumed');
  const correction=await must(owner,'attendance_correct_preview_v1',scope({session_id:ses,corrections:[{reservation_id:rv,result:'no_show'}],reason:'Package result correction'}));
  await mut('attendance_correct_apply_v1',{preview:token(correction)});
  assert.equal((await rows('select state from core.entitlement_allocations where reservation_id=$1',[rv]))[0].state,'released');
  await verifyAttendanceCorrectionScope({db,org,center,owner,account,person,student,target:p.p,sale,session:ses,reservation:rv,product,makeSession,book,scope,mut,fail,token});
 });
 await t.test('paid daily journey preserves money and rights through self-service races, closure and correction',async()=>{
  const learners=[await linked('daily-one'),await linked('daily-two')];
  const date=offset=>{const d=new Date();d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10);};
  const cls=(await mut('class_save_v1',{name:'Daily Starter class',discipline_id:discipline,external_open:true})).primary_id;
  const weekdays=[2,3,4].map(offset=>{const d=new Date(date(offset)+'T00:00:00Z');return d.getUTCDay()||7;});
  const program=await must(owner,'program_preview_v1',scope({class_id:cls,schedule:{room_id:room,weekdays,local_start:'22:00:00',duration_minutes:60,starts_on:date(2),ends_on:date(5),assignments:[{person_id:instructor.p,duty:'instructor'}],capacity:{total:1}}}));
  assert.deepEqual(program.blockers,[]);assert.equal(program.sessions.length,3);
  const programKey=key(),programBody={preview:token(program)};
  await mut('program_apply_v1',programBody,programKey);assert.equal((await mut('program_apply_v1',programBody,programKey)).replayed,true);
  const sessions=program.sessions.map(s=>s.session_id);
  const product=(await mut('product_publish_v1',{terms:{name:'Starter lesson · daily paid right',kind:'credits',booking_mode:'flexible',credits:1,price_minor:'1000',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:discipline,usage_targets:['lesson']}]}})).primary_id;
  const finance=async p=>{const view=await must(p.u,'finance_get_v1',scope({person_id:p.p,currency:'TRY',page:{}}));return {...view,movements:{items:view.movements.items,next_cursor:view.movements.next_cursor}};};
  const rights=async p=>(await must(p.u,'entitlements_get_v1',scope({person_id:p.p}))).find(e=>e.sale_id===p.sale);
  for(const p of learners){
   // Zero is this person's explicit limit, independent of the suite's two-credit default.
   const reason='Daily fixture uses purchased rights only',change={kind:'negative_limit',person_id:p.p,discipline_id:discipline,allowed_negative_credits:0};
   const impact=await must(owner,'reservation_impact_preview_v1',scope({change,reason}));
   assert.deepEqual(impact.affected,[]);
   const limits=await must(owner,'negative_limits_get_v1',scope({person_id:p.p,discipline_id:discipline}));
   await mut('negative_limit_set_v1',{person_id:p.p,discipline_id:discipline,allowed_negative_credits:0,reason,expected_version:limits.version,impact_approval:token(impact.preview),accepted_reservation_ids:[]});
   assert.equal((await must(owner,'negative_limits_get_v1',scope({person_id:p.p,discipline_id:discipline}))).effective_limit,0);
   const pv=await must(owner,'sale_preview_v1',scope({person_id:p.p,product_version_id:product,start_date:date(-90),end_date:date(14)}));
   p.sale=(await mut('sale_apply_v1',{preview:token(pv)})).primary_id;
   const debt=await finance(p);assert.equal(debt.debts.reduce((n,d)=>n+BigInt(d.remaining_minor),0n),1000n);
   const body={person_id:p.p,amount_minor:'1000',currency:'TRY',occurred_at:new Date().toISOString(),debt_ids:debt.debts.map(d=>d.id),payment:{method:'bank_transfer',reference:'SYNTHETIC DAILY COLLECTION'}},k=key();
   p.collection=(await mut('collection_record_v1',body,k)).primary_id;assert.equal((await mut('collection_record_v1',body,k)).replayed,true);
   p.paid=await finance(p);assert(p.paid.debts.every(d=>d.remaining_minor==='0'));assert.equal(p.paid.movements.items.filter(m=>m.id===p.collection).length,1);
   assert.deepEqual(p.paid.movements.items.find(m=>m.id===p.collection).payment,body.payment);
   assert.equal((await rights(p)).available,1);
  }
  const request=(p,session_id)=>({session_id,person_id:p.p,source_sale_id:p.sale,mode:'flexible'});
  const compete=await Promise.all(learners.map(p=>call(p.u,'reservation_create_v1',scope(request(p,sessions[0])),key())));
  assert.equal(compete.filter(r=>r.result.ok).length,1);assert.equal(compete.find(r=>!r.result.ok).result.error.code,'CAPACITY_FULL');
  const winner=learners[compete.findIndex(r=>r.result.ok)],loser=learners.find(p=>p!==winner),reservation=compete.find(r=>r.result.ok).result.data;
  const lastRight=await Promise.all(sessions.slice(1).map(s=>call(loser.u,'reservation_create_v1',scope(request(loser,s)),key())));
  assert.equal(lastRight.filter(r=>r.result.ok).length,1);assert.equal(lastRight.find(r=>!r.result.ok).result.error.code,'CREDIT_LIMIT_EXCEEDED');
  const otherReservation=lastRight.find(r=>r.result.ok).result.data,emptySession=sessions.slice(1)[lastRight.findIndex(r=>!r.result.ok)];
  for(const p of learners){const e=await rights(p);assert.equal(e.available,0);assert.equal(e.reserved,1);assert.equal(e.consumed,0);assert.equal(e.deficit,0);}
  await fail('reservation_create_v1',request(winner,emptySession),'CREDIT_LIMIT_EXCEEDED',winner.u);
  await fixturePastSession(sessions[0]);
  let v=await get(sessions[0]);await mut('attendance_mark_v1',{reservation_id:reservation.primary_id,expected_version:v.entries[0].version,result:'attended'},key(),instructor.u);
  assert.equal((await rights(winner)).reserved,1);assert.equal((await rights(winner)).consumed,0);
  v=await get(sessions[0]);const closeKey=key(),closeBody={session_id:sessions[0],expected_version:v.session_version};
  await mut('attendance_close_v1',closeBody,closeKey);assert.equal((await mut('attendance_close_v1',closeBody,closeKey)).replayed,true);
  let e=await rights(winner);assert.equal(e.reserved,0);assert.equal(e.consumed,1);assert.equal(e.available,0);
  const correction=await must(owner,'attendance_correct_preview_v1',scope({session_id:sessions[0],corrections:[{reservation_id:reservation.primary_id,result:'no_show'}],reason:'Daily attendance correction'}));
  const correctionKey=key(),correctionBody={preview:token(correction)};
  await mut('attendance_correct_apply_v1',correctionBody,correctionKey);assert.equal((await mut('attendance_correct_apply_v1',correctionBody,correctionKey)).replayed,true);
  e=await rights(winner);assert.equal(e.available,1);assert.equal(e.reserved,0);assert.equal(e.consumed,0);
  const cancelKey=key(),cancelBody={reservation_id:otherReservation.primary_id,expected_version:otherReservation.version,reason:'Student daily cancellation'};
  await mut('reservation_cancel_v1',cancelBody,cancelKey,loser.u);assert.equal((await mut('reservation_cancel_v1',cancelBody,cancelKey,loser.u)).replayed,true);
  assert.equal((await rights(loser)).available,1);assert.equal((await rights(loser)).reserved,0);
  for(const p of learners){assert.deepEqual(await finance(p),p.paid);assert.equal((await rights(p)).deficit,0);}
  assert.equal((await rows('select count(*)::int n from core.credit_deficits where org_id=$1 and person_id=any($2::uuid[])',[org,learners.map(p=>p.p)]))[0].n,0);
  assert.equal((await rows('select count(*)::int n from core.earnings where org_id=$1',[org]))[0].n,0);
 });
 await t.test('late closure failure rolls back rights, reservation, session, history and receipt',async()=>{
  const p=await linked('rollback-student'),p2=await linked('rollback-student-two'),ses=(await makeSession()).primary_id,rv=(await book(ses,p.p)).primary_id;await book(ses,p2.p);
  await fixturePastSession(ses);
  let v=await get(ses);for(const entry of v.entries)await mut('attendance_mark_v1',{reservation_id:entry.reservation_id,expected_version:entry.version,result:'attended'});v=await get(ses);
  await db.query('update core.attendance_entries set consumes_on_close=null,policy_snapshot=null where reservation_id=$1',[rv]);
  const snapshot=async()=>{const out={};for(const table of ['reservations','sessions','credit_deficits','attendance_entries','attendance_closures','operation_receipts','audit_events','outbox_jobs'])out[table]=await rows('select to_jsonb(q) v from core.'+table+' q where org_id=$1 order by id',[org]);out.history=await rows('select to_jsonb(q) v from private.lesson_deficit_movements q where org_id=$1 order by id',[org]);return out;};
  const before=await snapshot(),fn='lesson_fault_'+key().replaceAll('-','');
  await db.query('create function private.'+fn+"() returns trigger language plpgsql set search_path='' as $$begin raise exception using errcode='P0001',message='INTEGRITY_VIOLATION';end$$");
  await db.query('create trigger '+fn+" before insert on core.audit_events for each row when(new.org_id='"+org+"'::uuid and new.action='attendance_close_v1') execute function private."+fn+'()');
  try{await fail('attendance_close_v1',{session_id:ses,expected_version:v.session_version},'INTEGRITY_VIOLATION');assert.deepEqual(await snapshot(),before);}
  finally{await db.query('drop trigger '+fn+' on core.audit_events');await db.query('drop function private.'+fn+'()');}
  const results=await Promise.all([1,2].map(()=>call(owner,'attendance_close_v1',scope({session_id:ses,expected_version:v.session_version}),key())));
  assert.equal(results.filter(x=>x.result.ok).length,1);assert.equal(results.find(x=>!x.result.ok).result.error.code,'ATTENDANCE_CLOSED');
 });
 await t.test('Pro/Business closure requires explicit occurrence before any rights or financial write',async()=>{
  const p=await linked('paid-boundary-student'),ses=(await makeSession()).primary_id,rv=(await book(ses,p.p)).primary_id;
  await fixturePastSession(ses);
  let v=await get(ses);await mut('attendance_mark_v1',{reservation_id:rv,expected_version:v.entries[0].version,result:'attended'});v=await get(ses);
  const sub=(await rows('select id from core.saas_subscriptions where org_id=$1',[org]))[0].id,paid=key();
  await db.query("insert into core.saas_plan_versions(id,name,effective_at,price_minor,currency,period,limits,features) select $1,'pro',now(),price_minor,currency,period,limits,features||array['F20'] from core.saas_plan_versions where id=$2",[paid,plan]);
  await db.query('update core.saas_subscriptions set plan_version_id=$1 where id=$2',[paid,sub]);
  try{await fail('attendance_close_v1',{session_id:ses,expected_version:v.session_version},'VALIDATION_FAILED');assert.equal((await rows('select state from core.credit_deficits where reservation_id=$1',[rv]))[0].state,'reserved');assert.equal((await get(ses)).closure_state,'open');}
  finally{await db.query('update core.saas_subscriptions set plan_version_id=$1 where id=$2',[plan,sub]);}
 });

});

test('Starter policy impact, effective boundaries and sale snapshots',async t=>{
 const {platform,owner,outsider,db,rows,contract,plan,features,account,org,center,scope,mut,fail,person,pay,discipline,linked,student,instructor,room,syncFixtureBookings,fixturePastSession,effective_at,publish,makeSession,book,get,token,preview}=await attendanceFixture(t);
 let sid,rid,impact;
 await t.test('policy reduction requires manager impact approval and preserves confirmed rights',async()=>{
  const p=await linked('policy-student'),ses=(await makeSession()).primary_id,rv=(await book(ses,p.p)).primary_id;
  const change={kind:'policy',key:'negative_upper',value:{kind:'integer',value:0},effective_at:new Date().toISOString(),mandatory:false};
  await fail('policy_publish_v1',{center_id:null,...change,kind:undefined},'PREVIEW_STALE');
  const open=await must(owner,'reservation_impact_preview_v1',scope({center_id:null,change,reason:'Policy reduction approval'}));
  const newcomer=await linked('policy-newcomer');await book((await makeSession()).primary_id,newcomer.p);
  // A reservation that became affected after the preview was never approved.
  await fail('reservation_impact_apply_v1',{center_id:null,preview:token(open.preview),accepted_reservation_ids:open.affected.map(x=>x.reservation_id)},'PREVIEW_STALE');
  const pv=await must(owner,'reservation_impact_preview_v1',scope({center_id:null,change,reason:'Policy reduction approval'}));
  assert(pv.affected.some(x=>x.reservation_id===rv));
  const b={center_id:null,key:change.key,value:change.value,effective_at:change.effective_at,mandatory:false,impact_approval:token(pv.preview),accepted_reservation_ids:pv.affected.map(x=>x.reservation_id)};
  await mut('policy_publish_v1',b);
  await fixturePastSession(ses);
  const v=await get(ses);assert(v.entries[0].protected);await mut('attendance_mark_v1',{reservation_id:rv,expected_version:v.entries[0].version,result:'attended'});
  // No-op publication cannot create a new exemption for an independently blocked reservation.
  const noop=await must(owner,'reservation_impact_preview_v1',scope({center_id:null,change:{...change,effective_at:new Date().toISOString()},reason:'No change'}));
  // A student outside the affected list cannot invalidate the preview.
  await db.query('update core.people set version=version+1 where org_id=$1 and id=$2',[org,p.p]);
  assert.deepEqual(noop.affected,[]);await mut('reservation_impact_apply_v1',{center_id:null,preview:token(noop.preview),accepted_reservation_ids:[]});
  await publish('negative_upper',{kind:'integer',value:10});
 });
 await t.test('reasoned block is a draft; close releases according to configured blocked policy',async()=>{
  await publish('participation_block_credit',{kind:'blocked_credit',effect:'release'});
  // Independent debt fixture. No historical start balance is inferred.
  const p=await linked('blocked-student'),ses=(await makeSession()).primary_id,rv=(await book(ses,p.p)).primary_id;
  const debtChange={kind:'policy',key:'debt_participation',value:{kind:'boolean',value:true},effective_at:new Date().toISOString(),mandatory:false};
  const approval=await must(owner,'reservation_impact_preview_v1',scope({center_id:null,change:debtChange,reason:'Explicit debt participation impact'}));
  await mut('reservation_impact_apply_v1',{center_id:null,preview:token(approval.preview),accepted_reservation_ids:approval.affected.map(x=>x.reservation_id)});

  await db.query("insert into core.debts(id,org_id,center_id,person_id,amount_minor,currency,due_at,state) values($1,$2,$3,$4,100,'TRY',now(),'open')",[key(),org,center,p.p]);
  // Re-publishing true is not a cause of the debt and must not waive it.
  await publish('debt_participation',{kind:'boolean',value:true});
  let v=await get(ses);await fail('attendance_mark_v1',{reservation_id:rv,expected_version:v.entries[0].version,result:'attended'},'FORBIDDEN');
  await mut('attendance_block_v1',{reservation_id:rv,expected_version:v.entries[0].version,reason:'debt_policy'});
  assert.equal((await rows('select state from core.credit_deficits where reservation_id=$1',[rv]))[0].state,'reserved');
  await fixturePastSession(ses);
  v=await get(ses);await mut('attendance_close_v1',{session_id:ses,expected_version:v.session_version});
  assert.equal((await rows('select state from core.credit_deficits where reservation_id=$1',[rv]))[0].state,'released');
 });

 await t.test('future-effective policy honors actual booking evidence across the UTC activation boundary',async()=>{
  await publish('negative_upper',{kind:'integer',value:10});
  try{
  const p=await linked('future-policy-student');
  // Schedule through the API without racing its own HTTP setup. Advance only
  // this fixture's activation after the real booking; never invent its evidence.
  const [{scheduled}]=await rows("select clock_timestamp()+interval '1 day' as scheduled");
  const change={kind:'policy',key:'negative_upper',value:{kind:'integer',value:0},effective_at:scheduled.toISOString(),mandatory:false};
  const pv=await must(owner,'reservation_impact_preview_v1',scope({center_id:null,change,reason:'Future UTC boundary'}));
  const policy=await mut('reservation_impact_apply_v1',{center_id:null,preview:token(pv.preview),accepted_reservation_ids:pv.affected.map(x=>x.reservation_id)});
  const ses=(await makeSession()).primary_id,rv=(await book(ses,p.p)).primary_id;
  const [before]=await rows("select r.booking_obligation, p.created_at<=(r.booking_obligation->>'captured_at')::timestamptz and (r.booking_obligation->>'captured_at')::timestamptz<p.effective_at and p.effective_at>clock_timestamp() and r.booking_obligation#>>'{policies,negative_upper}' is distinct from p.id::text as ordered from core.reservations r join core.policy_versions p on p.org_id=r.org_id where r.org_id=$1 and r.id=$2 and p.id=$3",[org,rv,policy.primary_id]);
  assert.equal(before.ordered,true);assert(before.booking_obligation);
  const activated=await rows("update core.policy_versions set effective_at=clock_timestamp() where org_id=$1 and id=$2 returning id",[org,policy.primary_id]);
  assert.equal(activated.length,1);assert.equal(activated[0].id,policy.primary_id);
  const [after]=await rows("select r.booking_obligation, p.created_at<=(r.booking_obligation->>'captured_at')::timestamptz and (r.booking_obligation->>'captured_at')::timestamptz<p.effective_at and p.effective_at<=clock_timestamp() as ordered, (select count(*)::int from private.reservation_protections x where x.org_id=r.org_id and x.reservation_id=r.id) as explicit_protections from core.reservations r join core.policy_versions p on p.org_id=r.org_id where r.org_id=$1 and r.id=$2 and p.id=$3",[org,rv,policy.primary_id]);
  assert.equal(after.ordered,true);assert.deepEqual(after.booking_obligation,before.booking_obligation);assert.equal(after.explicit_protections,0);
  const limits=await must(owner,'negative_limits_get_v1',scope({person_id:p.p,discipline_id:discipline}));assert.equal(limits.effective_limit,0);
  const v=await get(ses);assert(v.entries[0].protected);
  await mut('attendance_mark_v1',{reservation_id:rv,expected_version:v.entries[0].version,result:'attended'});
  await fail('reservation_create_v1',{session_id:(await makeSession()).primary_id,person_id:p.p,mode:'flexible'},'CREDIT_LIMIT_EXCEEDED');
  }finally{await publish('negative_upper',{kind:'integer',value:10});}
 });
 await t.test('a second adverse restriction still requires exact approval of already protected reservations',async()=>{
  await publish('negative_upper',{kind:'integer',value:10});
  try{
  const p=await linked('successive-limits');
  const own=await preview({kind:'negative_limit',person_id:p.p,discipline_id:discipline,allowed_negative_credits:5});
  await mut('reservation_impact_apply_v1',{preview:token(own.preview),accepted_reservation_ids:[]});
  const rs=[];for(let i=0;i<3;i++)rs.push((await book((await makeSession()).primary_id,p.p)).primary_id);
  const change={kind:'policy',key:'negative_upper',value:{kind:'integer',value:2},effective_at:new Date().toISOString(),mandatory:false};
  const pv=await must(owner,'reservation_impact_preview_v1',scope({center_id:null,change,reason:'First restriction'}));
  assert(rs.every(id=>pv.affected.some(x=>x.reservation_id===id)));await mut('reservation_impact_apply_v1',{center_id:null,preview:token(pv.preview),accepted_reservation_ids:pv.affected.map(x=>x.reservation_id)});
  const next={...change,value:{kind:'integer',value:1},effective_at:new Date().toISOString()};
  await fail('policy_publish_v1',{center_id:null,key:next.key,value:next.value,effective_at:next.effective_at,mandatory:false},'PREVIEW_STALE');
  const pv2=await must(owner,'reservation_impact_preview_v1',scope({center_id:null,change:next,reason:'Second restriction'}));
  assert(rs.every(id=>pv2.affected.some(x=>x.reservation_id===id)));await mut('reservation_impact_apply_v1',{center_id:null,preview:token(pv2.preview),accepted_reservation_ids:pv2.affected.map(x=>x.reservation_id)});
  }finally{await publish('negative_upper',{kind:'integer',value:10});}
 });

 await t.test('blocked credit effect is frozen at actual sale; later policy cannot reprice it',async()=>{
  await publish('negative_upper',{kind:'integer',value:10});
  await publish('participation_block_credit',{kind:'blocked_credit',effect:'release'});
  const p=await linked('sale-blocked-policy');
  const product=(await mut('product_publish_v1',{terms:{name:'Starter lesson · blocked credits',kind:'credits',booking_mode:'flexible',credits:2,price_minor:'1000',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:discipline,usage_targets:['lesson']}]}})).primary_id;
  const pv=await must(owner,'sale_preview_v1',scope({person_id:p.p,product_version_id:product,start_date:'2026-01-01',end_date:new Date(Date.now()+30*86400000).toISOString().slice(0,10)}));
  const sale=(await mut('sale_apply_v1',{preview:token(pv)})).primary_id;
  assert.deepEqual((await rows('select participation_block_policy_snapshot v from core.sales where id=$1',[sale]))[0].v,{kind:'blocked_credit',effect:'release'});
  const ses=(await makeSession()).primary_id,rv=(await mut('reservation_create_v1',{session_id:ses,person_id:p.p,source_sale_id:sale,mode:'flexible'})).primary_id;
  await publish('participation_block_credit',{kind:'blocked_credit',effect:'consume'});
  let v=await get(ses);await mut('attendance_block_v1',{reservation_id:rv,expected_version:v.entries[0].version,reason:'debt_policy'});
  await fixturePastSession(ses);
  v=await get(ses);await mut('attendance_close_v1',{session_id:ses,expected_version:v.session_version});
  assert.equal((await rows('select state from core.entitlement_allocations where reservation_id=$1',[rv]))[0].state,'released');
 });
});

test('W1-BE-49 live attendance policy and independent review of one closure revision',async t=>{
 const {owner,student,instructor,db,org,scope,mut,fail,publish,makeSession,fixturePastSession}=await attendanceFixture(t);
 const session_id=(await makeSession({assignments:[{person_id:instructor.p,duty:'instructor'}]})).primary_id;
 const read=(actor=owner)=>must(actor,'attendance_get_v1',scope({session_id,include_correction_requests:true}));
 assert.equal((await read()).attendance_window,null);
 await publish('attendance_window',{kind:'attendance_window',opens_minutes_before:0,closes_minutes_after:0});
 const view=await read();
 assert(Date.parse(view.attendance_window.closes_at)>Date.parse(view.attendance_window.opens_at));
 await fail('attendance_start_v1',{session_id,expected_version:view.session_version,reason:'Too early',actual_started_at:new Date().toISOString()},'INVALID_STATE_TRANSITION');
 await fixturePastSession(session_id);
 const closed=await mut('attendance_close_v1',{session_id,expected_version:(await read()).session_version});
 const closure=(await read()).revision;
 const r={session_id,closure_revision:closure,reason:'Synthetic correction request'},k=key();
 await fail('attendance_correction_request_v1',r,'FORBIDDEN',student.u);
 await fail('attendance_correction_request_v1',{...r,closure_revision:closure+1},'VERSION_CONFLICT',instructor.u);
 const ack=await mut('attendance_correction_request_v1',r,k,instructor.u);
 assert.equal((await mut('attendance_correction_request_v1',r,k,instructor.u)).primary_id,ack.primary_id);
 await fail('attendance_correction_request_v1',r,'OPEN_OPERATIONS_EXIST',instructor.u);
 const [queued]=(await read()).correction_requests;
 assert.equal(queued.state,'pending');assert.equal(queued.id,ack.primary_id);
 const review={session_id,correction_request_id:ack.primary_id,expected_version:queued.version,decision:'accepted'};
 await fail('attendance_correction_request_v1',review,'FORBIDDEN',instructor.u);
 await mut('attendance_correction_request_v1',review);
 const result=await read(instructor.u);
 assert.equal(result.correction_requests[0].state,'accepted');
 assert.equal(result.revision,closure);
 assert.equal(result.session_version,closed.version);
 await db.query("update core.role_assignments set state='inactive' where org_id=$1 and person_id=$2 and role='instructor'",[org,instructor.p]);
 await fail('attendance_correction_request_v1',r,'FORBIDDEN',instructor.u,k);
});

test('Atomic draft rows retain live session, row, role and deadline checks',async t=>{
 const {db,org,owner,outsider,scope,mut,fail,student,instructor,linked,publish,makeSession,fixturePastSession,book,get,discipline}=await attendanceFixture(t);
 await publish('negative_default',{kind:'integer',value:5});
 const limits=()=>mut('negative_limits_get_v1',{person_id:student.p,discipline_id:discipline});
 assert.equal((await limits()).default_limit,5);assert.equal((await limits()).effective_limit,2);
 await publish('negative_upper',{kind:'integer',value:5});assert.equal((await limits()).effective_limit,5);
 const second=await linked('batch-second'),session_id=(await makeSession({assignments:[{person_id:instructor.p,duty:'instructor'}]})).primary_id;
 const other=(await makeSession()).primary_id;
 const one=(await book(session_id)).primary_id,two=(await book(session_id,second.p)).primary_id,wrong=(await book(other)).primary_id;
 await publish('attendance_window',{kind:'attendance_window',opens_minutes_before:10080,closes_minutes_after:60});
 const read=()=>get(session_id),initial=await read();
 assert.deepEqual(initial.missing_reservation_ids,[one,two].sort());assert(initial.attendance_window.closes_at);
 const entries=initial.entries.map(e=>({reservation_id:e.reservation_id,expected_version:e.version,result:'attended'}));
 const cmd={session_id,expected_version:initial.session_version,entries},k=key();
 await fail('attendance_mark_v1',cmd,'NOT_FOUND',outsider);
 await fail('attendance_mark_v1',cmd,'FORBIDDEN',student.u);
 await fail('attendance_mark_v1',{...cmd,entries:[entries[0],{...entries[1],expected_version:999}]},'VERSION_CONFLICT');
 await fail('attendance_mark_v1',{...cmd,entries:[entries[0],{...entries[1],reservation_id:wrong}]},'NOT_FOUND');
 await fail('attendance_mark_v1',{...cmd,entries:[entries[0],{...entries[1],result:'blocked',reason:'debt_policy'}]},'FORBIDDEN',instructor.u);
 assert.deepEqual((await read()).entries,initial.entries);
 assert.equal((await read()).session_version,initial.session_version);
 const updated=await mut('attendance_mark_v1',cmd,k,instructor.u);
 assert.equal(updated.primary_id,session_id);assert.equal(updated.related.length,2);
 assert.equal(updated.version,initial.session_version+entries.length);
 assert.deepEqual(updated.related,[one,two].sort().map(id=>({type:'reservations',id})));
 for(const row of (await read()).entries){
  assert.equal(row.version,entries.find(e=>e.reservation_id===row.reservation_id).expected_version+1);
 }
 assert.equal((await mut('attendance_mark_v1',cmd,k,instructor.u)).replayed,true);
 assert.deepEqual((await read()).missing_reservation_ids,[]);assert.equal((await read()).closure_state,'open');
 await db.query("update core.role_assignments set state='inactive' where org_id=$1 and person_id=$2 and role='instructor'",[org,instructor.p]);
 await fail('attendance_mark_v1',cmd,'FORBIDDEN',instructor.u,k);
 await publish('attendance_window',{kind:'attendance_window',opens_minutes_before:0,closes_minutes_after:0});
 const remaining=await get(other),row=remaining.entries[0];
 await fail('attendance_mark_v1',{session_id:other,expected_version:remaining.session_version,entries:[{reservation_id:wrong,expected_version:row.version,result:'attended'}]},'INVALID_STATE_TRANSITION',owner);
 assert.deepEqual((await get(other)).missing_reservation_ids,[wrong]);
 await fixturePastSession(other);
 await fail('attendance_close_v1',{session_id:other,expected_version:(await get(other)).session_version},'ATTENDANCE_INCOMPLETE');
 await fixturePastSession(session_id);
 await mut('attendance_close_v1',{session_id,expected_version:(await read()).session_version});
 assert.equal((await read()).closure_state,'closed');
});

test('Batch attendance isolates centers and organizations and commits one concurrent draft',async t=>{
 const f=await attendanceFixture(t),foreign=await attendanceFixture(t);
 const sid=(await f.makeSession()).primary_id,second=await f.linked('batch-peer');
 await f.book(sid);await f.book(sid,second.p);
 const externalSession=(await foreign.makeSession()).primary_id;
 const externalRow=(await foreign.book(externalSession)).primary_id;
 // Give this synthetic organization two accessible centers so a plan limit cannot cause the denial.
 const business=await fixturePlatform();
 await f.db.query(`update core.saas_plan_versions p set name=b.name,limits=b.limits,features=b.features
  from core.saas_plan_versions b where p.id=$1 and b.id=$2`,[f.plan,business.plan]);
 const adjacent=(await must(f.owner,'center_create_v1',{org_id:f.org,name:'Adjacent',timezone:'UTC'},key())).primary_id;
 await must(f.owner,'center_manager_assign_v1',{org_id:f.org,center_id:adjacent,person_id:f.person},key());
 await must(f.owner,'center_discipline_set_v1',{org_id:f.org,center_id:adjacent,discipline_id:f.discipline,state:'active'},key());
 const adjacentSession=key(),adjacentRow=key();
 await f.db.query(`insert into core.sessions(id,org_id,center_id,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state)
  select $1,org_id,$2,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state from core.sessions where id=$3`,[adjacentSession,adjacent,sid]);
 await f.db.query(`insert into core.reservations(id,org_id,center_id,session_id,person_id,mode,state,policy_version_id)
  select $1,org_id,$2,$3,person_id,mode,state,policy_version_id from core.reservations where session_id=$4 and person_id=$5`,[adjacentRow,adjacent,adjacentSession,sid,f.student.p]);
 const initial=await f.get(sid);
 const entries=initial.entries.map(e=>({reservation_id:e.reservation_id,expected_version:e.version,result:'attended'}))
  .sort((a,b)=>a.reservation_id.localeCompare(b.reservation_id));
 const command={session_id:sid,expected_version:initial.session_version,entries:entries.toReversed()};
 const recorded=async()=>(await f.rows(`select
  (select count(*)::int from core.attendance_entries where org_id=$1) drafts,
  (select count(*)::int from core.operation_receipts where org_id=$1 and operation='attendance_mark_v1') receipts,
  (select count(*)::int from core.audit_events where org_id=$1 and action='attendance_mark_v1') audits`,[f.org]))[0];
 const before=await recorded();
 await f.fail('attendance_mark_v1',{...command,center_id:adjacent},'NOT_FOUND');
 for(const id of [adjacentRow,externalRow]){
  await f.fail('attendance_mark_v1',{...command,entries:[entries[0],{...entries[1],reservation_id:id}]},'NOT_FOUND');
 }
 await f.fail('attendance_mark_v1',{...command,entries:[{...entries[1],expected_version:entries[1].expected_version+1},entries[0]]},'VERSION_CONFLICT');
 assert.deepEqual(await recorded(),before);
 assert.deepEqual(await f.get(sid),initial);
 await f.db.query('begin');
 try{
  await f.db.query("set local track_functions='all'");
  await f.db.query("set local request.jwt.claim.role='service_role'");
  const request={client_api_version:1,request_id:key(),operation_key:key(),...f.scope(command)};
  const [rpc]=await f.rows('select api_v1.attendance_mark_v1($1,$2,$3,$4,null) result',
   [request,f.owner.id,f.owner.session_id,Array.from({length:64},key)]);
  assert.equal(rpc.result.ok,true,JSON.stringify(rpc.result.error));
  const [writes]=await f.rows(`select
   (select calls::int from pg_stat_xact_user_functions
    where funcid='private.lesson_dispatch(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure) dispatches,
   (select n_tup_upd::int from pg_stat_xact_user_tables where relid='core.sessions'::regclass) sessions,
   (select n_tup_upd::int from pg_stat_xact_user_tables where relid='core.reservations'::regclass) reservations`);
  assert.deepEqual(writes,{dispatches:1,sessions:1,reservations:2});
 }finally{await f.db.query('rollback');}
 const attempts=await Promise.all([key(),key()].map(k=>call(f.owner,'attendance_mark_v1',f.scope(command),k)));
 assert.deepEqual(attempts.filter(a=>!a.result.ok).map(a=>a.result.error.code),['VERSION_CONFLICT']);
 const winners=attempts.filter(a=>a.result.ok);
 assert.equal(winners.length,1);
 const result=winners[0].result.data;
 assert.equal(result.version,initial.session_version+2);
 assert.deepEqual(result.related,entries.map(e=>({type:'reservations',id:e.reservation_id})));
 assert.deepEqual(await recorded(),{drafts:before.drafts+2,receipts:before.receipts+1,audits:before.audits+1});
 assert.deepEqual((await foreign.get(externalSession)).missing_reservation_ids,[externalRow]);
 const adjacentView=await must(f.owner,'attendance_get_v1',{org_id:f.org,center_id:adjacent,session_id:adjacentSession});
 assert.deepEqual(adjacentView.missing_reservation_ids,[adjacentRow]);
});

test('Mixed attendance drafts require each blocked reason and available resources for ordinary rows',async t=>{
 const f=await attendanceFixture(t);
 await f.publish('debt_participation',{kind:'boolean',value:true});
 const sid=(await f.makeSession()).primary_id,peer=await f.linked('mixed-draft');
 const regular=(await f.book(sid)).primary_id,blocked=(await f.book(sid,peer.p)).primary_id;
 await f.db.query(`insert into core.debts(id,org_id,center_id,person_id,amount_minor,currency,due_at,state)
  values($1,$2,$3,$4,100,'TRY',now(),'open')`,[key(),f.org,f.center,peer.p]);
 const initial=await f.get(sid);
 const row=(id,result)=>({reservation_id:id,expected_version:initial.entries.find(e=>e.reservation_id===id).version,result});
 const ordinary=row(regular,'attended'),denied={...row(blocked,'blocked'),reason:'debt_policy'};
 const cmd=entries=>({session_id:sid,expected_version:initial.session_version,entries});
 await f.fail('attendance_mark_v1',cmd([ordinary,row(blocked,'attended')]),'FORBIDDEN');
 await f.fail('attendance_mark_v1',cmd([ordinary,{...denied,reason:'credit_limit_exceeded'}]),'FORBIDDEN');
 await f.fail('attendance_mark_v1',cmd([ordinary,denied]),'FORBIDDEN',f.instructor.u);
 const conflict=key();
 await f.db.query(`insert into core.availability_exceptions(id,org_id,center_id,resource_kind,resource_id,starts_at,ends_at,reason)
  select $1,org_id,center_id,'room',$2,starts_at,ends_at,'Synthetic room closure' from core.sessions where id=$3`,[conflict,f.room,sid]);
 await f.fail('attendance_mark_v1',cmd([denied,ordinary]),'RESOURCE_CONFLICT');
 assert.deepEqual(await f.get(sid),initial);
 const blockedOnly=await f.mut('attendance_mark_v1',cmd([denied]));
 assert.equal(blockedOnly.version,initial.session_version+1);
 await f.db.query('delete from core.availability_exceptions where org_id=$1 and id=$2',[f.org,conflict]);
 const mixed=await f.mut('attendance_mark_v1',{session_id:sid,expected_version:blockedOnly.version,
  entries:[ordinary,{...denied,expected_version:denied.expected_version+1}]});
 assert.equal(mixed.version,blockedOnly.version+2);
 const final=await f.get(sid);
 assert.equal(final.entries.find(e=>e.reservation_id===regular).result,'attended');
 assert.equal(final.entries.find(e=>e.reservation_id===blocked).blocked_reason,'debt_policy');
 assert.equal(final.closure_state,'open');
});

test('Session-scoped attendance transactions',async t=>{
 await attendanceLockAcceptance(t,await attendanceFixture(t));
});
