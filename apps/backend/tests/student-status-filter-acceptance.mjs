import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import {randomBytes} from 'node:crypto';
import {authUser,fixturePlatform,must,call} from './api-client.mjs';
import {connect} from '../scripts/db.mjs';import {newUuidV7 as key} from '../scripts/uuid.mjs';
const contract=JSON.parse(fs.readFileSync(new URL('../../../packages/api-contracts/schema/contract.json',import.meta.url),'utf8'));

test('Student status filters selected-center current membership before pagination and binds cursors',{timeout:300000},async t=>{
 const {platform,plan}=await fixturePlatform(),owner=await authUser('status-owner'),member=await authUser('status-member'),stranger=await authUser('status-stranger');
 const account=await must(owner,'account_get_v1'),memberAccount=await must(member,'account_get_v1'),db=await connect();t.after(()=>db.end());
 const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Synthetic status filtering',initial_plan_id:plan},key())).primary_id;
 const center=(await must(owner,'center_create_v1',{org_id:org,name:'Status first',timezone:'UTC'},key())).primary_id,other=(await must(owner,'center_create_v1',{org_id:org,name:'Status second',timezone:'UTC'},key())).primary_id;
 const api=(op,b={},u=owner)=>must(u,op,{org_id:org,center_id:center,...b},key());
 const manager=(await db.query('select owner_person_id from core.organizations where id=$1',[org])).rows[0].owner_person_id;await api('center_manager_assign_v1',{person_id:manager});await api('center_manager_assign_v1',{center_id:other,person_id:manager});
 const pay=await api('saas_payment_submit_v1',{amount_minor:'1000',currency:'TRY',reference:'Synthetic filter',occurred_at:new Date().toISOString()});await api('saas_payment_verify_v1',{payment_id:pay.primary_id,accepted:true},platform);
 const people=[];for(let i=0;i<7;i++)people.push((await api('person_create_v1',{display_name:'Synthetic status '+i,contacts:[]})).primary_id);
 const relation=async(pid,c,state)=>db.query("insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at,ended_at) values($1,$2,$3,$4,'student',$5,now()-interval '1 day',case when $5='inactive' then now() else null end)",[key(),org,c,pid,state]);
 // Persisted membership snapshots isolate the reader. Public activate/deactivate acceptance owns lifecycle writes.
 for(let i=0;i<4;i++)await relation(people[i],center,'inactive');
 await relation(people[4],center,'active');await relation(people[5],center,'inactive');await relation(people[5],center,'active');
 await relation(people[4],other,'inactive');await relation(people[0],other,'active');
 const read=(b={},u=owner)=>api('people_list_v1',{query:'Synthetic status',page:{limit:1},...b},u);
 const all=async b=>{const ids=[];let cursor;do{const p=await read({...b,page:{limit:1,...(cursor?{cursor}:{})}});ids.push(...p.items.map(x=>x.id));cursor=p.next_cursor;}while(cursor);assert.equal(new Set(ids).size,ids.length);return ids.sort();};
 await t.test('organization reads share the row lock and retain the write fence',async()=>{
  const room=(await api('room_save_v1',{name:'Synthetic shared lock room',capacity:10})).primary_id;
  const discipline=(await must(owner,'discipline_save_v1',{org_id:org,name:'Synthetic shared lock discipline',state:'active'},key())).primary_id;
  const reader=await connect();
  const reads=[
   ['people_list_v1',{center_id:center,student_status:'active',page:{limit:1}}],
   ['roles_list_v1',{center_id:center,page:{limit:1}}],
   ['centers_list_v1',{}],
   ['centers_list_v1',{center_id:center,include_setup_status:true}],
   ['subscription_get_v1',{}],
   ['settings_get_v1',{scope:'organization'}],
   ['settings_catalog_get_v1',{scope:'organization'}],
   ['management_state_get_v1',{center_id:center,operation:'availability_exception_save_v1',selector:{operation:'availability_exception_save_v1',key:{resource:{kind:'room',id:room}}}}],
   ['management_state_get_v1',{center_id:center,operation:'center_discipline_set_v1',selector:{operation:'center_discipline_set_v1',key:{discipline_id:discipline}}}],
   ['products_list_v1',{center_id:center,page:{limit:1}}],
   ['person_get_v1',{center_id:center,person_id:people[4]}],
   ['calendar_get_v1',{center_id:center,interval:{starts_at:'2026-11-23T00:00:00Z',ends_at:'2026-11-30T00:00:00Z'},page:{limit:1}}],
   ['organization_get_v1',{}],
   ['entitlements_get_v1',{center_id:center,person_id:people[4]}],
   ['instructor_agreements_list_v1',{center_id:center,page:{limit:1}}],
   ['instructor_finance_directory_get_v1',{center_id:center,view:'instructors',page:{limit:1}}],
  ];
  try{
   for(const [operation,body] of reads){
    await db.query('begin');
    await db.query('select id from core.organizations where id=$1 for share',[org]);
    await reader.query('begin');
    await reader.query("set local lock_timeout='250ms'");
    await reader.query("set local request.jwt.claim.role='service_role'");
    const request={client_api_version:1,request_id:key(),org_id:org,...body};
    const {rows:[{result}]}=await reader.query(
     'select private.execute_operation($1,$2,$3,$4,$5,$6) as result',
     [operation,request,owner.id,owner.session_id,Array.from({length:32},key),{verified_aal:'aal1'}],
    );
    assert.equal(result.ok,true,operation+' must finish with another read holding the organization lock');
    await db.query('rollback');
    await assert.rejects(
     db.query('select id from core.organizations where id=$1 for update nowait',[org]),
     {code:'55P03'},
    );
    await reader.query('rollback');
   }

   await db.query('begin');
   await db.query('select id from core.organizations where id=$1 for share',[org]);
   await reader.query('begin');
   await reader.query("set local lock_timeout='250ms'");
   await reader.query("set local request.jwt.claim.role='service_role'");
   const request={
    client_api_version:1,request_id:key(),operation_key:key(),org_id:org,center_id:center,
    name:'Synthetic writer waiting on organization readers',capacity:10,
   };
   const {rows:[{result}]}=await reader.query(
    "select private.execute_operation('room_save_v1',$1,$2,$3,$4,$5) as result",
    [request,owner.id,owner.session_id,Array.from({length:32},key),{verified_aal:'aal1'}],
   );
   assert.equal(result.ok,false);
   assert.equal(result.error.code,'INTEGRITY_VIOLATION');
  }finally{
   await db.query('rollback');
   try{await reader.query('rollback');}finally{await reader.end();}
  }
 });
 await t.test('every contract read shares the organization lock unless it is a listed exception',async()=>{
  // A new read that is missing here would again make each request of the organization wait for it.
  const exclusive=new Set([
   // They resolve or prepare a stored preparation, file, link or document snapshot, or follow a running command.
   'document_publication_preview_v1','settings_reset_preview_v1','settings_template_resolve_v1','settings_preparation_resolve_v1',
   'preview_get_v1','operation_status_get_v1','job_status_get_v1','import_rows_list_v1','document_requirements_get_v1',
   'instructor_agreement_get_v1','event_payment_get_v1','organization_invoice_file_get_v1','media_get_v1','calendar_links_get_v1','calendar_feed_get_v1',
   // They answer before an organization is chosen.
   'account_get_v1','organizations_list_v1','account_sessions_list_v1','account_security_history_get_v1','account_invitation_get_v1',
   'account_delete_status_get_v1','studio_setup_list_v1','platform_directory_get_v1','page_reads_get_v1','public_calendar_get_v1',
  ]);
  const reads=contract['x-contract'].operations.filter(x=>x.transport==='R').map(x=>x.name),reader=await connect();
  assert.deepEqual([...exclusive].filter(x=>!reads.includes(x)),[]);
  const authority=async operation=>{
   await reader.query('begin');
   try{
    await reader.query("set local lock_timeout='250ms'");
    await reader.query('select * from private.operation_organization_authority($1,$2,$3,$4,$5,$6,false,false)',[operation,{org_id:org,center_id:center},org,account.id,owner.session_id,{verified_aal:'aal1'}]);
    return null;
   }catch(error){return error.code;}finally{await reader.query('rollback');}
  };
  try{
   await db.query('begin');await db.query('select id from core.organizations where id=$1 for share',[org]);
   for(const operation of reads)assert.equal(await authority(operation),exclusive.has(operation)?'55P03':null,operation);
   assert.equal(await authority('room_save_v1'),'55P03');
   await db.query('rollback');
   // A writer still keeps every reader out until it commits.
   await db.query('begin');await db.query('select id from core.organizations where id=$1 for update',[org]);
   for(const operation of reads)assert.equal(await authority(operation),'55P03',operation);
  }finally{await db.query('rollback');await reader.end();}
 });
 await t.test('all matching pages are complete despite earlier opposite-state rows',async()=>{
  assert.deepEqual(await all({student_status:'active'}),[people[4],people[5]].sort());assert.deepEqual(await all({student_status:'inactive'}),people.slice(0,4).sort());
  assert.deepEqual(await all({relationship:'student',student_status:'active'}),[people[4],people[5]].sort());
  assert.deepEqual(await all({relationship:'student'}),people.slice(0,6).sort());assert.deepEqual(await all({}),people.slice().sort());
 });
 await t.test('selected center status and name query compose; no unrelated nonstudent becomes inactive',async()=>{
  assert.deepEqual(await all({center_id:other,student_status:'active'}),[people[0]]);assert.deepEqual(await all({center_id:other,student_status:'inactive'}),[people[4]]);
  assert.deepEqual(await all({student_status:'inactive',query:'Synthetic status 6'}),[]);
 });
 await t.test('different status, center or relationship cannot reuse an issued cursor',async()=>{
  const p=await read({student_status:'active'});assert(p.next_cursor);
  for(const patch of [{student_status:'inactive'},{center_id:other},{relationship:'student'}]){const r=await call(owner,'people_list_v1',{org_id:org,center_id:center,query:'Synthetic status',student_status:'active',page:{limit:1,cursor:p.next_cursor},...patch});assert.equal(r.result.ok,false);assert.equal(r.result.error.code,'VALIDATION_FAILED');}
 });
 await t.test('scope and enum validation are typed and existing authority is preserved',async()=>{
  for(const b of [{center_id:null,student_status:'active'},{student_status:'suspended'},{student_status:'inactive',relationship:'instructor'}]){const r=await call(owner,'people_list_v1',{org_id:org,center_id:center,page:{},...b});assert.equal(r.result.ok,false);assert.equal(r.result.error.code,'VALIDATION_FAILED');}
  const r=await call(stranger,'people_list_v1',{org_id:org,center_id:center,page:{},student_status:'inactive'});assert.equal(r.result.ok,false);
 });
 await t.test('active membership on an alias supersedes inactive canonical history',async()=>{
  const alias=key();await db.query("insert into core.people(id,org_id,display_name,state,merged_into_id) values($1,$2,'Synthetic alias snapshot','merged',$3)",[alias,org,people[1]]);
  try{await relation(alias,center,'active');assert.deepEqual(await all({student_status:'active'}),[people[1],people[4],people[5]].sort());assert.deepEqual(await all({student_status:'inactive'}),[people[0],people[2],people[3]].sort());}
  finally{await db.query('delete from core.center_relationships where org_id=$1 and person_id=$2',[org,alias]);await db.query('delete from core.people where id=$1',[alias]);}
 });
 await t.test('scoped manager includes active alias membership without showing other center students',async()=>{
  const actor=await authUser('status-scoped-manager');
  const actorAccount=await must(actor,'account_get_v1');
  const actorPerson=(await api('person_create_v1',{display_name:'Scoped status manager',contacts:[]})).primary_id;
  await db.query("insert into core.account_links(id,org_id,person_id,account_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,actorPerson,actorAccount.id]);
  await api('center_manager_assign_v1',{person_id:actorPerson});
  const alias=key();
  await db.query("insert into core.people(id,org_id,display_name,state,merged_into_id) values($1,$2,'Scoped alias snapshot','merged',$3)",[alias,org,people[1]]);
  try{
   await relation(alias,center,'active');
   const page=await read({student_status:'active',page:{limit:20}},actor);
   assert.deepEqual(page.items.map(item=>item.id).sort(),[people[1],people[4],people[5]].sort());
   assert.deepEqual(page.items.find(item=>item.id===people[1]).contacts,[]);
   const foreign=await read({center_id:other,student_status:'active',page:{limit:20}},actor);
   assert.deepEqual(foreign.items,[]);
  }finally{
   await db.query('delete from core.center_relationships where org_id=$1 and person_id=$2',[org,alias]);
   await db.query('delete from core.people where id=$1',[alias]);
  }
 });
 await t.test('filtered reads never create business effects',async()=>{
  const counts=async()=>(await db.query('select (select count(*) from core.audit_events where org_id=$1) a,(select count(*) from core.operation_receipts where org_id=$1) r,(select count(*) from core.outbox_jobs where org_id=$1) o',[org])).rows;const before=await counts();await all({student_status:'active'});await all({student_status:'inactive'});assert.deepEqual(await counts(),before);
 });
 await t.test('self-only fast path uses the same filter without exposing other students',async()=>{
  await db.query("insert into core.account_links(id,org_id,person_id,account_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,people[4],memberAccount.id]);
  assert.deepEqual((await read({query:null,student_status:'active',page:{}},member)).items.map(x=>x.id),[people[4]]);assert.deepEqual((await read({query:null,student_status:'inactive',page:{}},member)).items,[]);
 });
 await t.test('visible-page member summaries preserve native balances, currency precision and future lesson scope',async t=>{
  const target=people[5],day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
  const discipline=(await must(owner,'discipline_save_v1',{org_id:org,name:'Synthetic summary',state:'active'},key())).primary_id;for(const c of [center,other])await api('center_discipline_set_v1',{center_id:c,discipline_id:discipline,state:'active'});
  const terms={name:'Synthetic credits',kind:'credits',booking_mode:'flexible',credits:10,price_minor:'0',currency:'USD',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]};
  const product=(await api('product_publish_v1',{terms})).primary_id;
  const sale=async(v,c=center,dates={})=>{const p=await api('sale_preview_v1',{center_id:c,person_id:target,product_version_id:v,start_date:day(-2),end_date:day(40),...dates});return (await api('sale_apply_v1',{center_id:c,preview:{id:p.id,token:p.token}})).primary_id;};
  const creditSale=await sale(product,center,{start_date:day(-4)});
  const expiredSale=await sale(product,center,{start_date:'2020-01-01',end_date:'2020-02-01'});
  const timedProduct=(await api('product_publish_v1',{terms:{...terms,name:'Synthetic timed',kind:'timed',credits:null,quota:null,freeze:{enabled:true,extends_validity:true,max_days:10}}})).primary_id;
  const timedSale=await sale(timedProduct,center,{start_date:day(-3)});
  await relation(target,other,'active');const remoteProduct=(await api('product_publish_v1',{center_id:other,terms:{...terms,name:'Synthetic other-center credits'}})).primary_id;await sale(remoteProduct,other);
  for(const [c,currency,amount] of [[center,'USD','9007199254740993'],[center,'USD','12'],[center,'EUR','30'],[other,'USD','999']])await db.query("insert into core.debts(id,org_id,center_id,person_id,amount_minor,currency,due_at,state) values($1,$2,$3,$4,$5,$6,now(),'open')",[key(),org,c,target,amount,currency]);
  const policy=key();await db.query("insert into core.policy_versions(id,org_id,scope_center_id,key,effective_at,mandatory,value) values($1,$2,null,'student_cancel_group',now(),false,$3)",[policy,org,{kind:'cancellation',terms:{cutoff_minutes:0,before_cutoff:'release',after_cutoff:'consume',no_show:'consume'}}]);
  const book=async(c,hours,state='active')=>{const id=key(),reservationId=key(),starts=new Date(Date.now()+hours*3600000),ends=new Date(+starts+3600000);await db.query("insert into core.sessions(id,org_id,center_id,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state) values($1,$2,$3,$4,'group',$5,$6,10,10,'planned','open')",[id,org,c,discipline,starts,ends]);await db.query("insert into core.reservations(id,org_id,center_id,session_id,person_id,mode,state,policy_version_id) values($1,$2,$3,$4,$5,'flexible',$6,$7)",[reservationId,org,c,id,target,state,policy]);return {id,reservationId,starts:starts.toISOString()};};
  await book(center,-5);await book(center,1,'cancelled');await book(other,2);const nearest=await book(center,3);await book(center,8);
  const summary=async(u=owner,b={})=>{const p=await read({query:'Synthetic status 5',include_member_summary:true,page:{limit:1},...b},u);assert.equal(p.items.length,1);return p.items[0].member_summary;};
  const counts=async()=>(await db.query('select (select count(*) from core.audit_events where org_id=$1) a,(select count(*) from core.operation_receipts where org_id=$1) r,(select count(*) from core.outbox_jobs where org_id=$1) o',[org])).rows;const before=await counts(),initial=await summary();assert.deepEqual(await counts(),before);assert.deepEqual(initial.rights,{status:'available',available_credits:'10',available_timed_packages:1});assert.deepEqual(initial.debt,{status:'available',by_currency:[{currency:'EUR',remaining_minor:'30'},{currency:'USD',remaining_minor:'9007199254741005'}]});assert.equal(initial.next_lesson.status,'available');assert.equal(initial.next_lesson.lesson.session_id,nearest.id);assert.equal(Date.parse(initial.next_lesson.lesson.starts_at),Date.parse(nearest.starts));
  assert(!(await read({query:'Synthetic status 5',page:{limit:1}})).items[0].member_summary);
  // The next lesson authorizes only the member's own booked sessions of the center.
  await db.query("insert into core.sessions(id,org_id,center_id,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state) select x,$2,$3,$4,'group',now()+interval '1 hour',now()+interval '2 hours',10,10,'planned','open' from unnest($1::uuid[]) x",[Array.from({length:12},key),org,center,discipline]);
  await db.query('begin');
  try{
   await db.query("set local track_functions='all'");
   const {rows:[{lesson}]}=await db.query("select private.member_page_summary($1,$2,(select owner_person_id from core.organizations where id=$1),$3)->'next_lesson' lesson",[org,center,target]);
   assert.equal(lesson.lesson.session_id,nearest.id);
   const {rows:[{calls}]}=await db.query("select calls::int from pg_stat_xact_user_functions where schemaname='private' and funcname='session_readable'");
   assert(calls<=2,'Unbooked sessions were authorized: '+calls);
  }finally{await db.query('rollback');}
  const defaultPage=await read({query:null,student_status:'active'});assert(defaultPage.next_cursor);const mismatched=await call(owner,'people_list_v1',{org_id:org,center_id:center,query:null,student_status:'active',include_member_summary:true,page:{limit:1,cursor:defaultPage.next_cursor}});assert.equal(mismatched.result.ok,false);assert.equal(mismatched.result.error.code,'VALIDATION_FAILED');
  // The response remains cursor-page bounded when enrichment is requested.
  await db.query("insert into core.debts(id,org_id,center_id,person_id,amount_minor,currency,due_at,state) values($1,$2,$3,$4,5,'EUR',now(),'open')",[key(),org,center,people[0]]);
  const first=await read({include_member_summary:true,page:{limit:1}});assert.equal(first.items.length,1);assert(first.next_cursor);assert(first.items[0].member_summary);
  const staff=await authUser('summary-collection-staff'),staffAccount=await must(staff,'account_get_v1'),staffPerson=(await api('person_create_v1',{display_name:'Synthetic staff summary',contacts:[]})).primary_id;
  await db.query("insert into core.account_links(id,org_id,person_id,account_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,staffPerson,staffAccount.id]);await api('role_assign_v1',{person_id:staffPerson,role:'staff',scope:{center_id:center}});
  // Only the permissions under test open for this staff member, one after the other.
  await db.query('delete from core.permission_overrides where org_id=$1 and person_id=$2',[org,staffPerson]);
  const open=async permission=>db.query("insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,$5,true)",[key(),org,center,staffPerson,permission]);
  await open('person.manage');
  const restricted=await summary(staff);assert.deepEqual(restricted.rights,{status:'restricted'});assert.deepEqual(restricted.debt,{status:'restricted'});assert.deepEqual(restricted.next_lesson,{status:'restricted'});
  const rightsDisplay={include_member_rights_display:true};
  assert.deepEqual((await summary(owner,rightsDisplay)).rights,{
   status:'available',available_credits:'10',available_timed_packages:1,total_credits:'10',
   timed_package:{status:'active',ends_on:day(40)}
  });
  assert.deepEqual((await summary(staff,rightsDisplay)).rights,{status:'restricted'});
  const invalidDetail=await call(owner,'people_list_v1',{org_id:org,center_id:center,page:{},...rightsDisplay});
  assert.equal(invalidDetail.result.ok,false);
  assert.equal(invalidDetail.result.error.code,'VALIDATION_FAILED');
  const detailFromOldCursor=await call(owner,'people_list_v1',{
   org_id:org,center_id:center,query:'Synthetic status',page:{limit:1,cursor:first.next_cursor},
   include_member_summary:true,...rightsDisplay
  });
  assert.equal(detailFromOldCursor.result.ok,false);
  assert.equal(detailFromOldCursor.result.error.code,'VALIDATION_FAILED');
  await t.test('opt-in profile summarizes visible native records and minimizes calendar disclosure',async()=>{
   const old=await api('person_get_v1',{person_id:target,include_member_summary:true});
   assert.deepEqual(old.member_summary.rights,initial.rights);
   assert(!('calendar_link' in old.member_summary));
   assert(!('upcoming_count' in old.member_summary.next_lesson));
   assert(!('profile_payments' in old));
   const profile=async(u=owner,details={})=>api('person_get_v1',{
    person_id:target,include_member_summary:true,include_profile_details:true,profile_payment_page:{limit:1},...details
   },u);
   for(const [c,hours,result] of [[center,-12,'attended'],[center,-24,'no_show'],[center,-2200,'attended'],[other,-4,'no_show']]){
    const {id,reservationId}=await book(c,hours,'completed');
    await db.query("update core.sessions set state='occurred',attendance_state='closed' where org_id=$1 and id=$2",[org,id]);
    await db.query("insert into core.attendance_entries(id,org_id,center_id,reservation_id,result) values($1,$2,$3,$4,$5)",[key(),org,c,reservationId,result]);
   }
   const next=await profile();
   assert.deepEqual(next.member_summary.rights,(await summary(owner,rightsDisplay)).rights);
   assert.equal(next.member_summary.next_lesson.upcoming_count,'2');
   assert.equal(next.member_summary.next_lesson.lesson.session_id,nearest.id);
   assert.deepEqual(next.member_summary.attendance_90_days,{status:'available',attended:'1',no_show:'1'});
   assert.deepEqual(next.member_summary.calendar_link,{status:'absent'});
   assert.equal(next.profile_payments.status,'available');
   assert.deepEqual(next.profile_payments.currencies,['EUR','USD']);
   assert.equal(next.profile_payments.items[0].kind,'package_sale');
   assert.notEqual(next.profile_payments.items[0].label,'Synthetic other-center credits');
   const second=await profile(owner,{profile_payment_page:{limit:1,cursor:next.profile_payments.next_cursor}});
   assert.notEqual(second.profile_payments.items[0].id,next.profile_payments.items[0].id);
   const wrongPerson=await call(owner,'person_get_v1',{org_id:org,center_id:center,person_id:people[4],profile_payment_page:{limit:1,cursor:next.profile_payments.next_cursor}});
   assert.equal(wrongPerson.result.ok,false);
   assert.equal(wrongPerson.result.error.code,'VALIDATION_FAILED');

   const link=key(),created=new Date(Date.now()-86400000).toISOString();
   await db.query("insert into private.personal_calendar_links(id,account_id,org_id,kinds,token_hash,created_at) values($1,$2,$3,array['lessons'],$4,$5)",[link,memberAccount.id,org,randomBytes(32).toString('hex'),created]);
   const currentLink=(await profile(owner,{person_id:people[4]})).member_summary.calendar_link;
   assert.deepEqual(Object.keys(currentLink).sort(),['created_at','status']);
   assert.equal(currentLink.status,'active');
   assert.equal(Date.parse(currentLink.created_at),Date.parse(created));
   const denied=await profile(staff);
   assert.deepEqual(denied.member_summary.calendar_link,{status:'restricted'});
   assert.deepEqual(denied.member_summary.attendance_90_days,{status:'restricted'});
   assert.deepEqual(denied.profile_payments,{status:'restricted'});
   await db.query("update private.personal_calendar_links set state='revoked' where id=$1",[link]);
   assert.deepEqual((await profile(owner,{person_id:people[4]})).member_summary.calendar_link,{status:'absent'});
   const otherCenter=await profile(owner,{center_id:other});
   assert.equal(otherCenter.member_summary.next_lesson.upcoming_count,'1');
   assert.deepEqual(otherCenter.member_summary.attendance_90_days,{status:'available',attended:'0',no_show:'1'});
   assert(otherCenter.profile_payments.items.every(row=>row.label==='Synthetic other-center credits'));
   for(const [scope,mandatory,amount] of [[center,false,'12000'],[null,true,'15000']]){
    await db.query("insert into core.policy_versions(id,org_id,scope_center_id,key,effective_at,mandatory,value) values($1,$2,$3,'negative_valuation',now(),$4,$5)",
     [key(),org,scope,mandatory,{kind:'valuation',discipline_id:discipline,format:'group',amount_minor:amount,currency:'TRY'}]);
   }
   const limitBody={person_id:target,discipline_id:discipline};
   assert.deepEqual((await api('negative_limits_get_v1',{...limitBody,include_unit_values:true})).unit_values,
    [{format:'group',currency:'TRY',amount_minor:'15000'}]);
   assert(!('unit_values' in await api('negative_limits_get_v1',limitBody)));
   const allocation=key();
   await db.query('update core.reservations set source_sale_id=$1 where org_id=$2 and id=$3',[expiredSale,org,nearest.reservationId]);
   await db.query("insert into core.entitlement_allocations(id,org_id,sale_id,reservation_id,quantity,state) values($1,$2,$3,$4,2,'reserved')",
    [allocation,org,expiredSale,nearest.reservationId]);
   const reserved=await api('reservation_list_v1',{person_id:target,session_id:nearest.id,include_source_summary:true,page:{limit:1}});
   assert.deepEqual(reserved.items[0].source_summary.lesson_credit,{state:'reserved',quantity:'2'});
   const unchanged=await api('reservation_list_v1',{person_id:target,session_id:nearest.id,page:{limit:1}});
   assert(!('source_summary' in unchanged.items[0]));
  });
  await db.query("update core.saas_plan_versions set features=array_remove(features,'F16') where id=$1",[plan]);
  try{
   assert.deepEqual((await summary(owner,rightsDisplay)).rights,{
    status:'available',available_credits:'10',total_credits:'10'
   });
  }finally{await db.query("update core.saas_plan_versions set features=features||array['F16'] where id=$1",[plan]);}
  const change={kind:'credit_adjust',sale_id:creditSale,quantity:2,direction:'increase'};
  const adjustment=await api('reservation_impact_preview_v1',{change,reason:'Synthetic member list credit total'});
  await api('reservation_impact_apply_v1',{
   preview:{id:adjustment.preview.id,token:adjustment.preview.token},accepted_reservation_ids:[]
  });
  const adjusted=(await summary(owner,rightsDisplay)).rights;
  assert.equal(adjusted.total_credits,'12');
  assert.equal(adjusted.available_credits,'12');
  const denied=await call(staff,'finance_get_v1',{org_id:org,center_id:center,person_id:target,currency:'USD',page:{}});assert.equal(denied.result.ok,false);assert.equal(denied.result.error.code,'FORBIDDEN');
  // The collector knows what the member still owes; the other parts stay closed.
  await open('finance.collect');
  const collector=await summary(staff);assert.deepEqual(collector.debt,(await summary(owner)).debt);assert.equal(collector.debt.status,'available');assert.deepEqual(collector.rights,{status:'restricted'});assert.deepEqual(collector.next_lesson,{status:'restricted'});
  assert.equal((await call(staff,'finance_get_v1',{org_id:org,center_id:center,person_id:target,currency:'USD',page:{}})).result.ok,true);
  await db.query("update core.saas_plan_versions set features=array_remove(features,'F19') where id=$1",[plan]);
  try{assert.deepEqual((await summary()).debt,{status:'not_enabled'});}finally{await db.query("update core.saas_plan_versions set features=features||array['F19'] where id=$1",[plan]);}
  // A downgraded visible non-kept person must not gain summaries through list enrichment.
  const subscription=(await db.query('select id from core.saas_subscriptions where org_id=$1 order by created_at desc,id desc limit 1',[org])).rows[0].id;
  const old=(await db.query('select kept_center_id,starter_scope from private.p07_subscription_scope where subscription_id=$1',[subscription])).rows[0];
  await db.query("update core.saas_plan_versions set name='starter' where id=$1",[plan]);
  await db.query('insert into private.p07_subscription_scope(subscription_id,kept_center_id,starter_scope) values($1,$2,$3) on conflict(subscription_id) do update set kept_center_id=excluded.kept_center_id,starter_scope=excluded.starter_scope',[subscription,center,{center_id:center,discipline_id:discipline,student_person_ids:[people[4]]}]);
  try{const blocked=await summary();assert.deepEqual(blocked.rights,{status:'not_enabled'});assert.deepEqual(blocked.debt,{status:'not_enabled'});assert.deepEqual(blocked.next_lesson,{status:'not_enabled'});}finally{await db.query("update core.saas_plan_versions set name='business' where id=$1",[plan]);if(old)await db.query('update private.p07_subscription_scope set kept_center_id=$2,starter_scope=$3 where subscription_id=$1',[subscription,old.kept_center_id,old.starter_scope]);else await db.query('delete from private.p07_subscription_scope where subscription_id=$1',[subscription]);}
  // Advance the effective expiry of these isolated fixture sales without changing center scope.
  const freezePreview=await api('freeze_preview_v1',{sale_id:timedSale,dates:{start_date:day(1),end_date:day(4)},reason:'Synthetic member list freeze'});
  const freeze=(await api('freeze_apply_v1',{preview:{id:freezePreview.id,token:freezePreview.token}})).primary_id;
  await db.query("update core.freezes set state='active',starts_at=now()-interval '2 days' where org_id=$1 and id=$2",[org,freeze]);
  await db.query("update core.sales set state='expired',end_date=$3,valid_until=$3::date::timestamp at time zone timezone where org_id=$1 and id=any($2::uuid[])",[org,[creditSale,timedSale],day(-1)]);
  assert.deepEqual((await summary(owner,rightsDisplay)).rights,{
   status:'available',available_credits:'0',available_timed_packages:0
  });
  await db.query("update core.freezes set state='cancelled' where org_id=$1 and id=$2",[org,freeze]);
  assert.deepEqual((await summary(owner,rightsDisplay)).rights,{
   status:'available',available_credits:'0',available_timed_packages:0,timed_package:{status:'expired',ends_on:day(-1)}
  });
  await sale(product,center,{start_date:day(-2),end_date:day(-1)});
  assert.deepEqual((await summary(owner,rightsDisplay)).rights,{
   status:'available',available_credits:'0',available_timed_packages:0,total_credits:'10'
  });
 });

 await t.test('center access directories discover filtered pages and safe counts without prior identities',async()=>{
  const op='account_access_revoke_v1',linkOp='account_link_remove_v1',ids=[],jobs=[];
  for(let i=0;i<3;i++){const p=(await api('person_create_v1',{display_name:'Directory invite '+i,contacts:[{kind:'email',value:'dir-'+i+'@ftksaas.invalid'}]})).primary_id;ids.push(p);jobs.push((await api('account_access_send_v1',{person_id:p})).job_id);}
  const foreignPerson=(await api('person_create_v1',{center_id:other,display_name:'Directory invite foreign',contacts:[{kind:'email',value:'dir-foreign@ftksaas.invalid'}]})).primary_id;await api('account_access_send_v1',{center_id:other,person_id:foreignPerson});
  await db.query("update core.invitations set expires_at=now()-interval '1 second' where org_id=$1 and person_id=$2",[org,ids[2]]);
  const directory=(operation,keyFields={},page={},u=owner)=>api('management_state_get_v1',{operation,selector:{operation,key:{directory:'center',...keyFields}},page},u);
  const first=await directory(op,{query:'Directory invite',status:'pending'},{limit:1});assert.equal(first.items.length,1);assert(first.next_cursor);assert.equal(first.access_summary.total,3);assert.equal(first.access_summary.filtered,2);assert.deepEqual(first.access_summary.by_state,[{state:'expired',count:1},{state:'pending',count:2}]);
  const next=await directory(op,{query:'Directory invite',status:'pending'},{limit:1,cursor:first.next_cursor});assert.equal(next.items.length,1);assert.equal(next.next_cursor,null);assert.notEqual(first.items[0].entity.id,next.items[0].entity.id);
  const wrong=await call(owner,'management_state_get_v1',{org_id:org,center_id:center,operation:op,selector:{operation:op,key:{directory:'center',query:'Directory invite',status:'expired'}},page:{limit:1,cursor:first.next_cursor}});assert.equal(wrong.result.ok,false);assert.equal(wrong.result.error.code,'VALIDATION_FAILED');
  assert.equal((await directory(op,{query:'Directory invite',status:'expired'})).items[0].state,'expired');assert((await directory(op,{query:'No such directory person'})).items.length===0);
  const managerUser=await authUser('directory-manager'),managerAccount=await must(managerUser,'account_get_v1'),managerPerson=(await api('person_create_v1',{display_name:'Directory manager',contacts:[]})).primary_id;
  const managerLink=key();await db.query("insert into core.account_links(id,org_id,person_id,account_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[managerLink,org,managerPerson,managerAccount.id]);await api('center_manager_assign_v1',{person_id:managerPerson});
  const otherView=await directory(op,{query:'Directory invite'},{},managerUser);assert(otherView.items.every(x=>JSON.stringify(x.access_detail.delivery)==='{"visibility":"restricted"}'));
  await db.query('insert into private.invitation_delivery_state(job_id) values($1)',[jobs[0]]);await db.query("update core.outbox_jobs set state='succeeded',provider_reference=$2 where id=$1",[jobs[0],key()]);
  // Old successful persisted state without an observed provider transition remains undated.
  await db.query("update core.outbox_jobs set state='succeeded',provider_reference=$2 where id=$1",[jobs[1],key()]);await db.query('insert into private.invitation_delivery_state(job_id) values($1)',[jobs[1]]);
  const sent=await directory(op,{query:'Directory invite 0'});assert.equal(sent.items[0].access_detail.delivery.visibility,'available');assert(Number.isFinite(Date.parse(sent.items[0].access_detail.delivery.sent_at)));assert.equal(sent.items[0].access_detail.can_resend,true);
  assert.equal((await directory(op,{query:'Directory invite 1'})).items[0].access_detail.delivery.sent_at,null);
  const linked=await authUser('directory-linked'),linkedAccount=await must(linked,'account_get_v1');await db.query("insert into core.account_links(id,org_id,person_id,account_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,ids[0],linkedAccount.id]);
  assert.equal((await directory(op,{query:'directory-linked'})).items[0].access_detail.can_resend,false);
  const links=await directory(linkOp,{query:'directory-manager',status:'active'});assert.equal(links.items.length,1);assert.equal(links.items[0].entity.id,managerLink);assert.equal(links.items[0].access_detail.kind,'account_link');assert.equal(links.access_summary.filtered,1);
  const text=JSON.stringify([links,sent]);for(const secret of [managerAccount.id,managerUser.id,managerUser.jwt,linkedAccount.id,linked.id,linked.jwt,'dir-0@ftksaas.invalid'])assert(!text.includes(secret));assert(!text.includes('provider_reference'));assert(!text.includes('sealed_token'));
  const aliasUser=await authUser('directory-alias-linked');
  const aliasAccount=await must(aliasUser,'account_get_v1');
  const canonical=(await api('person_create_v1',{display_name:'directory-alias-linked',contacts:[]})).primary_id;
  const alias=key(),aliasLink=key();
  await db.query("insert into core.people(id,org_id,display_name,state,merged_into_id) values($1,$2,'Historical access alias','merged',$3)",[alias,org,canonical]);
  await relation(alias,center,'active');
  await db.query("insert into core.account_links(id,org_id,person_id,account_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[aliasLink,org,canonical,aliasAccount.id]);
  const aliasQuery={query:'directory-alias-linked'};
  const personView=await directory(linkOp,{...aliasQuery,view:'people',status:'linked'},{limit:1},managerUser);
  assert.deepEqual(personView.items.map(item=>({link:item.entity.id,person:item.access_detail.person_id})),[{link:aliasLink,person:canonical}]);
  assert.deepEqual(personView.access_summary,{total:1,filtered:1,by_state:[{state:'linked',count:1}]});
  // Dates belong to this organization's link; another organization's use stays invisible.
  const usage=async()=>(await directory(linkOp,{...aliasQuery,view:'people',status:'linked'},{limit:1},managerUser)).items[0].access_detail;
  const linkedAt=(await db.query('select created_at from core.account_links where id=$1',[aliasLink])).rows[0].created_at;
  assert.equal(Date.parse(personView.items[0].access_detail.linked_at),linkedAt.getTime());
  assert.equal(personView.items[0].access_detail.last_used_on,null);
  const elsewhere=(await must(platform,'organization_create_v1',{verified_account_id:aliasAccount.id,name:'Synthetic other organization',initial_plan_id:plan},key())).primary_id;
  await must(aliasUser,'centers_list_v1',{org_id:elsewhere,page:{}});
  assert.equal((await db.query('select count(*)::int n from private.account_link_usage u join core.account_links l on l.id=u.link_id where l.org_id=$1',[elsewhere])).rows[0].n,1);
  assert.equal((await usage()).last_used_on,null);
  const rejected=await call(aliasUser,'management_state_get_v1',{org_id:org,center_id:center,operation:linkOp,selector:{operation:linkOp,key:{directory:'center',view:'people'}},page:{}});
  assert.equal(rejected.result.error.code,'FORBIDDEN');
  assert.equal((await usage()).last_used_on,null);
  const today=async()=>(await db.query("select (clock_timestamp() at time zone 'UTC')::date::text d")).rows[0].d,before=await today();
  await must(aliasUser,'centers_list_v1',{org_id:org,page:{}});
  assert([before,await today()].includes((await usage()).last_used_on));
  // An older day advances; a later stored day never moves back.
  await db.query("update private.account_link_usage set last_used_on='2026-01-01' where link_id=$1",[aliasLink]);
  await must(aliasUser,'centers_list_v1',{org_id:org,page:{}});assert([before,await today()].includes((await usage()).last_used_on));
  await db.query("update private.account_link_usage set last_used_on='2099-01-01' where link_id=$1",[aliasLink]);
  await must(aliasUser,'centers_list_v1',{org_id:org,page:{}});assert.equal((await usage()).last_used_on,'2099-01-01');
  // A concurrent first request of the day is never waited for.
  await db.query("update private.account_link_usage set last_used_on='2026-01-01' where link_id=$1",[aliasLink]);
  await db.query('begin');
  try{
   await db.query("select pg_advisory_xact_lock(hashtextextended('account_link_usage:'||$1,0))",[aliasLink]);
   await must(aliasUser,'centers_list_v1',{org_id:org,page:{}});
  }finally{await db.query('rollback');}
  assert.equal((await usage()).last_used_on,'2026-01-01');
  const unlinkedView=await directory(linkOp,{query:'Directory invite 1',view:'people',status:'unlinked'},{limit:1});
  assert.equal(unlinkedView.items.length,1);
  for(const field of ['linked_at','last_used_on'])assert.equal(field in unlinkedView.items[0].access_detail,false);
  const legacyView=await directory(linkOp,{...aliasQuery,status:'active'},{limit:1},managerUser);
  assert.deepEqual(legacyView.items.map(item=>item.entity.id),[aliasLink]);
  for(const selectorKey of [{...aliasQuery,view:'people',status:'linked'},{...aliasQuery,status:'active'}]){
   const selector={operation:linkOp,key:{directory:'center',...selectorKey}};
   const otherCenter=await api('management_state_get_v1',{center_id:other,operation:linkOp,selector,page:{limit:1}});
   assert.deepEqual(otherCenter.items,[]);
   const denied=await call(member,'management_state_get_v1',{org_id:org,center_id:center,operation:linkOp,selector,page:{limit:1}});
   assert.equal(denied.result.ok,false);
   assert.equal(denied.result.error.code,'FORBIDDEN');
  }
  const inviter=await authUser('directory-inviter'),inviterAccount=await must(inviter,'account_get_v1'),inviterPerson=(await api('person_create_v1',{display_name:'Directory inviter',contacts:[]})).primary_id;
  await db.query("insert into core.account_links(id,org_id,person_id,account_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,inviterPerson,inviterAccount.id]);await api('role_assign_v1',{person_id:inviterPerson,role:'staff',scope:{center_id:center}});await db.query('delete from core.permission_overrides where org_id=$1 and person_id=$2',[org,inviterPerson]);await api('student_activate_v1',{person_id:ids[1]});
  const hiddenName=await directory(op,{}, {},inviter);assert.equal(hiddenName.items.length,1);assert.equal(hiddenName.items[0].access_detail.display_name,null);assert.deepEqual(hiddenName.items[0].access_detail.delivery,{visibility:'restricted'});
  assert.equal((await directory(op,{query:'Directory invite 1'},{},inviter)).access_summary.total,0);
  const noPerson=await call(inviter,'person_get_v1',{org_id:org,center_id:center,person_id:ids[1]});assert.equal(noPerson.result.ok,false);
  const unauthorized=await call(member,'management_state_get_v1',{org_id:org,center_id:center,operation:linkOp,selector:{operation:linkOp,key:{directory:'center'}},page:{}});assert.equal(unauthorized.result.ok,false);
  const noCenter=await call(owner,'management_state_get_v1',{org_id:org,center_id:null,operation:op,selector:{operation:op,key:{directory:'center'}},page:{}});assert.equal(noCenter.result.ok,false);assert.equal(noCenter.result.error.code,'VALIDATION_FAILED');
 });

});
