import test from 'node:test';import assert from 'node:assert/strict';
import {segmentFixture} from './crm-lifecycle-fixture.mjs';import {newUuidV7 as id} from '../scripts/uuid.mjs';
import {asOrganizationManager} from './api-client.mjs';
import * as validators from '../supabase/functions/backend-v1/validators.js';

// XREQ-089 items 10-12 / WF16: segment list row summary, package/debt/reservation/kind
// conditions with one shared evaluator, and a read-only preview for an unsaved definition.
const day=86400000;
// Organization scope requests carry no request center.
const body=(key,page={})=>({...(key.scope.kind==='organization'?{center_id:null}:{}),operation:'segment_save_v1',selector:{operation:'segment_save_v1',key},page});
const read=(f,key,page)=>f.api('management_state_get_v1',body(key,page));
const refused=(f,key,code,page)=>f.denied('management_state_get_v1',body(key,page),code);
const preview=(f,definition,center=f.center,scope=f.configScope)=>read(f,{scope,discovery:'preview',execution_center_id:center,definition});
const listRow=async(f,segment,scope=f.configScope,extra={})=>(await read(f,{scope,...extra})).items.find(x=>x.entity.id===segment);
const matched=async(f,definition)=>(await preview(f,definition)).items.map(x=>x.segment_match.person_id).sort();

test('XREQ-089 segment deletion checks scope, version and live references and retains the row',async t=>{
 const f=await segmentFixture(t),{db,api,denied,managed,configScope,segment,createAutomation,definition}=f;
 const segmentRow=await listRow(f,segment);
 const command={scope:configScope,segment_id:segment,expected_version:segmentRow.versions[0].version,
  name:segmentRow.current.values.name,definition:segmentRow.current.values.definition,delete:true};
 await denied('segment_save_v1',{...command,expected_version:command.expected_version+1},'VERSION_CONFLICT');
 await denied('segment_save_v1',{...command,name:'Changed at confirmation'},'VALIDATION_FAILED');
 await denied('segment_save_v1',{...command,center_id:null,scope:{kind:'organization'}},'NOT_FOUND');
 const automation=await createAutomation('References segment before delete');
 const row=(await managed('automation_save_v1',{scope:configScope,automation_id:automation})).items[0];
 const auto={scope:configScope,automation_id:automation,expected_version:row.versions[0].version,definition:row.current.values.definition};
 const disabled=await api('automation_save_v1',{...auto,definition:{...auto.definition,enabled:false}});
 await denied('segment_save_v1',command,'INVALID_STATE_TRANSITION');
 assert.equal((await listRow(f,segment)).versions[0].version,command.expected_version);
 await api('automation_save_v1',{...auto,expected_version:disabled.version,definition:{...auto.definition,enabled:false},delete:true});

 const operationKey=id();
 const result=await api('segment_save_v1',command,operationKey);
 assert.equal(result.version,command.expected_version+1);
 assert.equal((await api('segment_save_v1',command,operationKey)).replayed,true);
 assert.equal(await listRow(f,segment),undefined);
 assert.equal(await listRow(f,segment,configScope,{segment_id:segment}),undefined);
 await refused(f,{scope:configScope,segment_id:segment,discovery:'matches',execution_center_id:f.center},'NOT_FOUND');
 await refused(f,{scope:configScope,segment_id:segment,discovery:'automations'},'NOT_FOUND');
 await denied('segment_save_v1',{...command,expected_version:result.version},'NOT_FOUND');
 await denied('segment_save_v1',{scope:configScope,segment_id:segment,expected_version:result.version,name:'Cannot reopen',definition},'NOT_FOUND');
 await denied('automation_save_v1',{scope:configScope,definition:auto.definition},'NOT_FOUND');
 assert.deepEqual((await db.query('select state,version::int from core.segments where id=$1',[segment])).rows,[{state:'deleted',version:result.version}]);
 assert.equal((await db.query('select segment_id from core.automations where id=$1',[automation])).rows[0].segment_id,segment);
});

test('XREQ-089 segment list rows carry live match count and using automations',async t=>{
 const f=await segmentFixture(t),{db,org,center,api,denied,managed,configScope,segment,createAutomation}=f;
 const fresh=await listRow(f,segment);
 assert.deepEqual(fresh.current.values.list_summary,{execution_center_id:center,matched_count:1,using_automations:0,automations:[]});
 const names=['Uses segment 1','Uses segment 2','Uses segment 3','Uses segment 4'],ids=[];
 for(const name of names)ids.push(await createAutomation(name));
 const summary=(await listRow(f,segment)).current.values.list_summary;
 assert.equal(summary.matched_count,1);assert.equal(summary.using_automations,4);
 assert.deepEqual(summary.automations,ids.slice(0,3).map((automation_id,i)=>({automation_id,name:names[i],enabled:true})),'first three by creation order');
 // A deleted automation no longer counts or appears.
 const first=(await managed('automation_save_v1',{scope:configScope,automation_id:ids[0]})).items[0];
 await api('automation_save_v1',{scope:configScope,automation_id:ids[0],expected_version:first.versions[0].version,definition:first.current.values.definition,delete:true});
 const after=(await listRow(f,segment)).current.values.list_summary;
 assert.equal(after.using_automations,3);assert.deepEqual(after.automations.map(x=>x.automation_id),ids.slice(1));
 // The detail row of the same segment carries the same summary.
 assert.deepEqual((await managed('segment_save_v1',{scope:configScope,segment_id:segment})).items[0].current.values.list_summary,after);
 // Center scope only summarises its own center.
 await refused(f,{scope:configScope,execution_center_id:id()},'VALIDATION_FAILED');
 // Organization segments need an explicit execution center for a count.
 const orgScope={kind:'organization'};
 const orgSegment=(await api('segment_save_v1',{center_id:null,name:'Organization eligible',scope:orgScope,definition:f.definition})).primary_id;
 assert.deepEqual((await listRow(f,orgSegment,orgScope)).current.values.list_summary,{execution_center_id:null,matched_count:null,using_automations:0,automations:[]});
 assert.equal((await listRow(f,orgSegment,orgScope,{execution_center_id:center})).current.values.list_summary.matched_count,1);
 await refused(f,{scope:orgScope,execution_center_id:id()},'NOT_FOUND');
 // An inactive segment still lists, but its count is not computed.
 await db.query("update core.segments set state='inactive' where org_id=$1 and id=$2",[org,orgSegment]);
 assert.equal((await listRow(f,orgSegment,orgScope,{execution_center_id:center})).current.values.list_summary.matched_count,null);
 // Without the center manager role the explicit center is refused and the implicit count stays empty.
 await db.query("update core.role_assignments set state='inactive' where org_id=$1 and role='center_manager' and scope_center_id=$2",[org,center]);
 await asOrganizationManager(db,org,f.ownerPerson,async()=>{
  await refused(f,{scope:orgScope,execution_center_id:center},'FORBIDDEN');
  assert.equal((await listRow(f,orgSegment,orgScope)).current.values.list_summary.matched_count,null);
 });
});

test('XREQ-089 package days, open debt, upcoming reservation and entitlement kind conditions',async t=>{
 const f=await segmentFixture(t),{db,org,center,api,configScope,segment,target,excluded,definition}=f;
 const product=async kind=>{const p=id(),v=id();
  await db.query("insert into core.products(id,org_id,center_id,name,state) values($1,$2,$3,$4,'active')",[p,org,center,'Synthetic '+kind+' package']);
  await db.query("insert into core.product_versions(id,org_id,center_id,product_id,kind,booking_mode,credits,price_minor,currency,refund_method,freeze_terms,effective_at,published_name) values($1,$2,$3,$4,$5,'flexible',$6,100,'TRY','none',$7,now(),$8)",[v,org,center,p,kind,kind==='credits'?5:null,{enabled:false,extends_validity:false},'Synthetic '+kind+' package']);return v;};
 const sell=async(person,version,days,{state='active',startsIn=0,account='active'}={})=>{const s=id(),from=new Date(Date.now()+startsIn*day),until=new Date(Date.now()+days*day);
  await db.query("insert into core.sales(id,org_id,center_id,person_id,product_version_id,net_minor,currency,valid_from,valid_until,state,terms_hash,start_date,end_date,timezone,paid_days) values($1,$2,$3,$4,$5,100,'TRY',$6,$7,$8,$9,$10::date,$11::date,'UTC',30)",[s,org,center,person,version,from,until,state,id().replaceAll('-','').padEnd(64,'0'),from.toISOString().slice(0,10),until.toISOString().slice(0,10)]);
  await db.query("insert into core.entitlement_accounts(id,org_id,sale_id,person_id,state,balance_version) values($1,$2,$3,$4,$5,1)",[id(),org,s,person,account]);return s;};
 const credits=await product('credits'),timed=await product('timed');
 const before={all:[{field:'entitlement_days_left',operator:'is_null'}]};
 assert.deepEqual(await matched(f,before),[excluded,target].sort(),'no active package means no days left');
 await sell(target,credits,10);await sell(excluded,timed,100);
 // Only sales that are current now count: not expired, already started, with an active entitlement account.
 await sell(target,timed,3,{state:'expired'});await sell(target,timed,5,{account:'closed'});
 await sell(excluded,credits,40,{startsIn:7});
 assert.deepEqual(await matched(f,before),[]);
 assert.deepEqual(await matched(f,{all:[{field:'entitlement_days_left',operator:'lte',value:10}]}),[target]);
 assert.deepEqual(await matched(f,{all:[{field:'entitlement_days_left',operator:'eq',value:10}]}),[target],'partial days count up');
 assert.deepEqual(await matched(f,{all:[{field:'entitlement_days_left',operator:'gt',value:30}]}),[excluded]);
 assert.deepEqual(await matched(f,{all:[{field:'entitlement_kind',operator:'eq',value:'credits'}]}),[target]);
 assert.deepEqual(await matched(f,{all:[{field:'entitlement_kind',operator:'eq',value:'timed'}]}),[excluded],'expired, closed or future sales do not count');
 assert.deepEqual(await matched(f,{all:[{field:'entitlement_kind',operator:'neq',value:'timed'}]}),[target]);
 assert.deepEqual(await matched(f,{all:[{field:'entitlement_kind',operator:'in',value:['credits','timed']}]}),[excluded,target].sort());
 assert.deepEqual(await matched(f,{all:[{field:'entitlement_kind',operator:'is_null'}]}),[]);
 assert.deepEqual(await matched(f,{all:[{field:'has_open_debt',operator:'eq',value:true}]}),[]);
 const debt=id();await db.query("insert into core.debts(id,org_id,center_id,person_id,amount_minor,currency,due_at,state) values($1,$2,$3,$4,250,'TRY',now(),'open')",[debt,org,center,excluded]);
 assert.deepEqual(await matched(f,{all:[{field:'has_open_debt',operator:'eq',value:true}]}),[excluded]);
 assert.deepEqual(await matched(f,{all:[{field:'has_open_debt',operator:'neq',value:true}]}),[target]);
 // A merged identity's debt belongs to the surviving person.
 const alias=await f.person('Synthetic merged alias');
 await db.query("insert into core.debts(id,org_id,center_id,person_id,amount_minor,currency,due_at,state) values($1,$2,$3,$4,90,'TRY',now(),'open')",[id(),org,center,alias]);
 assert.deepEqual(await matched(f,{all:[{field:'has_open_debt',operator:'eq',value:true}]}),[excluded]);
 await db.query("update core.people set merged_into_id=$2,state='merged' where org_id=$1 and id=$3",[org,target,alias]);
 assert.deepEqual(await matched(f,{all:[{field:'has_open_debt',operator:'eq',value:true}]}),[excluded,target].sort());
 await db.query("update core.people set merged_into_id=null,state='active' where org_id=$1 and id=$2",[org,alias]);
 assert.deepEqual(await matched(f,{all:[{field:'has_upcoming_reservation',operator:'eq',value:false}]}),[excluded,target].sort());
 const discipline=id(),policy=id(),upcoming=id(),past=id(),at=Date.now()+2*day;
 await db.query("insert into core.disciplines(id,org_id,name,state) values($1,$2,'Synthetic discipline','active')",[discipline,org]);
 await db.query("insert into core.center_disciplines(id,org_id,center_id,discipline_id,state) values($1,$2,$3,$4,'active')",[id(),org,center,discipline]);
 await db.query("insert into core.policy_versions(id,org_id,scope_center_id,key,effective_at,mandatory,value) values($1,$2,$3,'student_cancel_group',now(),false,$4)",[policy,org,center,{kind:'cancellation',terms:{cutoff_minutes:0,before_cutoff:'release',after_cutoff:'release',no_show:'consume'}}]);
 for(const [session,start,state] of [[upcoming,at,'planned'],[past,Date.now()-2*day,'planned']])
  await db.query("insert into core.sessions(id,org_id,center_id,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state) values($1,$2,$3,$4,'group',$5,$6,2,2,$7,'open')",[session,org,center,discipline,new Date(start),new Date(start+1800000),state]);
 await db.query("insert into core.reservations(id,org_id,center_id,session_id,person_id,mode,state,policy_version_id) values($1,$2,$3,$4,$5,'flexible','active',$6)",[id(),org,center,past,excluded,policy]);
 assert.deepEqual(await matched(f,{all:[{field:'has_upcoming_reservation',operator:'eq',value:true}]}),[],'a past session is not upcoming');
 const reservation=id();await db.query("insert into core.reservations(id,org_id,center_id,session_id,person_id,mode,state,policy_version_id) values($1,$2,$3,$4,$5,'flexible','active',$6)",[reservation,org,center,upcoming,target,policy]);
 assert.deepEqual(await matched(f,{all:[{field:'has_upcoming_reservation',operator:'eq',value:true}]}),[target]);
 await db.query("update core.reservations set state='cancelled' where id=$1",[reservation]);
 assert.deepEqual(await matched(f,{all:[{field:'has_upcoming_reservation',operator:'eq',value:true}]}),[]);
 // Saved segments and workers read the same fields through the shared evaluator.
 const current=(await f.managed('segment_save_v1',{scope:configScope,segment_id:segment})).items[0];
 const combined={all:[...definition.all,{field:'entitlement_kind',operator:'eq',value:'timed'},{field:'has_open_debt',operator:'eq',value:true}]};
 await api('segment_save_v1',{segment_id:segment,expected_version:current.versions[0].version,name:'Timed debtors',scope:configScope,definition:combined});
 const evaluate=person=>db.query('select private.p05_segment_matches($1,$2,$3,$4) m',[org,center,person,segment]).then(x=>x.rows[0].m);
 assert.equal(await evaluate(excluded),true);assert.equal(await evaluate(target),false);
 assert.equal((await f.managed('segment_save_v1',{scope:configScope,segment_id:segment,discovery:'matches',execution_center_id:center})).segment_summary.matched_count,1);
 // Values outside the native range are refused by the contract and by the database.
 const save=d=>({client_api_version:1,request_id:id(),org_id:org,center_id:center,operation_key:id(),name:'Invalid',scope:configScope,definition:d});
 for(const bad of [{field:'entitlement_days_left',operator:'lt',value:0},{field:'entitlement_days_left',operator:'gt',value:366},{field:'entitlement_days_left',operator:'in',value:['1']},
  {field:'has_open_debt',operator:'eq',value:'yes'},{field:'has_upcoming_reservation',operator:'lt',value:true},{field:'entitlement_kind',operator:'eq',value:'unlimited'},
  {field:'entitlement_kind',operator:'in',value:[]},{field:'entitlement_kind',operator:'gt',value:'credits'}]){
  assert.equal(validators.request_segment_save_v1(save({all:[bad]})),false,JSON.stringify(bad));
  await assert.rejects(db.query('select private.segment_definition_validate($1)',[{all:[bad]}]),/VALIDATION_FAILED/,JSON.stringify(bad));
 }
 for(const good of [{field:'entitlement_days_left',operator:'lte',value:365},{field:'entitlement_days_left',operator:'is_null'},{field:'has_open_debt',operator:'neq',value:false},{field:'entitlement_kind',operator:'in',value:['timed']}]){
  assert.equal(validators.request_segment_save_v1(save({all:[good]})),true,JSON.stringify(validators.request_segment_save_v1.errors));
  await db.query('select private.segment_definition_validate($1)',[{all:[good]}]);
 }
});

test('XREQ-089 unsaved definition preview counts and lists matches without writing',async t=>{
 const f=await segmentFixture(t),{db,org,center,denied,configScope,target,excluded,createAutomation}=f;
 await createAutomation('Existing user of the saved segment');
 const counts=async()=>(await db.query('select (select count(*) from core.segments where org_id=$1)::int segments,(select count(*) from core.automations where org_id=$1)::int automations,(select count(*) from private.p05_jobs where org_id=$1)::int jobs,(select count(*) from core.outbox_jobs where org_id=$1)::int outbox,(select count(*) from private.automation_segment_baselines b join core.automations a on a.id=b.automation_id where a.org_id=$1)::int baselines',[org])).rows[0];
 const start=await counts();
 const draft={all:[{field:'active_student',operator:'eq',value:true}],any:[{field:'lead_interest',operator:'eq',value:'excluded'}]};
 const shown=await preview(f,draft);
 assert.deepEqual(shown.segment_summary,{audience_count:2,matched_count:1,using_automations:0});
 assert.deepEqual(shown.items.map(x=>x.segment_match),[{person_id:excluded,display_name:'Synthetic excluded student'}]);
 assert.equal(shown.items[0].current,null);assert.equal(shown.items[0].entity.type,'people');
 const both=await preview(f,{all:[{field:'active_student',operator:'eq',value:true}]});
 assert.equal(both.segment_summary.matched_count,2);
 // The person list is limited and pages with a cursor bound to the same definition.
 const page=(definition,cursor)=>read(f,{scope:configScope,discovery:'preview',execution_center_id:center,definition},{limit:1,...(cursor?{cursor}:{})});
 const all={all:[{field:'active_student',operator:'eq',value:true}]};
 const one=await page(all);assert.equal(one.items.length,1);assert(one.next_cursor);
 const two=await page(all,one.next_cursor);assert.equal(two.items.length,1);assert.equal(two.next_cursor,null);
 assert.deepEqual([one.items[0].segment_match.person_id,two.items[0].segment_match.person_id].sort(),[excluded,target].sort());
 await refused(f,{scope:configScope,discovery:'preview',execution_center_id:center,definition:draft},'VALIDATION_FAILED',{limit:1,cursor:one.next_cursor});
 assert.deepEqual(await counts(),start,'preview writes nothing');
 // Scope and authority are checked like the saved-segment match view.
 await refused(f,{scope:configScope,discovery:'preview',execution_center_id:id(),definition:draft},'NOT_FOUND');
 await refused(f,{scope:{kind:'organization'},discovery:'preview',execution_center_id:id(),definition:draft},'NOT_FOUND');
 const orgPreview=await preview(f,draft,center,{kind:'organization'});assert.equal(orgPreview.segment_summary.matched_count,1);
 await assert.rejects(db.query("select private.automation_insight_directory($1,$2,$3,$4,null)",[{operation:'segment_save_v1',selector:{operation:'segment_save_v1',key:{scope:configScope,discovery:'preview',execution_center_id:center,definition:{all:[{field:'has_open_debt',operator:'eq',value:1}]}}},page:{}},org,center,f.ownerPerson]),/VALIDATION_FAILED/);
 await db.query("update core.role_assignments set state='inactive' where org_id=$1 and role='center_manager' and scope_center_id=$2",[org,center]);
 await asOrganizationManager(db,org,f.ownerPerson,async()=>{
  await refused(f,{scope:{kind:'organization'},discovery:'preview',execution_center_id:center,definition:draft},'FORBIDDEN');
 });
 assert.deepEqual(await counts(),start);
});
