import {acceptSessionOffer,asOrganizationManager} from './api-client.mjs';
import './class-duty-management-acceptance.mjs';
import './program-configuration-acceptance.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {authUser,fixturePlatform,must,call,context} from './api-client.mjs';
import {connect} from '../scripts/db.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';

test('Program lifecycle through real Auth -> Edge -> RPC',async t=>{
 const {platform,plan}=await fixturePlatform(),owner=await authUser('program-owner'),outsider=await authUser('program-outsider');
 const account=await must(owner,'account_get_v1');
 const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Program lifecycle',initial_plan_id:plan},key())).primary_id;
 const db=await connect(),rows=async(q,a=[])=>(await db.query(q,a)).rows;
 const scope=b=>({org_id:org,center_id:c1,...b}),mut=(op,b={},k=key(),u=owner)=>must(u,op,scope(b),k);
 const req=(op,b,u=owner,k=key())=>call(u,op,scope(b),k);
 const fail=async(op,b,code,u=owner,k=key())=>{const r=await req(op,b,u,k);assert.equal(r.result.ok,false,JSON.stringify(r.result));assert.equal(r.result.error.code,code,JSON.stringify(r.result));return r;};
 const c1=(await must(owner,'center_create_v1',{org_id:org,name:'Program Istanbul',timezone:'Europe/Istanbul'},key())).primary_id;
 const c2=(await must(owner,'center_create_v1',{org_id:org,name:'Program Berlin',timezone:'Europe/Berlin'},key())).primary_id;
 let fault;
 try{
 const ownerPerson=(await rows('select owner_person_id from core.organizations where id=$1',[org]))[0].owner_person_id;
 for(const c of [c1,c2])await mut('center_manager_assign_v1',{center_id:c,person_id:ownerPerson});
 const pay=await mut('saas_payment_submit_v1',{amount_minor:'1000',currency:'TRY',reference:'synthetic program',occurred_at:new Date().toISOString()});
 await mut('saas_payment_verify_v1',{payment_id:pay.primary_id,accepted:true},key(),platform);
 // Preserve unpaid debts while exercising reservation, attendance and refund lifecycles.
 for(const policy of ['debt_booking','debt_participation'])await mut('policy_publish_v1',{center_id:null,key:policy,value:{kind:'boolean',value:false},effective_at:new Date().toISOString(),mandatory:false});
 const discipline=(await must(owner,'discipline_save_v1',{org_id:org,name:'Program discipline',state:'active'},key())).primary_id;
 for(const c of [c1,c2])await mut('center_discipline_set_v1',{center_id:c,discipline_id:discipline,state:'active'});
 const cls=async(name,c=c1)=>(await mut('class_save_v1',{center_id:c,name,discipline_id:discipline,external_open:true})).primary_id;
 const allDay={weekdays:[1,2,3,4,5,6,7],local_start:'00:00:00',local_end:'24:00:00',valid_from:'2020-01-01'};
 const available=async(kind,id,c=c1)=>mut('availability_save_v1',{center_id:c,resource:{kind,id},rule:allDay});
 async function person(label,role=null,c=c1){
  const p=(await mut('person_create_v1',{center_id:c,display_name:label,contacts:[]})).primary_id;
  await mut('student_activate_v1',{center_id:c,person_id:p});
  if(!role)return {p};
  const u=await authUser(label),a=await must(u,'account_get_v1');
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,a.id,p]);
  const grant=role==='student'?null:await mut(role==='center_manager'?'center_manager_assign_v1':'role_assign_v1',{center_id:c,person_id:p,...(role==='center_manager'?{}:{role,scope:{center_id:c}})});
  return {p,u,a,grant};
 }
 async function instructor(label){
  const a=await person(label,'instructor');await available('person',a.p);
  a.agreement=key();await db.query("insert into core.instructor_agreements(id,org_id,center_id,person_id,discipline_id,format,valid_from,model,terms,state) values($1,$2,$3,$4,$5,'group','2020-01-01','session_fixed',$6,'active')",[a.agreement,org,c1,a.p,discipline,{model:'session_fixed',currency:'TRY',components:[{kind:'session_fixed',amount_minor:'100'}],room_fee:{kind:'free',order:'before_instructor_share'}}]);
  return a;
 }
 const i1=await instructor('program-instructor-one'),i2=await instructor('program-instructor-two'),assistant=await person('program-assistant','assistant'),student=await person('program-student','student'),cm=await person('program-cm','center_manager'),staff=await person('program-staff','staff');
 await available('person',assistant.p);
 const room=(await mut('room_save_v1',{name:'Program room',capacity:10})).primary_id;await available('room',room);
 const class1=await cls('Main program');
 const spec=(extra={})=>({weekdays:[1],local_start:'12:00:00',duration_minutes:60,starts_on:'2027-01-04',ends_on:'2027-02-01',assignments:[],capacity:{total:8},...extra});
 const preview=(cl=class1,s=spec(),c=c1,u=owner)=>must(u,'program_preview_v1',scope({center_id:c,class_id:cl,schedule:s}));
 const token=p=>({id:p.id,token:p.token});
 const apply=async(p,k=key(),c=c1,u=owner)=>{
  const made=await mut('program_apply_v1',{center_id:c,preview:token(p)},k,u);
  if(!made.replayed)for(const teacher of [i1,i2]){
   const session=p.sessions.find(row=>row.assignments.some(a=>a.duty==='instructor'&&a.person_id===teacher.p));
   if(session)await acceptSessionOffer(teacher.u,org,c,teacher.p,session.session_id);
  }
  return made;
 };
 const get=(id,u=owner)=>must(u,'session_get_v1',scope({session_id:id}));
 const change=(id,patch,s='single',extra={})=>must(owner,'session_change_preview_v1',scope({session_id:id,patch,scope:s,reason:'Synthetic accepted change',...extra}));
 const applyChange=(p,k=key())=>mut('session_change_apply_v1',{preview:token(p)},k);
 const interval=(start,end)=>({starts_at:start,ends_at:end});
 const session=async(cl=class1,at='2027-02-08T09:00:00Z',extra={})=>mut('session_create_v1',{class_id:cl,discipline_id:discipline,format:'group',interval:interval(at,new Date(Date.parse(at)+3600000).toISOString()),resources:[],assignments:[],capacity:{total:8},...extra});
 const ledger=async()=>rows('select id,sale_id,reservation_id,state,quantity from core.entitlement_allocations where org_id=$1 order by id',[org]);
 async function counts(){
  const out={};for(const table of ['program_versions','sessions','session_assignments','resource_bookings','operation_receipts','audit_events','entitlement_allocations','notifications','outbox_jobs'])out[table]=(await rows('select count(*)::int n from core.'+table+' where org_id=$1',[org]))[0].n;return out;
 }
 async function inject(action,errcode='P0001'){
  fault='program_'+key().replaceAll('-','');await db.query('create function private.'+fault+"() returns trigger language plpgsql set search_path='' as $$begin raise exception using errcode='"+errcode+"',message='INTEGRITY_VIOLATION';end$$");
  await db.query('create trigger '+fault+" before insert on core.audit_events for each row when(new.org_id='"+org+"'::uuid and new.action='"+action+"') execute function private."+fault+'()');
 }
 async function clearFault(){await db.query('drop trigger '+fault+' on core.audit_events');await db.query('drop function private.'+fault+'()');fault=null;}
 let base,sids;
 let discoveredClass,discoveredProgram;
 const management=(op,k={},extra={},u=owner)=>must(u,'management_state_get_v1',scope({operation:op,selector:{operation:op,key:k},page:{},...extra}));
 await t.test('XREQ-090 session series comes from the exact original finite program',async()=>{
  const cl=await cls('Historical series');
  const original=await preview(cl,spec({weekdays:[1,4],starts_on:'2027-10-04',ends_on:'2027-10-18',
   assignments:[{person_id:i1.p,duty:'instructor'}]}));
  assert.deepEqual(original.blockers,[]);
  const {primary_id:program}=await apply(original);
  const [first,second]=original.sessions.map(x=>x.session_id);
  const series=async (session_id,u=owner)=>(
   await must(u,'session_get_v1',scope({session_id,include_series:true}))
  ).series;
  const expected={kind:'weekly',program_version_id:program,ordinal:1,total:4,weekdays:[1,4],
   local_start:'12:00:00',timezone:'Europe/Istanbul',scheduled_on:'2027-10-04',last_session_on:'2027-10-14'};
  assert.deepEqual(await series(first),expected);
  assert.deepEqual(await series(second,i1.u),{...expected,ordinal:2,scheduled_on:'2027-10-07'});
  assert.equal((await get(first)).series,undefined);
  assert.equal((await must(owner,'session_get_v1',scope({session_id:first,include_series:false}))).series,undefined);
  await fail('session_get_v1',{session_id:first,center_id:c2,include_series:true},'NOT_FOUND');
  await fail('session_get_v1',{session_id:first,include_series:true},'NOT_FOUND',outsider);

  // Move the first occurrence after the second one without changing its slot.
  const moved=await change(first,{interval:interval('2027-10-08T10:00:00Z','2027-10-08T11:00:00Z')});
  assert.deepEqual(moved.blockers,[]);
  await applyChange(moved);
  assert.equal(Date.parse((await get(first)).starts_at),Date.parse('2027-10-08T10:00:00Z'));
  assert.deepEqual(await series(first),expected);

  const newer=await preview(cl,spec({weekdays:[2],local_start:'16:00:00',starts_on:'2027-11-01',ends_on:'2027-11-10'}));
  assert.deepEqual(newer.blockers,[]);
  const {primary_id:newProgram}=await apply(newer);
  assert.deepEqual(await series(newer.sessions[0].session_id),{...expected,program_version_id:newProgram,ordinal:1,total:2,
   weekdays:[2],local_start:'16:00:00',scheduled_on:'2027-11-02',last_session_on:'2027-11-09'});
  assert.deepEqual(await series(first),expected);

  const standalone=(await session(cl,'2027-10-26T09:00:00Z')).primary_id;
  assert.deepEqual(await series(standalone),{kind:'single'});
  const legacy=key(),unverifiedOccurrence=key();
  await db.query(`insert into core.sessions(id,org_id,center_id,class_id,program_id,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state)
   values($1,$2,$3,$4,null,$5,'group','2026-10-04T09:00Z','2026-10-04T10:00Z',4,4,'planned','open'),
   ($6,$2,$3,$4,$7,$5,'group','2027-10-04T09:00Z','2027-10-04T10:00Z',4,4,'planned','open')`,
   [legacy,org,c1,cl,discipline,unverifiedOccurrence,program]);
  assert.deepEqual(await series(legacy),{kind:'unknown'});
  assert.deepEqual(await series(unverifiedOccurrence),{kind:'unknown'});
  // The calendar row makes the same decision without a read per session.
  const kinds=async(start,end,u=owner,extra={include_session_summary:true,include_series:true})=>Object.fromEntries((await must(u,'calendar_get_v1',scope({interval:interval(start,end),page:{limit:200},...extra}))).items.map(x=>[x.id,x.session_summary?.series_kind]));
  const autumn=await kinds('2027-10-01T00:00:00Z','2027-11-15T00:00:00Z');
  for(const id of [first,second,newer.sessions[0].session_id,standalone,unverifiedOccurrence])assert.equal(autumn[id],(await series(id)).kind,id);
  assert.equal(autumn[first],'weekly');assert.equal(autumn[standalone],'single');
  assert.equal((await kinds('2026-10-01T00:00:00Z','2026-10-05T00:00:00Z'))[legacy],'unknown');
  assert.equal((await kinds('2027-10-01T00:00:00Z','2027-11-15T00:00:00Z',i1.u))[second],'weekly');
  assert.equal((await kinds('2027-10-01T00:00:00Z','2027-11-15T00:00:00Z',owner,{include_session_summary:true}))[first],undefined);
  await fail('calendar_get_v1',{interval:interval('2027-10-01T00:00:00Z','2027-11-15T00:00:00Z'),page:{limit:1},include_series:true},'VALIDATION_FAILED');
  await db.query("update core.sessions set starts_at='2026-10-08T10:00Z',ends_at='2026-10-08T11:00Z' where org_id=$1 and id=$2",[org,first]);
  assert(Date.parse((await get(first)).ends_at)<Date.now());
  assert.deepEqual(await series(first),expected);
 });
 await t.test('preview is business-read-only; apply creates finite program, duties, bookings, and existing reads expose it',async()=>{
  await mut('class_assignment_set_v1',{class_id:class1,person_id:i1.p,duty:'instructor'});
  const before=await counts();base=await preview(class1,spec({room_id:room}));assert.deepEqual(base.blockers,[]);assert.deepEqual(await counts(),before);
  assert.equal(base.sessions.length,4);assert.deepEqual(base.sessions.map(x=>x.interval.starts_at),['2027-01-04T09:00:00+00:00','2027-01-11T09:00:00+00:00','2027-01-18T09:00:00+00:00','2027-01-25T09:00:00+00:00']);
  assert(base.sessions.every(x=>x.assignments[0].agreement_id===i1.agreement));
  for(const item of base.class_assignments)assert.equal(item.subscriber_number,(await rows('select private.subscriber_number($1,$2) n',[org,item.person_id]))[0].n);
  assert.equal(base.class_assignments[0].version,1);assert.equal(base.class_version,2);
  const k=key(),made=await apply(base,k);sids=base.sessions.map(x=>x.session_id);assert.equal(made.related.length,4);
  assert.equal((await apply(base,k)).replayed,true);await fail('program_apply_v1',{preview:{id:base.id,token:'changed-token-value'}},'IDEMPOTENCY_PAYLOAD_MISMATCH',owner,k);
  await fail('program_apply_v1',{preview:token(base)},'PREVIEW_STALE');
  const cal=await must(owner,'calendar_get_v1',scope({interval:interval('2027-01-01T00:00:00Z','2027-02-01T00:00:00Z'),page:{}}));
  assert.deepEqual(cal.items.map(x=>x.id),sids);assert.equal((await get(sids[0])).assignments[0].person_id,i1.p);
  assert.equal((await get(sids[0],i1.u)).id,sids[0]);assert(!('class_assignments' in await get(sids[0],i1.u)));
  assert.deepEqual((await must(i1.u,'reservation_list_v1',scope({session_id:sids[0],page:{}}))).items,[]);
  assert.equal((await rows('select count(*)::int n from core.resource_bookings where org_id=$1 and session_id=any($2) and state=\'active\'',[org,sids]))[0].n,8);
 });
 await t.test('new login discovers classes, reads live version and reuses the saved wire program through a fresh preview',async()=>{
  await cls('Discoverable class');
  const {env}=context();
  const loginOwner=async()=>{
   const response=await fetch(env.API_URL+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:env.ANON_KEY,'content-type':'application/json'},body:JSON.stringify({email:owner.email,password:owner.password}),signal:AbortSignal.timeout(60000)});
   assert.equal(response.ok,true);const login=await response.json();return {...owner,jwt:login.access_token};
  };
  const fresh=await loginOwner();
  const found=(await management('class_save_v1',{}, {},fresh)).items.find(x=>x.current.values.name==='Discoverable class');assert(found);
  discoveredClass=found.entity.id;assert.equal(found.versions[0].version,1);
  const detail=(await management('class_save_v1',{class_id:discoveredClass},{},fresh)).items[0];assert.deepEqual(detail.current.values,found.current.values);
  const values={...detail.current.values,name:'Discovered and edited',expected_version:detail.versions[0].version};
  assert.equal((await mut('class_save_v1',values,key(),fresh)).version,2);
  await fail('class_save_v1',values,'VERSION_CONFLICT',fresh);
  assert.equal((await management('class_save_v1',{class_id:discoveredClass},{},fresh)).items[0].current.values.name,values.name);
  const schedule=spec({room_id:room,starts_on:'2027-08-02',ends_on:'2027-08-16',local_start:'06:00:00',capacity:{total:8,categories:{male:4,female:4}}});
  const p=await preview(discoveredClass,schedule,c1,fresh);assert.deepEqual(p.blockers,[]);discoveredProgram=(await apply(p,key(),c1,fresh)).primary_id;
  const reopened=await loginOwner();
  const before=await counts(),saved=await management('program_preview_v1',{class_id:discoveredClass},{},reopened);
  assert.deepEqual(await counts(),before);assert.equal(saved.items.length,1);
  const item=saved.items[0];assert.equal(item.entity.id,discoveredProgram);assert.equal(item.current.values.program_id,discoveredProgram);
  assert.equal(item.current.values.timezone,'Europe/Istanbul');assert.deepEqual(item.current.values.schedule,schedule);
  assert.deepEqual(item.versions.map(x=>[x.entity.type,x.version]),[['program_versions',1],['classes',2]]);
  const reused=await preview(discoveredClass,item.current.values.schedule,c1,fresh);assert(reused.blockers.some(x=>x.code==='RESOURCE_CONFLICT'));
  const moved=await preview(discoveredClass,{...item.current.values.schedule,starts_on:'2027-08-16',ends_on:'2027-08-30'},c1,fresh);assert.deepEqual(moved.blockers,[]);await apply(moved,key(),c1,fresh);
  const unchanged=await management('program_preview_v1',{class_id:discoveredClass,program_id:discoveredProgram},{},fresh);
  assert.deepEqual(unchanged.items[0].current.values.schedule,schedule);assert.equal(unchanged.items[0].versions[0].version,1);
 });
 await t.test('class/program discovery scopes, pagination and legacy snapshots never grant write authority',async()=>{
  await cls('Paginated class');
  await db.query("update core.classes set created_at='2026-01-01T00:00:00Z' where org_id=$1 and center_id=$2",[org,c1]);
  const all=await management('class_save_v1'),ids=[];let cursor;
  do{const page=await management('class_save_v1',{}, {page:{limit:1,...(cursor?{cursor}:{})}});assert.equal(page.items.length,1);ids.push(page.items[0].entity.id);cursor=page.next_cursor;}while(cursor);
  assert.deepEqual(ids,all.items.map(x=>x.entity.id));assert.deepEqual(ids,[...ids].sort());
  assert.equal((await management('class_save_v1',{discipline_id:discipline})).items.length,ids.length);
  assert.deepEqual((await management('class_save_v1',{class_id:key()})).items,[]);
  const first=await management('class_save_v1',{}, {page:{limit:1}});assert(first.next_cursor);
  await fail('management_state_get_v1',{operation:'class_save_v1',selector:{operation:'class_save_v1',key:{discipline_id:discipline}},page:{cursor:first.next_cursor}},'VALIDATION_FAILED');
  await fail('management_state_get_v1',{operation:'class_save_v1',selector:{operation:'class_save_v1',key:{}},page:{cursor:first.next_cursor}},'VALIDATION_FAILED',cm.u);
  await fail('management_state_get_v1',{operation:'class_save_v1',selector:{operation:'class_save_v1',key:{}},page:{cursor:'bad'}},'VALIDATION_FAILED');
  await fail('management_state_get_v1',{operation:'class_save_v1',selector:{operation:'class_save_v1',key:{}},page:{sort:'display_name_asc'}},'VALIDATION_FAILED');
  for(const u of [student.u,i1.u,staff.u,outsider])for(const [op,k] of [['class_save_v1',{}],['program_preview_v1',{class_id:discoveredClass}]])await fail('management_state_get_v1',{operation:op,selector:{operation:op,key:k}},u===outsider?'NOT_FOUND':'FORBIDDEN',u);
  assert.deepEqual((await management('class_save_v1',{class_id:discoveredClass},{center_id:c2})).items,[]);
  await fail('management_state_get_v1',{center_id:c2,operation:'program_preview_v1',selector:{operation:'program_preview_v1',key:{class_id:discoveredClass}}},'NOT_FOUND');
  await fail('management_state_get_v1',{operation:'class_save_v1',entity:{type:'classes',id:key()},selector:{operation:'class_save_v1',key:{class_id:discoveredClass}}},'NOT_FOUND');
  const programs=await management('program_preview_v1',{class_id:discoveredClass},{page:{limit:1}});assert(programs.next_cursor);
  const second=await management('program_preview_v1',{class_id:discoveredClass},{page:{limit:1,cursor:programs.next_cursor}});assert.equal(second.items.length,1);assert.equal(second.next_cursor,null);assert.notEqual(second.items[0].entity.id,programs.items[0].entity.id);assert.equal(second.as_of,programs.as_of);
  const legacy=key();await db.query("insert into core.program_versions(id,org_id,center_id,class_id,weekdays,local_start,duration_minutes,starts_on,ends_on,state) values($1,$2,$3,$4,array[1], '06:00:00',60,'2026-01-01','2026-02-01','active')",[legacy,org,c1,discoveredClass]);
  const old=(await management('program_preview_v1',{class_id:discoveredClass,program_id:legacy})).items[0];assert(old);assert.equal('schedule' in old.current.values,false);assert.equal('timezone' in old.current.values,false);
  const programOperation='program_preview_v1',selected={class_ids:[class1,discoveredClass]};
  const mainPrograms=await management(programOperation,{class_id:class1});
  const discoveredPrograms=await management(programOperation,{class_id:discoveredClass});
  const combined=await management(programOperation,selected,{page:{limit:1}});
  assert.equal(combined.items.length,1);assert(combined.next_cursor);
  const rest=await management(programOperation,selected,{page:{limit:200,cursor:combined.next_cursor}});
  assert.equal(rest.next_cursor,null);assert.equal(rest.as_of,combined.as_of);
  const entries=items=>items.map(({as_of,...item})=>[item.entity.id,item]).sort(([a],[b])=>a.localeCompare(b));
  assert.deepEqual(entries([...combined.items,...rest.items]),entries([...mainPrograms.items,...discoveredPrograms.items]));
  const combinedRequest=(selectedKey,extra={})=>({operation:programOperation,selector:{operation:programOperation,key:selectedKey},page:{},...extra});
  await fail('management_state_get_v1',combinedRequest({class_id:discoveredClass},{page:{cursor:combined.next_cursor}}),'VALIDATION_FAILED');
  await fail('management_state_get_v1',combinedRequest(selected,{page:{cursor:combined.next_cursor}}),'VALIDATION_FAILED',cm.u);
  await fail('management_state_get_v1',combinedRequest(selected),'FORBIDDEN',i1.u);
  await fail('management_state_get_v1',combinedRequest(selected,{center_id:c2}),'NOT_FOUND');
  await fail('management_state_get_v1',combinedRequest({class_ids:[class1,key()]}),'NOT_FOUND');
  await fail('management_state_get_v1',combinedRequest({class_id:class1,...selected}),'VALIDATION_FAILED');
  const everyClass={all_classes:true},centerPrograms=[];let pageCursor;
  do{const page=await management(programOperation,everyClass,{page:{limit:2,...(pageCursor?{cursor:pageCursor}:{})}});centerPrograms.push(...page.items);pageCursor=page.next_cursor;}while(pageCursor);
  const classPages=await Promise.all(ids.map(class_id=>management(programOperation,{class_id},{page:{limit:200}})));
  assert.deepEqual(entries(centerPrograms),entries(classPages.flatMap(page=>page.items)));
  await fail('management_state_get_v1',combinedRequest({...everyClass,...selected}),'VALIDATION_FAILED');
  await fail('management_state_get_v1',combinedRequest({all_classes:false}),'VALIDATION_FAILED');
  await fail('management_state_get_v1',combinedRequest(everyClass),'FORBIDDEN',i1.u);
  await fail('management_state_get_v1',combinedRequest(everyClass),'NOT_FOUND',outsider);
  assert.deepEqual((await management(programOperation,everyClass,{center_id:c2})).items,[]);
  const originalFeatures=(await rows('select features from core.saas_plan_versions where id=$1',[plan]))[0].features;
  try{
   await db.query("update core.saas_plan_versions set features=array_remove(features,'F10') where id=$1",[plan]);
   for(const [op,k] of [['class_save_v1',{}],['program_preview_v1',{class_id:discoveredClass}]])await fail('management_state_get_v1',{operation:op,selector:{operation:op,key:k}},'PLAN_FEATURE_UNAVAILABLE');
   await db.query("update core.saas_plan_versions set features=array_remove($2::text[],'F08') where id=$1",[plan,originalFeatures]);
   await fail('management_state_get_v1',{operation:'program_preview_v1',selector:{operation:'program_preview_v1',key:{class_id:discoveredClass}}},'PLAN_FEATURE_UNAVAILABLE');
  }finally{await db.query('update core.saas_plan_versions set features=$2 where id=$1',[plan,originalFeatures]);}
 });
 await t.test('Studio opening reads instructors with people, center availability and agreements without knowing identifiers',async()=>{
  const read=(op,k,extra={},u=owner)=>must(u,'management_state_get_v1',scope({operation:op,selector:{operation:op,key:k},page:{},...extra}));
  const rejects=(op,k,code,extra={},u=owner)=>fail('management_state_get_v1',{operation:op,selector:{operation:op,key:k},page:{},...extra},code,u);
  const plainItem=({as_of,...item})=>item,byId=items=>items.map(plainItem).sort((a,b)=>a.entity.id.localeCompare(b.entity.id));
  const roles={role:'instructor',scope:{center_id:c1}},role='role_assign_v1';
  const plain=await read(role,roles),full=await read(role,{...roles,include_person:true});
  assert(plain.items.length>=2);assert(plain.items.every(item=>!('person' in item)));
  assert.deepEqual(byId(full.items.map(({person:_person,...item})=>item)),byId(plain.items));
  for(const reader of [owner,cm.u])for(const item of (await read(role,{...roles,include_person:true},{},reader)).items){
   assert.deepEqual(item.person,await must(reader,'person_get_v1',scope({person_id:item.current.values.person_id})));
  }
  const first=await read(role,{...roles,include_person:true},{page:{limit:1}});assert(first.next_cursor);assert.equal(first.items[0].person.id,first.items[0].current.values.person_id);
  await rejects(role,roles,'VALIDATION_FAILED',{page:{cursor:first.next_cursor}});
  await rejects(role,{...roles,include_person:true},'FORBIDDEN',{},i1.u);
  await rejects(role,{...roles,include_person:true},'NOT_FOUND',{},outsider);

  const closed=await person('program-closed-resource');await available('person',closed.p);
  await db.query("update core.center_relationships set state='inactive' where org_id=$1 and person_id=$2",[org,closed.p]);
  const slot=n=>interval(`2029-03-0${n}T09:00:00Z`,`2029-03-0${n}T10:00:00Z`);
  const centerVersion=async()=>Number((await rows('select version from core.centers where id=$1',[c1]))[0].version);
  const owned=[{kind:'center',id:c1},{kind:'room',id:room},{kind:'person',id:i1.p}];
  for(const [n,resource] of owned.entries())await mut('availability_exception_save_v1',{resource,interval:slot(n+1),reason:'Center read',expected_version:await centerVersion()});
  for(const op of ['availability_save_v1','availability_exception_save_v1']){
   const table=op==='availability_save_v1'?'availability_rules':'availability_exceptions';
   const resources=(await rows(`select distinct resource_kind kind,resource_id id from core.${table} where org_id=$1 and center_id=$2 and resource_id<>$3`,[org,c1,closed.p]));
   const expected=await Promise.all(resources.map(resource=>read(op,{resource},{page:{limit:200}}))),gathered=[];let cursor;
   do{const page=await read(op,{all_resources:true},{page:{limit:2,...(cursor?{cursor}:{})}});gathered.push(...page.items);cursor=page.next_cursor;}while(cursor);
   assert(gathered.length>=3);assert.deepEqual(byId(gathered),byId(expected.flatMap(page=>page.items)));
   assert(gathered.every(item=>item.current.values.resource.id!==closed.p));
   await rejects(op,{all_resources:true,resource:owned[1]},'VALIDATION_FAILED');
   await rejects(op,{all_resources:false},'VALIDATION_FAILED');
   await rejects(op,{all_resources:true},'FORBIDDEN',{},i1.u);
   await rejects(op,{all_resources:true},'NOT_FOUND',{},outsider);
   assert.deepEqual((await read(op,{all_resources:true},{center_id:c2})).items,[]);
  }
  await rejects('availability_exception_save_v1',{all_resources:true,impact_interval:slot(1)},'VALIDATION_FAILED');

  const list='instructor_agreements_list_v1',agreements=(body,u=owner)=>must(u,list,scope({page:{},...body}));
  const selected=await agreements({person_ids:[i1.p,i2.p]}),everyone=await agreements({all_people:true});
  assert.deepEqual(everyone.items,selected.items);assert.equal(everyone.items.length,2);
  const agreementPage=await agreements({all_people:true,page:{limit:1}});assert(agreementPage.next_cursor);
  assert.deepEqual((await agreements({all_people:true,page:{limit:1,cursor:agreementPage.next_cursor}})).items,everyone.items.slice(1));
  await fail(list,{person_ids:[i1.p,i2.p],page:{limit:1,cursor:agreementPage.next_cursor}},'VALIDATION_FAILED');
  await fail(list,{all_people:true,person_id:i1.p,page:{}},'VALIDATION_FAILED');
  await fail(list,{all_people:true,page:{}},'FORBIDDEN',i1.u);
  await fail(list,{all_people:true,page:{}},'NOT_FOUND',outsider);
  assert.deepEqual((await agreements({all_people:true,center_id:c2})).items,[]);
 });
 await t.test('role/tenant scopes, wrong actor and wrong center cannot apply or replay a program',async()=>{
  const cl=await cls('Authority'),p=await preview(cl,spec({local_start:'18:00:00'}));
  for(const u of [student.u,i1.u,staff.u])await fail('program_preview_v1',{class_id:cl,schedule:spec()},'FORBIDDEN',u);
  await fail('program_preview_v1',{class_id:cl,schedule:spec()},'NOT_FOUND',outsider);
  await fail('program_preview_v1',{center_id:c2,class_id:cl,schedule:spec()},'NOT_FOUND');
  await fail('program_preview_v1',{center_id:c2,class_id:cl,schedule:spec()},'FORBIDDEN',cm.u);
  await fail('program_apply_v1',{preview:token(p)},'PREVIEW_STALE',cm.u);
  await fail('program_apply_v1',{center_id:c2,preview:token(p)},'PREVIEW_STALE');
  const foreignAccount=await must(outsider,'account_get_v1'),foreignOrg=(await must(platform,'organization_create_v1',{verified_account_id:foreignAccount.id,name:'Foreign program',initial_plan_id:plan},key())).primary_id;
  await fail('program_preview_v1',{org_id:foreignOrg,class_id:cl,schedule:spec()},'NOT_FOUND',outsider);
  const p2=await preview(cl,spec({local_start:'19:00:00'}),c1,cm.u),k=key();await apply(p2,k,c1,cm.u);
  await mut('center_manager_revoke_v1',{person_id:cm.p,expected_version:1,reason:'Synthetic live revoke'});
  await fail('management_state_get_v1',{operation:'class_save_v1',selector:{operation:'class_save_v1',key:{class_id:discoveredClass}}},'FORBIDDEN',cm.u);
  await fail('program_apply_v1',{preview:token(p2)},'FORBIDDEN',cm.u,k);
  await fail('session_capacity_set_v1',{session_id:sids[0],expected_version:1,capacity:{total:1},reason:'Denied'},'FORBIDDEN',cm.u);
  await mut('center_manager_revoke_v1',{center_id:c2,person_id:ownerPerson,expected_version:1,reason:'Synthetic second center revoke'});
  await asOrganizationManager(db,org,ownerPerson,async()=>{
   await fail('program_preview_v1',{center_id:c2,class_id:cl,schedule:spec()},'FORBIDDEN');
  });
  await mut('center_manager_assign_v1',{center_id:c2,person_id:ownerPerson});
 });
 await t.test('stale preview detects configuration, expiration, token and session versions without partial writes',async()=>{
  const cl=await cls('Stale'),p=await preview(cl,spec({local_start:'20:00:00'}));await available('person',i2.p);
  const n=await counts();await fail('program_apply_v1',{preview:token(p)},'PREVIEW_STALE');assert.deepEqual(await counts(),n);
  const p2=await preview(cl,spec({local_start:'20:00:00'}));await db.query("update private.preview_payloads set expires_at=now()-interval '1 second' where preview_id=$1",[p2.id]);
  await fail('program_apply_v1',{preview:token(p2)},'PREVIEW_STALE');
  const p3=await change(sids[0],{capacity:{total:6}});
  await mut('session_capacity_set_v1',{session_id:sids[0],expected_version:(await get(sids[0])).version,capacity:{total:7},reason:'Concurrent manager'});
  await fail('session_change_apply_v1',{preview:token(p3)},'PREVIEW_STALE');
 });
 await t.test('an unrelated student and session keep an open session preview valid',async()=>{
  const own=(await session(null,'2027-05-03T09:00:00Z')).primary_id,p=await change(own,{capacity:{total:5}});assert.deepEqual(p.blockers,[]);
  await person('unrelated-preview');await session(null,'2027-05-04T09:00:00Z');
  await applyChange(p);
  const cancel=await must(owner,'session_cancel_preview_v1',scope({session_id:own,reason:'Unrelated writes'}));await session(null,'2027-05-05T09:00:00Z');
  await mut('session_cancel_apply_v1',{preview:token(cancel)});assert.equal((await get(own)).state,'cancelled');
 });
 await t.test('availability, legacy assignments and ordinary session writer share global resource conflict checks',async()=>{
  const cl=await cls('Conflicts'),p=await preview(cl,spec({room_id:room}));assert.equal(p.blockers[0].code,'RESOURCE_CONFLICT');
  const before=await counts();await fail('program_apply_v1',{preview:token(p)},'RESOURCE_CONFLICT');assert.deepEqual(await counts(),before);
  await fail('session_create_v1',{class_id:cl,discipline_id:discipline,format:'group',interval:interval('2027-01-04T09:15:00Z','2027-01-04T10:15:00Z'),resources:[{kind:'room',id:room}],assignments:[],capacity:{total:1}},'RESOURCE_CONFLICT');
  const adjacent=await preview(cl,spec({room_id:room,local_start:'13:00:00'}));assert.deepEqual(adjacent.blockers,[]);await apply(adjacent);
  const unavailable=(await mut('room_save_v1',{name:'No availability',capacity:10})).primary_id;
  assert.equal((await preview(cl,spec({room_id:unavailable,local_start:'16:00:00'}))).blockers[0].code,'POLICY_NOT_CONFIGURED');
  await available('room',unavailable);
  await mut('availability_exception_save_v1',{resource:{kind:'room',id:unavailable},interval:interval('2027-01-04T12:00:00Z','2027-01-04T14:00:00Z'),reason:'Synthetic exception',expected_version:Number((await rows('select version from core.centers where id=$1',[c1]))[0].version)});
  assert.equal((await preview(cl,spec({room_id:unavailable,local_start:'16:00:00'}))).blockers[0].code,'RESOURCE_CONFLICT');
 });
 await t.test('two centers competing for the same instructor get one booking and can use adjacent hours',async()=>{
  const teacher=await person('program-shared-instructor','instructor');
  await mut('student_activate_v1',{center_id:c2,person_id:teacher.p});
  await mut('role_assign_v1',{center_id:c2,person_id:teacher.p,role:'instructor',scope:{center_id:c2}});
  for(const center of [c1,c2])await available('person',teacher.p,center);
  const first=interval('2027-06-10T08:00:00Z','2027-06-10T09:00:00Z');
  const input={discipline_id:discipline,format:'group',interval:first,resources:[{kind:'person',id:teacher.p}],assignments:[],capacity:{total:1}};
  const centers=[c1,c2];
  const attempts=await Promise.all(centers.map(center_id=>req('session_create_v1',{...input,center_id})));
  const accepted=attempts.filter(call=>call.result.ok),rejected=attempts.filter(call=>!call.result.ok);
  assert.equal(accepted.length,1,JSON.stringify(attempts.map(call=>call.result)));
  assert.deepEqual(rejected.map(call=>call.result.error.code),['RESOURCE_CONFLICT']);
  const otherCenter=centers[attempts.indexOf(rejected[0])];
  await mut('session_create_v1',{...input,center_id:otherCenter,interval:interval(first.ends_at,'2027-06-10T10:00:00Z')});
  const bookings=await rows("select center_id,starts_at,ends_at from core.resource_bookings where org_id=$1 and resource_kind='person' and resource_id=$2 and state='active' order by starts_at",[org,teacher.p]);
  assert.equal(bookings.length,2);
  assert.deepEqual(bookings.map(row=>row.center_id),[centers[attempts.indexOf(accepted[0])],otherCenter]);
  assert.equal(+bookings[0].ends_at,+bookings[1].starts_at);
 });
 await t.test('local date boundaries, DST gaps/folds and explicit offsets are deterministic',async()=>{
  const cl=await cls('Berlin DST',c2),fold=spec({weekdays:[7],local_start:'02:30:00',duration_minutes:15,starts_on:'2027-10-31',ends_on:'2027-11-01'});
  await fail('program_preview_v1',{center_id:c2,class_id:cl,schedule:{...fold,starts_on:'2027-03-28',ends_on:'2027-03-29'}},'VALIDATION_FAILED');
  await fail('program_preview_v1',{center_id:c2,class_id:cl,schedule:fold},'VALIDATION_FAILED');
  await fail('program_preview_v1',{center_id:c2,class_id:cl,schedule:{...fold,offset_choices:[{date:'2027-10-31',offset_minutes:90}]}},'VALIDATION_FAILED');
  const p=await preview(cl,{...fold,offset_choices:[{date:'2027-10-31',offset_minutes:120}]},c2);assert.deepEqual(p.blockers,[]);assert.equal(Date.parse(p.sessions[0].interval.starts_at),Date.parse('2027-10-31T00:30:00Z'));await apply(p,key(),c2);
  const p2=await preview(cl,{...fold,offset_choices:[{date:'2027-10-31',offset_minutes:60}]},c2);assert.equal(Date.parse(p2.sessions[0].interval.starts_at),Date.parse('2027-10-31T01:30:00Z'));await apply(p2,key(),c2);
  await fail('program_preview_v1',{class_id:class1,schedule:spec({local_start:'25:00:00'})},'VALIDATION_FAILED');
  await fail('program_preview_v1',{class_id:class1,schedule:spec({starts_on:'2027-02-01',ends_on:'2027-01-01'})},'VALIDATION_FAILED');
  const transition=await preview(cl,spec({weekdays:[7],local_start:'12:00:00',starts_on:'2027-03-21',ends_on:'2027-04-05'}),c2);assert.deepEqual(transition.sessions.map(x=>new Date(x.interval.starts_at).getUTCHours()),[11,10,10]);await apply(transition,key(),c2);
  const anchor=transition.sessions[0].session_id;
  const cp=await must(owner,'session_change_preview_v1',scope({center_id:c2,session_id:anchor,patch:{interval:interval('2027-03-21T12:00:00Z','2027-03-21T13:00:00Z')},scope:'this_and_future',reason:'Wall time shift'}));
  assert.deepEqual(cp.sessions.map(x=>new Date(x.interval.starts_at).getUTCHours()),[12,11,11]);await mut('session_change_apply_v1',{center_id:c2,preview:token(cp)});
  assert.equal(cp.notify_member_count,0);const details=async op=>(await rows('select private.audit_detail_changes(a.org_id,a.action,a.subject_table,a.subject_id,a.diff) v from core.audit_events a where a.org_id=$1 and a.action=$2 order by a.created_at desc,a.id desc limit 1',[org,op]))[0].v;
  const moved=await details('session_change_apply_v1');assert.deepEqual(moved.map(x=>x.field),['starts_at','ends_at']);
  assert.equal(Date.parse(moved[0].new_value)-Date.parse(moved[0].old_value),3600000);assert.equal(Date.parse(moved[1].new_value)-Date.parse(moved[1].old_value),3600000);
 });
 await t.test('idempotent concurrent program apply and optimistic session writes admit one committed effect',async()=>{
  const cl=await cls('Races'),p=await preview(cl,spec({local_start:'21:00:00'})),k=key();
  const replies=await Promise.all([apply(p,k),apply(p,k)]);assert.equal(replies.filter(x=>x.replayed).length,1);assert.equal(replies[0].primary_id,replies[1].primary_id);
  const id=p.sessions[0].session_id,results=await Promise.all([1,2].map(n=>req('session_capacity_set_v1',{session_id:id,expected_version:1,capacity:{total:n},reason:'Version race'})));
  assert.equal(results.filter(x=>x.result.ok).length,1,JSON.stringify(results));assert.equal(results.find(x=>!x.result.ok).result.error.code,'VERSION_CONFLICT');assert.equal((await get(id)).version,2);
  const p2=await preview(cl,spec({local_start:'22:00:00'})),r=await Promise.all([req('program_apply_v1',{preview:token(p2)}),req('program_apply_v1',{preview:token(p2)})]);assert.equal(r.filter(x=>x.result.ok).length,1);assert.equal(r.find(x=>!x.result.ok).result.error.code,'PREVIEW_STALE');
 });
 await t.test('late failure rolls back complete program, preview state, receipt, audit and outbox; same key retries',async()=>{
  const cl=await cls('Rollback'),p=await preview(cl,spec({local_start:'23:00:00'})),before=await counts(),k=key();
  await inject('program_apply_v1');await fail('program_apply_v1',{preview:token(p)},'INTEGRITY_VIOLATION',owner,k);
  assert.deepEqual(await counts(),before);assert.equal((await rows('select state from core.previews where id=$1',[p.id]))[0].state,'current');
  assert.equal((await rows('select count(*)::int n from core.operation_receipts where org_id=$1 and key_hash=$2',[org,createHash('sha256').update(k).digest('hex')]))[0].n,0);
  await clearFault();assert.equal((await apply(p,k)).related.length,4);
 });
 let reservation,sale;
 await t.test('a single change leaves unassigned siblings at their creation version',async()=>{
  const p=await preview(await cls('Unassigned siblings'),spec({local_start:'13:00:00'}));
  await apply(p);
  const sids=p.sessions.map(row=>row.session_id),s=await get(sids[0]),cp=await change(sids[0],{capacity:{total:7}});
  assert.equal(s.assignments.length,0);
  assert.deepEqual(cp.blockers,[]);await applyChange(cp);assert.equal((await get(sids[0])).version,s.version+1);assert.equal((await get(sids[1])).version,1);
 });
 await t.test('existing reservation and entitlement identity survive single time/resource edits and capacity below occupancy',async()=>{
  await mut('policy_publish_v1',{center_id:null,key:'student_cancel_group',mandatory:true,effective_at:'2020-01-01T00:00:00Z',value:{kind:'cancellation',terms:{cutoff_minutes:0,before_cutoff:'release',after_cutoff:'consume',no_show:'consume'}}});
  await mut('policy_publish_v1',{center_id:null,key:'reservation_window',mandatory:true,effective_at:new Date().toISOString(),value:{kind:'window',opens_minutes_before:10000000,closes_minutes_before:0,manager_exception:false}});
  const terms={name:'Program synthetic credits',kind:'credits',booking_mode:'flexible',credits:10,price_minor:'1000',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]};
  const pv=(await mut('product_publish_v1',{terms})).primary_id,p=await mut('sale_preview_v1',{person_id:student.p,product_version_id:pv,start_date:'2027-01-01',end_date:'2027-02-15'});sale=(await mut('sale_apply_v1',{preview:token(p)})).primary_id;
  reservation=(await mut('reservation_create_v1',{session_id:sids[0],person_id:student.p,mode:'flexible',source_sale_id:sale})).primary_id;
  const before=await ledger(),s=await get(sids[0]),cp=await change(sids[0],{interval:interval('2027-01-04T08:00:00Z','2027-01-04T09:00:00Z')});
  assert.deepEqual(cp.blockers,[]);await applyChange(cp);assert.equal((await get(sids[0])).version,s.version+1);assert.equal((await get(sids[1])).version,2);
  assert.deepEqual(await ledger(),before);assert.equal((await rows('select session_id,state from core.reservations where id=$1',[reservation]))[0].session_id,sids[0]);
  const v=await get(sids[0]);await mut('session_capacity_set_v1',{session_id:sids[0],expected_version:v.version,capacity:{total:0},reason:'Preserve existing reservation'});
  assert.equal((await rows('select state from core.reservations where id=$1',[reservation]))[0].state,'active');assert.deepEqual(await ledger(),before);
  const other=await person('program-second-student');await fail('reservation_create_v1',{session_id:sids[0],person_id:other.p,mode:'flexible',source_sale_id:sale},'CAPACITY_FULL');
  const tooLate=await change(sids[0],{interval:interval('2027-03-01T08:00:00Z','2027-03-01T09:00:00Z')});assert.equal(tooLate.blockers[0].code,'ENTITLEMENT_UNAVAILABLE');
  const beforeFail=await counts();await fail('session_change_apply_v1',{preview:token(tooLate)},'ENTITLEMENT_UNAVAILABLE');assert.deepEqual(await counts(),beforeFail);assert.deepEqual(await ledger(),before);
  const own=await must(student.u,'reservation_list_v1',scope({page:{}}));assert.equal(own.items[0].id,reservation);assert.equal((await get(sids[0],student.u)).starts_at,'2027-01-04T08:00:00+00:00');
 });
 await t.test('session and class duty changes validate agreements, preserve explicit overrides, and never grant login roles',async()=>{
  const cl=await cls('Duty changes'),p=await preview(cl,spec({local_start:'15:00:00',assignments:[{person_id:i2.p,duty:'instructor'}]}));await apply(p);
  const ids=p.sessions.map(x=>x.session_id),a=await mut('class_assignment_set_v1',{class_id:cl,person_id:assistant.p,duty:'assistant'});
  assert.equal(a.related.length,4);assert((await get(ids[0])).assignments.some(x=>x.person_id===assistant.p));
  await fail('class_assignment_set_v1',{class_id:cl,person_id:assistant.p,duty:'assistant'},'VERSION_CONFLICT');
  await fail('class_assignment_set_v1',{class_id:cl,person_id:i1.p,duty:'assistant',expected_version:1},'VERSION_CONFLICT');
  let s=await get(ids[0]);await mut('session_assignment_set_v1',{session_id:ids[0],expected_version:s.version,person_id:assistant.p,duty:'assistant',state:'inactive'});
  assert(!(await get(ids[0])).assignments.some(x=>x.person_id===assistant.p));
  await mut('class_assignment_set_v1',{class_id:cl,person_id:assistant.p,duty:'assistant',state:'inactive',expected_version:1});
  await mut('class_assignment_set_v1',{class_id:cl,person_id:assistant.p,duty:'assistant',state:'active',expected_version:2});
  assert(!(await get(ids[0])).assignments.some(x=>x.person_id===assistant.p));assert((await get(ids[1])).assignments.some(x=>x.person_id===assistant.p));
  const cp=await change(ids[1],{assignments:[]});assert.deepEqual(cp.blockers,[]);await applyChange(cp);
  await mut('class_assignment_set_v1',{class_id:cl,person_id:assistant.p,duty:'assistant',state:'inactive',expected_version:3});assert.deepEqual((await get(ids[1])).assignments,[]);
  s=await get(ids[1]);const noPay=await person('program-no-agreement');await available('person',noPay.p);
  await fail('session_assignment_set_v1',{session_id:ids[1],expected_version:s.version,person_id:noPay.p,duty:'instructor'},'POLICY_NOT_CONFIGURED');
  await fail('session_assignment_set_v1',{session_id:ids[1],expected_version:s.version,person_id:i2.p,duty:'instructor',agreement_id:i1.agreement},'POLICY_NOT_CONFIGURED');
  const offline=await person('program-offline');await available('person',offline.p);await mut('session_assignment_set_v1',{session_id:ids[1],expected_version:s.version,person_id:offline.p,duty:'assistant'});
  assert.equal((await rows("select count(*)::int n from core.role_assignments where org_id=$1 and person_id=$2 and state='active'",[org,offline.p]))[0].n,0);
  const v=(await get(sids[0])).version;await available('person',student.p);await fail('session_assignment_set_v1',{session_id:sids[0],expected_version:v,person_id:student.p,duty:'assistant'},'ASSISTANT_PARTICIPANT_CONFLICT');
 });
 await t.test('class batch failure restores class, assignments and every occurrence version',async()=>{
  const cl=await cls('Class rollback'),p=await preview(cl,spec({local_start:'17:00:00'}));await apply(p);
  const before=await rows('select id,version,assignment_mode from core.sessions where org_id=$1 and class_id=$2 order by id',[org,cl]),classBefore=await rows('select version from core.classes where id=$1',[cl]),n=await counts(),k=key();
  await inject('class_assignment_set_v1');await fail('class_assignment_set_v1',{class_id:cl,person_id:assistant.p,duty:'assistant'},'INTEGRITY_VIOLATION',owner,k);
  assert.deepEqual(await counts(),n);assert.deepEqual(await rows('select id,version,assignment_mode from core.sessions where org_id=$1 and class_id=$2 order by id',[org,cl]),before);assert.deepEqual(await rows('select version from core.classes where id=$1',[cl]),classBefore);
  await clearFault();assert.equal((await mut('class_assignment_set_v1',{class_id:cl,person_id:assistant.p,duty:'assistant'},k)).related.length,4);
 });
 await t.test('this-and-future protects terminal/past rows and late occurrence conflicts roll back the whole set',async()=>{
  const cl=await cls('Future changes'),p=await preview(cl,spec({local_start:'10:00:00'}));await apply(p);const ids=p.sessions.map(x=>x.session_id);
  await db.query("update core.sessions set attendance_state='closed' where id=$1",[ids[3]]);
  const cp=await change(ids[0],{interval:interval('2027-01-04T08:00:00Z','2027-01-04T09:00:00Z')},'this_and_future');assert.equal(cp.sessions.length,3);await applyChange(cp);
  assert.equal((await get(ids[3])).version,1);
  const standalone=(await session(null,'2027-02-08T09:00:00Z')).primary_id;
  await fail('session_change_preview_v1',{session_id:standalone,patch:{capacity:{total:1}},scope:'this_and_future',reason:'Unconfigured series'},'POLICY_NOT_CONFIGURED');
  await db.query("update core.sessions set starts_at='2020-01-01',ends_at='2020-01-01 01:00Z' where id=$1",[standalone]);
  await fail('session_capacity_set_v1',{session_id:standalone,expected_version:1,capacity:{total:1},reason:'Past'},'INVALID_STATE_TRANSITION');
  const before=await rows('select id,starts_at,version from core.sessions where class_id=$1 order by id',[cl]);
  const blocked=await change(ids[0],{resources:[{kind:'room',id:room}],interval:interval('2027-01-04T09:00:00Z','2027-01-04T10:00:00Z')},'this_and_future');assert.equal(blocked.blockers[0].code,'RESOURCE_CONFLICT');
  await fail('session_change_apply_v1',{preview:token(blocked)},'RESOURCE_CONFLICT');assert.deepEqual(await rows('select id,starts_at,version from core.sessions where class_id=$1 order by id',[cl]),before);
 });

 await t.test('timed quota is checked against the whole proposal and old/new buckets track time moves without changing allocations',async()=>{
  const cl=await cls('Quota moves'),learner=await person('program-quota-student'),p=await preview(cl,spec({local_start:'06:00:00',ends_on:'2027-01-18'}));await apply(p);const ids=p.sessions.map(x=>x.session_id);
  const terms={name:'Program weekly quota',kind:'timed',booking_mode:'flexible',credits:null,quota:{period:'week',limit:1},price_minor:'0',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]};
  const pv=(await mut('product_publish_v1',{terms})).primary_id,sp=await mut('sale_preview_v1',{person_id:learner.p,product_version_id:pv,start_date:'2027-01-01',end_date:'2027-02-15'}),saleId=(await mut('sale_apply_v1',{preview:token(sp)})).primary_id;
  for(const id of ids)await mut('reservation_create_v1',{session_id:id,person_id:learner.p,mode:'flexible',source_sale_id:saleId});
  const before=await ledger(),blocked=await change(ids[1],{interval:interval('2027-01-05T03:00:00Z','2027-01-05T04:00:00Z')});assert.equal(blocked.blockers[0].code,'QUOTA_EXCEEDED');
  const snapshot=await counts();await fail('session_change_apply_v1',{preview:token(blocked)},'QUOTA_EXCEEDED');assert.deepEqual(await counts(),snapshot);assert.deepEqual(await ledger(),before);
  const valid=await change(ids[1],{interval:interval('2027-01-18T03:00:00Z','2027-01-18T04:00:00Z')});assert.deepEqual(valid.blockers,[]);await applyChange(valid);assert.deepEqual(await ledger(),before);
  const buckets=await rows('select starts_at,reserved_count,consumed_count,version from core.quota_buckets where org_id=$1 and sale_id=$2 order by starts_at',[org,saleId]);
  assert.deepEqual(buckets.map(x=>Number(x.reserved_count)),[1,0,1]);assert(buckets.every(x=>Number(x.consumed_count)===0));
  const v=(await get(ids[1])).version;await mut('session_capacity_set_v1',{session_id:ids[1],expected_version:v,capacity:{total:0},reason:'No quota side effect'});
  assert.deepEqual(await rows('select starts_at,reserved_count,consumed_count,version from core.quota_buckets where org_id=$1 and sale_id=$2 order by starts_at',[org,saleId]),buckets);
  // A bulk shift crosses buckets only after all target times have changed.
  const both=await change(ids[0],{interval:interval('2027-01-11T03:00:00Z','2027-01-11T04:00:00Z')},'this_and_future');assert.deepEqual(both.blockers,[]);await applyChange(both);assert.deepEqual(await ledger(),before);
 });
 await t.test('late session change failure restores all existing reservations, rights, versions and preview; retry succeeds',async()=>{
  const v=await get(sids[0]),p=await change(sids[0],{interval:interval('2027-01-04T07:00:00Z','2027-01-04T08:00:00Z')},'this_and_future');assert.deepEqual(p.blockers,[]);
  const before=await rows('select id,starts_at,ends_at,version from core.sessions where id=any($1) order by id',[sids]),alloc=await ledger(),n=await counts(),k=key();
  await inject('session_change_apply_v1');await fail('session_change_apply_v1',{preview:token(p)},'INTEGRITY_VIOLATION',owner,k);
  assert.deepEqual(await rows('select id,starts_at,ends_at,version from core.sessions where id=any($1) order by id',[sids]),before);assert.deepEqual(await ledger(),alloc);assert.deepEqual(await counts(),n);assert.equal((await rows('select state from core.previews where id=$1',[p.id]))[0].state,'current');
  await clearFault();const a=await applyChange(p,k);assert.equal(a.related.length,4);assert.equal((await get(sids[0])).version,v.version+1);assert.deepEqual(await ledger(),alloc);
 });
 await t.test('global person conflicts include other centers and legacy duties; missing and expired agreements block',async()=>{
  const cl=await cls('Legacy conflicts'),legacy=key();
  await db.query("insert into core.sessions(id,org_id,center_id,class_id,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state) values($1,$2,$3,$4,$5,'group','2027-02-08T09:00:00Z','2027-02-08T10:00:00Z',8,10,'planned','open')",[legacy,org,c1,cl,discipline]);
  await db.query("insert into core.session_assignments(id,org_id,center_id,session_id,person_id,duty,state) values($1,$2,$3,$4,$5,'instructor','active')",[key(),org,c1,legacy,i1.p]);
  const p=await preview(cl,spec({starts_on:'2027-02-08',ends_on:'2027-02-09',assignments:[{person_id:i1.p,duty:'instructor'}]}));assert.equal(p.blockers[0].code,'RESOURCE_CONFLICT');
  await mut('student_activate_v1',{center_id:c2,person_id:i1.p});await available('person',i1.p,c2);const foreignClass=await cls('Other center conflict',c2);
  const p2=await preview(foreignClass,spec({starts_on:'2027-02-08',ends_on:'2027-02-09',local_start:'10:00:00',assignments:[{person_id:i1.p,duty:'assistant'}]}),c2);assert.equal(p2.blockers[0].code,'RESOURCE_CONFLICT');
  const noAgreement=await person('program-missing-pay');await available('person',noAgreement.p);
  const p3=await preview(cl,spec({starts_on:'2027-02-15',ends_on:'2027-02-16',assignments:[{person_id:noAgreement.p,duty:'instructor'}]}));assert.equal(p3.blockers[0].code,'POLICY_NOT_CONFIGURED');
  const limited=await person('program-finite-agreement');await available('person',limited.p);
  await db.query("insert into core.instructor_agreements(id,org_id,center_id,person_id,discipline_id,format,valid_from,valid_until,model,terms,state) select $1,org_id,center_id,$2,discipline_id,format,valid_from,'2027-02-01',model,terms,state from core.instructor_agreements where id=$3",[key(),limited.p,i1.agreement]);
  const p4=await preview(cl,spec({starts_on:'2027-02-01',ends_on:'2027-02-02',assignments:[{person_id:limited.p,duty:'instructor'}]}));assert.equal(p4.blockers[0].code,'POLICY_NOT_CONFIGURED');
 });
 await t.test('a program keeps its own IANA zone across DST, repeated hours, saved reads and series changes',async()=>{
  const cl=await cls('New York series'),zone={timezone:'America/New_York'};
  const week=spec({...zone,weekdays:[7],local_start:'20:00:00',starts_on:'2027-10-31',ends_on:'2027-11-15'});
  const starts=p=>p.sessions.map(x=>new Date(x.interval.starts_at).toISOString());
  const p=await preview(cl,week);assert.deepEqual(p.blockers,[]);
  assert.deepEqual(starts(p),['2027-11-01T00:00:00.000Z','2027-11-08T01:00:00.000Z','2027-11-15T01:00:00.000Z']);
  const {timezone:_zone,...centerWeek}=week;
  assert.deepEqual(starts(await preview(cl,centerWeek)),['2027-10-31T17:00:00.000Z','2027-11-07T17:00:00.000Z','2027-11-14T17:00:00.000Z']);
  for(const timezone of ['America/Nowhere','+03:00',''])await fail('program_preview_v1',{class_id:cl,schedule:{...week,timezone}},'VALIDATION_FAILED');
  const fold={...week,local_start:'01:30:00',starts_on:'2027-11-07',ends_on:'2027-11-08'};
  await fail('program_preview_v1',{class_id:cl,schedule:fold},'VALIDATION_FAILED');
  assert.deepEqual(starts(await preview(cl,{...fold,offset_choices:[{date:'2027-11-07',offset_minutes:-300}]})),['2027-11-07T06:30:00.000Z']);
  await fail('program_preview_v1',{class_id:cl,schedule:{...fold,local_start:'02:30:00',starts_on:'2027-03-14',ends_on:'2027-03-15'}},'VALIDATION_FAILED');
  const planned=async schedule=>(await rows("select private.audit_preview_details('program_preview_v1',$1,$2,$3,'{}') detail",[org,c1,{class_id:cl,schedule}]))[0].detail;
  assert.match(JSON.stringify(await planned(week)),/New_York/);assert.doesNotMatch(JSON.stringify(await planned(centerWeek)),/timezone/);
  await apply(p);
  const saved=(await management('program_preview_v1',{class_id:cl})).items[0].current.values;
  assert.equal(saved.timezone,zone.timezone);assert.deepEqual(saved.schedule,week);
  const history=async id=>(await rows("select private.audit_row_state($1,'program_versions',$2) detail",[org,id]))[0].detail;
  assert.equal((await history(saved.program_id)).timezone,zone.timezone);assert(!('timezone' in await history(discoveredProgram)));
  const moved=await change(p.sessions[0].session_id,{interval:interval('2027-11-01T01:00:00Z','2027-11-01T02:00:00Z')},'this_and_future');
  assert.deepEqual(moved.blockers,[]);
  assert.deepEqual(starts(moved),['2027-11-01T01:00:00.000Z','2027-11-08T02:00:00.000Z','2027-11-15T02:00:00.000Z']);
  await applyChange(moved);
 });
 await t.test('late default conflict leaves no partial class duty or earlier occurrence update',async()=>{
  const cl=await cls('Late class blocker'),p=await preview(cl,spec({local_start:'05:00:00'}));await apply(p);
  await session(null,'2027-01-25T02:00:00Z',{assignments:[{person_id:assistant.p,duty:'assistant'}]});
  const before=await rows('select id,version from core.sessions where class_id=$1 order by id',[cl]),n=await counts();
  await fail('class_assignment_set_v1',{class_id:cl,person_id:assistant.p,duty:'assistant'},'RESOURCE_CONFLICT');
  assert.deepEqual(await counts(),n);assert.deepEqual(await rows('select id,version from core.sessions where class_id=$1 order by id',[cl]),before);assert.deepEqual(await rows('select id from core.class_assignments where class_id=$1',[cl]),[]);
 });
 await t.test('preview/apply racing a source exception serializes into success-before-config or stale; no partial program',async()=>{
  const cl=await cls('Source config race'),r=(await mut('room_save_v1',{name:'Race room',capacity:10})).primary_id;await available('room',r);
  const p=await preview(cl,spec({local_start:'04:00:00',room_id:r})),v=Number((await rows('select version from core.centers where id=$1',[c1]))[0].version);
  const results=await Promise.all([req('program_apply_v1',{preview:token(p)}),req('availability_exception_save_v1',{resource:{kind:'room',id:r},interval:interval('2027-01-04T01:00:00Z','2027-01-04T02:00:00Z'),reason:'Concurrent configuration',expected_version:v})]);
  assert.equal(results[1].result.ok,true,JSON.stringify(results));assert(results[0].result.ok||results[0].result.error.code==='PREVIEW_STALE',JSON.stringify(results));
  assert.equal((await rows('select count(*)::int n from core.sessions where id=any($1)',[p.sessions.map(x=>x.session_id)]))[0].n,results[0].result.ok?4:0);
 });
 await t.test('explicit anchor offset and future ambiguous local time choices are checked; invalid capacities cannot mutate',async()=>{
  const cl=await cls('Fold shifts',c2),p=await preview(cl,spec({weekdays:[7],local_start:'01:30:00',starts_on:'2027-10-24',ends_on:'2027-11-01'}),c2);await apply(p,key(),c2);
  const b={center_id:c2,session_id:p.sessions[0].session_id,patch:{interval:interval('2027-10-24T00:30:00Z','2027-10-24T01:30:00Z')},scope:'this_and_future',reason:'Explicit fold'};
  await fail('session_change_preview_v1',b,'VALIDATION_FAILED');
  await fail('session_change_preview_v1',{...b,offset_choices:[{date:'2027-10-24',offset_minutes:60},{date:'2027-10-31',offset_minutes:60}]},'VALIDATION_FAILED');
  const cp=await must(owner,'session_change_preview_v1',scope({...b,offset_choices:[{date:'2027-10-24',offset_minutes:120},{date:'2027-10-31',offset_minutes:60}]}));assert.deepEqual(cp.blockers,[]);assert.equal(Date.parse(cp.sessions[1].interval.starts_at),Date.parse('2027-10-31T01:30:00Z'));await mut('session_change_apply_v1',{center_id:c2,preview:token(cp)});
  const v=(await get(sids[0])).version;
  await fail('session_capacity_set_v1',{session_id:sids[0],expected_version:v,capacity:{total:2,categories:{male:-1,female:1}},reason:'Invalid'},'VALIDATION_FAILED');
  await fail('session_capacity_set_v1',{session_id:sids[0],expected_version:v,capacity:{total:-1},reason:'Invalid'},'VALIDATION_FAILED');
  assert.equal((await get(sids[0])).version,v);
 });

 await t.test('legacy class defaults materialize together on time edits and explicit overrides stop calendar fallback',async()=>{
  const cl=await cls('Legacy class defaults'),id=key();
  await db.query("insert into core.sessions(id,org_id,center_id,class_id,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state) values($1,$2,$3,$4,$5,'group','2027-02-22T09:00:00Z','2027-02-22T10:00:00Z',8,10,'planned','open')",[id,org,c1,cl,discipline]);
  for(const [personId,duty] of [[i1.p,'instructor'],[assistant.p,'assistant']])await db.query("insert into core.class_assignments(id,org_id,center_id,class_id,person_id,duty,state) values($1,$2,$3,$4,$5,$6,'active')",[key(),org,c1,cl,personId,duty]);
  const other=await cls('Legacy duty blocker'),p=await preview(other,spec({starts_on:'2027-02-22',ends_on:'2027-02-23',assignments:[{person_id:i1.p,duty:'instructor'}]}));assert.equal(p.blockers[0].code,'RESOURCE_CONFLICT');
  const direct=key();await db.query("insert into core.sessions(id,org_id,center_id,class_id,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state) values($1,$2,$3,$4,$5,'group','2027-02-23T10:00:00Z','2027-02-23T11:00:00Z',8,10,'planned','open')",[direct,org,c1,cl,discipline]);
  assert.equal((await get(direct,i1.u)).id,direct);
  const removed=await mut('session_assignment_set_v1',{session_id:direct,person_id:i1.p,duty:'instructor',state:'inactive',expected_version:1});assert.equal(removed.version,2);
  await fail('session_get_v1',{session_id:direct},'NOT_FOUND',i1.u);assert.deepEqual((await get(direct)).assignments.map(x=>x.person_id),[assistant.p]);
  const tombstone=(await rows("select state,origin_class_assignment_id from core.session_assignments where session_id=$1 and person_id=$2",[direct,i1.p]))[0];assert.deepEqual(tombstone,{state:'inactive',origin_class_assignment_id:null});
  await mut('class_assignment_set_v1',{class_id:cl,person_id:i1.p,duty:'instructor',state:'inactive',expected_version:1});
  await mut('class_assignment_set_v1',{class_id:cl,person_id:i1.p,duty:'instructor',state:'active',expected_version:2});
  assert(!(await get(direct)).assignments.some(x=>x.person_id===i1.p));await fail('session_get_v1',{session_id:direct},'NOT_FOUND',i1.u);
  await acceptSessionOffer(i1.u,org,c1,i1.p,id);
  const cp=await change(id,{interval:interval('2027-02-22T10:00:00Z','2027-02-22T11:00:00Z')});assert.deepEqual(cp.blockers,[]);assert.equal(cp.sessions[0].assignments.length,2);await applyChange(cp);
  await acceptSessionOffer(i1.u,org,c1,i1.p,id);
  assert.equal((await get(id)).assignments.length,2);assert.equal((await rows('select assignment_mode from core.sessions where id=$1',[id]))[0].assignment_mode,'inherit');
  const explicit=await change(id,{assignments:[]});await applyChange(explicit);await fail('session_get_v1',{session_id:id},'NOT_FOUND',i1.u);
  const cal=await must(owner,'calendar_get_v1',scope({interval:interval('2027-02-22T00:00:00Z','2027-02-23T00:00:00Z'),resource:{kind:'person',id:i1.p},page:{}}));assert(!cal.items.some(x=>x.id===id));
 });
 await t.test('P02 center cancellation previews, protects source freshness, releases rights atomically and creates an empty linked replacement',async()=>{
  const id=sids[0],request={session_id:id,reason:'Center explicit cancellation'},cp=()=>must(owner,'session_cancel_preview_v1',scope(request)),applyCancel=(p,k=key(),u=owner)=>mut('session_cancel_apply_v1',{preview:token(p)},k,u);
  await fail('session_cancel_preview_v1',request,'FORBIDDEN',staff.u);
  const before=await counts(),p=await cp();assert.deepEqual(await counts(),before);assert(p.effects.some(e=>e.entity.id===reservation&&e.action==='cancel'));
  await fail('session_cancel_apply_v1',{preview:token(p)},'FORBIDDEN',cm.u);
  await fail('session_cancel_apply_v1',{center_id:c2,preview:token(p)},'PREVIEW_STALE');
  await db.query('update core.reservations set version=version+1 where id=$1',[reservation]);await fail('session_cancel_apply_v1',{preview:token(p)},'PREVIEW_STALE');
  const p2=await cp(),k=key(),beforeFault=await counts();await inject('session_cancel_apply_v1');
  await fail('session_cancel_apply_v1',{preview:token(p2)},'INTEGRITY_VIOLATION',owner,k);assert.deepEqual(await counts(),beforeFault);assert.equal((await get(id)).state,'planned');await clearFault();
  const outcomes=await Promise.all([req('session_cancel_apply_v1',{preview:token(p2)},owner,k),req('session_cancel_apply_v1',{preview:token(p2)},owner,k)]);assert.equal(outcomes[0].result.ok,true,JSON.stringify(outcomes));assert.equal(outcomes[1].result.ok,true,JSON.stringify(outcomes));
  assert.equal((await applyCancel(p2,k)).replayed,true);assert.equal((await get(id)).state,'cancelled');
  assert.equal((await rows('select state from core.reservations where id=$1',[reservation]))[0].state,'cancelled');assert((await ledger()).filter(a=>a.reservation_id===reservation).every(a=>a.state==='released'));
  assert.equal((await rows("select count(*)::int n from core.notifications where org_id=$1 and subject_id=$2 and recipient_person_id=$3 and kind='session_cancelled_by_center'",[org,id,student.p]))[0].n,1);
  const replacement={replaces_id:id,interval:interval('2027-02-10T11:00:00Z','2027-02-10T12:00:00Z'),resources:[],capacity:{total:8}},rk=key();
  await fail('replacement_session_create_v1',{...replacement,center_id:c2},'NOT_FOUND');
  const made=await mut('replacement_session_create_v1',replacement,rk);assert.equal((await mut('replacement_session_create_v1',replacement,rk)).replayed,true);
  assert.equal((await rows('select replaces_id from core.sessions where id=$1',[made.primary_id]))[0].replaces_id,id);assert.equal((await rows('select count(*)::int n from core.reservations where session_id=$1',[made.primary_id]))[0].n,0);
  await fail('replacement_session_create_v1',{...replacement,replaces_id:made.primary_id},'INVALID_STATE_TRANSITION');
 });
 await t.test('P02 credit correction and explicit extension consume exact impact approval once and keep confirmed obligations',async()=>{
  const sid=(await session(null,'2027-02-11T11:00:00Z')).primary_id,rid=(await mut('reservation_create_v1',{session_id:sid,person_id:student.p,mode:'flexible',source_sale_id:sale})).primary_id;
  const reason='Explicit synthetic correction',change={kind:'credit_adjust',sale_id:sale,quantity:10,direction:'decrease'},previewImpact=change=>must(owner,'reservation_impact_preview_v1',scope({change,reason}));
  const dep=(await rows('select private.p02_dependencies($1,$2,$3,$4) value',[org,c1,account.id,sale]))[0].value;assert(dep.versions.some(x=>x.entity.id===sale));
  const p=await previewImpact(change);assert(p.affected.some(x=>x.reservation_id===rid));assert.equal(p.preserves_reservations,true);
  assert.equal(p.affected.find(x=>x.reservation_id===rid).subscriber_number,(await rows('select private.subscriber_number($1,$2) n',[org,student.p]))[0].n);
  const request={sale_id:sale,quantity:10,direction:'decrease',reason,impact_approval:token(p.preview),accepted_reservation_ids:p.affected.map(x=>x.reservation_id)};
  await fail('credit_adjust_v1',{...request,quantity:9},'PREVIEW_STALE');await fail('credit_adjust_v1',{...request,accepted_reservation_ids:[]},'VALIDATION_FAILED');
  const k=key(),before=await counts();await inject('credit_adjust_v1');await fail('credit_adjust_v1',request,'INTEGRITY_VIOLATION',owner,k);assert.deepEqual(await counts(),before);await clearFault();await mut('credit_adjust_v1',request,k);assert.equal((await mut('credit_adjust_v1',request,k)).replayed,true);
  await fail('reservation_impact_apply_v1',{preview:token(p.preview),accepted_reservation_ids:request.accepted_reservation_ids},'PREVIEW_STALE');assert.equal((await rows('select state from core.reservations where id=$1',[rid]))[0].state,'active');
  const increase=await previewImpact({...change,quantity:3,direction:'increase'});await mut('reservation_impact_apply_v1',{preview:token(increase.preview),accepted_reservation_ids:[]});
  const ext={kind:'entitlement_extend',sale_id:sale,end_date:'2027-03-01'},e=await previewImpact(ext),view=(await must(owner,'entitlements_get_v1',scope({person_id:student.p}))).find(x=>x.sale_id===sale);assert.equal(view.version>1,true);
  const extend={sale_id:sale,expected_version:view.version,end_date:ext.end_date,reason,impact_approval:token(e.preview),accepted_reservation_ids:[]};
  await fail('entitlement_extend_v1',{...extend,expected_version:1},'VERSION_CONFLICT');await mut('entitlement_extend_v1',extend);
  const after=(await must(owner,'entitlements_get_v1',scope({person_id:student.p}))).find(x=>x.sale_id===sale);assert.equal(after.end_date,'2027-03-01');assert.equal(after.available,2);assert.equal(after.reserved,1);assert.equal(after.sale_state,'active');
  const details=async op=>(await rows('select private.audit_detail_changes(a.org_id,a.action,a.subject_table,a.subject_id,a.diff) v from core.audit_events a where a.org_id=$1 and a.action=$2 order by a.created_at desc,a.id desc limit 1',[org,op]))[0].v;
  const credit=await details('credit_adjust_v1');assert.equal(credit.find(x=>x.field==='credit_change').new_value,-10);
  const remaining=credit.find(x=>x.field==='remaining');assert.equal(typeof remaining.old_value,'number');assert(remaining.old_value>remaining.new_value);
  const extended=await details('entitlement_extend_v1');assert.equal(extended.length,1);assert.equal(extended[0].field,'end_date');assert.equal(extended[0].new_value,'2027-03-01');assert.notEqual(extended[0].old_value,'2027-03-01');
  await fail('reservation_impact_preview_v1',{change:{...ext,end_date:'2026-01-01'},reason},'VALIDATION_FAILED');
 });
 await t.test('planned freeze cancellation uses explicit preview, restores eligibility and replays the same intent',async()=>{
  const learner=await person('planned-freeze-cancel'),day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
  const terms={name:'Cancellable freeze',kind:'credits',booking_mode:'flexible',credits:8,price_minor:'800',currency:'TRY',freeze:{enabled:true,extends_validity:true,max_days:10},refund:{method:'none'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]};
  const product=(await mut('product_publish_v1',{terms})).primary_id,quote=await must(owner,'sale_preview_v1',scope({person_id:learner.p,product_version_id:product,start_date:day(1),end_date:day(30)})),sale=(await mut('sale_apply_v1',{preview:token(quote)})).primary_id;
  const sid=(await session(null,day(4)+'T12:00:00Z')).primary_id,rid=(await mut('reservation_create_v1',{session_id:sid,person_id:learner.p,mode:'flexible',source_sale_id:sale})).primary_id;
  const preview=await must(owner,'freeze_preview_v1',scope({sale_id:sale,dates:{start_date:day(3),end_date:day(7)},reason:'Planned interval'})),frozen=(await mut('freeze_apply_v1',{preview:token(preview)})).primary_id;
  const request={freeze_id:frozen,reason:'Cancel before start'},p=await must(owner,'freeze_cancel_preview_v1',scope(request));
  assert.equal(p.freeze_cancellation.removed_extension_days,4);assert.equal(p.freeze_cancellation.end_date,day(30));assert.equal(p.freeze_cancellation.preserves_reservations,true);assert(p.effects.some(e=>e.entity.id===rid));
  await fail('freeze_cancel_preview_v1',request,'FORBIDDEN',staff.u);await fail('freeze_cancel_preview_v1',{...request,center_id:c2},'NOT_FOUND');
  const recovered=await must(owner,'preview_get_v1',{org_id:org,preview_id:p.id});assert.deepEqual(recovered.freeze_cancellation,p.freeze_cancellation);
  const unchanged=await ledger(),body={preview:token(p)},k=key();await inject('freeze_cancel_apply_v1');await fail('freeze_cancel_apply_v1',body,'INTEGRITY_VIOLATION',owner,k);await clearFault();
  assert.equal((await rows('select state from core.freezes where id=$1',[frozen]))[0].state,'scheduled');
  await mut('freeze_cancel_apply_v1',body,k);assert.equal((await mut('freeze_cancel_apply_v1',body,k)).replayed,true);
  await fail('freeze_cancel_apply_v1',{preview:{...token(p),token:'changed-token-value'}},'IDEMPOTENCY_PAYLOAD_MISMATCH',owner,k);
  assert.deepEqual(await ledger(),unchanged);assert.equal((await rows('select state from core.reservations where id=$1',[rid]))[0].state,'active');
  const rights=(await must(owner,'entitlements_get_v1',scope({person_id:learner.p}))).find(r=>r.sale_id===sale);assert.equal(rights.end_date,day(30));assert.equal(rights.freezes.find(r=>r.id===frozen).state,'cancelled');
  const reopened=(await session(null,day(5)+'T12:00:00Z')).primary_id;await mut('reservation_create_v1',{session_id:reopened,person_id:learner.p,mode:'flexible',source_sale_id:sale});
  await fail('freeze_cancel_preview_v1',request,'INVALID_STATE_TRANSITION');await fail('freeze_cancel_apply_v1',body,'PREVIEW_STALE');
 });
 await t.test('P02 freeze and reasoned early end preserve reservations, block new rights and extend only local frozen days',async()=>{
  const learner=await person('p02-freeze-student'),terms={name:'Freeze credits',kind:'credits',booking_mode:'flexible',credits:8,price_minor:'800',currency:'TRY',freeze:{enabled:true,extends_validity:true,max_days:30},refund:{method:'credit_ratio'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]};
  const pv=(await mut('product_publish_v1',{terms})).primary_id,sp=await must(owner,'sale_preview_v1',scope({person_id:learner.p,product_version_id:pv,start_date:'2027-03-01',end_date:'2027-04-01'})),sold=(await mut('sale_apply_v1',{preview:token(sp)})).primary_id;
  const sid=(await session(null,'2027-03-12T11:00:00Z')).primary_id,rid=(await mut('reservation_create_v1',{session_id:sid,person_id:learner.p,mode:'flexible',source_sale_id:sold})).primary_id;
  const request={sale_id:sold,dates:{start_date:'2027-03-10',end_date:'2027-03-20'},reason:'Explicit freeze'},before=await ledger(),p=await must(owner,'freeze_preview_v1',scope(request));assert(p.effects.some(x=>x.entity.id===rid));assert.deepEqual(await ledger(),before);
  await fail('freeze_preview_v1',{...request,center_id:c2},'NOT_FOUND');await fail('freeze_preview_v1',request,'FORBIDDEN',staff.u);
  const k=key(),f=await mut('freeze_apply_v1',{preview:token(p)},k);assert.equal((await mut('freeze_apply_v1',{preview:token(p)},k)).replayed,true);assert.deepEqual(await ledger(),before);assert.equal((await rows('select state from core.reservations where id=$1',[rid]))[0].state,'active');
  const view=()=>must(owner,'entitlements_get_v1',scope({person_id:learner.p}));let v=(await view()).find(x=>x.sale_id===sold);assert.equal(v.end_date,'2027-04-11');assert.equal(v.freezes[0].id,f.primary_id);
  const blocked=(await session(null,'2027-03-13T11:00:00Z')).primary_id;await fail('reservation_create_v1',{session_id:blocked,person_id:learner.p,mode:'flexible',source_sale_id:sold},'ENTITLEMENT_UNAVAILABLE');
  const end={freeze_id:f.primary_id,end_date:'2027-03-15',reason:'Explicit early end'},e=await must(owner,'freeze_end_preview_v1',scope(end));await mut('freeze_end_apply_v1',{preview:token(e)});v=(await view()).find(x=>x.sale_id===sold);assert.equal(v.end_date,'2027-04-06');assert.equal(v.freezes[0].actual_end,'2027-03-14T21:00:00+00:00');assert.deepEqual(await ledger(),before);
  const details=async op=>(await rows('select private.audit_detail_changes(a.org_id,a.action,a.subject_table,a.subject_id,a.diff) v from core.audit_events a where a.org_id=$1 and a.action=$2 order by a.created_at desc,a.id desc limit 1',[org,op]))[0].v;
  assert.deepEqual(await details('freeze_apply_v1'),[{field:'freeze_start_date',old_value:null,new_value:'2027-03-10'},{field:'freeze_end_date',old_value:null,new_value:'2027-03-20'},{field:'freeze_days',old_value:null,new_value:10}]);
  assert.deepEqual(await details('freeze_end_apply_v1'),[{field:'freeze_end_date',old_value:'2027-03-20',new_value:'2027-03-15'},{field:'freeze_days',old_value:10,new_value:5}]);
  const resourceOnly=await change(sid,{resources:[]});assert.deepEqual(resourceOnly.blockers,[]);await applyChange(resourceOnly);
  await mut('instructor_offer_send_v1',{person_id:i1.p,agreement_id:i1.agreement,sessions:[{session_id:sid,expected_version:(await get(sid)).version}]});await acceptSessionOffer(i1.u,org,c1,i1.p,sid);  await mut('attendance_start_v1',{session_id:sid,expected_version:(await get(sid)).version,actual_started_at:new Date(Date.now()-1000).toISOString(),reason:'Explicit start of protected frozen obligation'});
  await mut('attendance_mark_v1',{reservation_id:rid,expected_version:Number((await rows('select version from core.reservations where id=$1',[rid]))[0].version),result:'attended'});await mut('attendance_close_v1',{session_id:sid,expected_version:(await get(sid)).version,performed:false,performed_instructor_ids:[]});assert.equal((await rows('select state from core.entitlement_allocations where reservation_id=$1',[rid]))[0].state,'consumed');
  const reopened=(await session(null,'2027-03-16T11:00:00Z')).primary_id;await mut('reservation_create_v1',{session_id:reopened,person_id:learner.p,mode:'flexible',source_sale_id:sold});
  assert.equal(Number((await rows('select paid_days from core.sales where id=$1',[sold]))[0].paid_days),31);await fail('freeze_end_apply_v1',{preview:token(e)},'PREVIEW_STALE');
  await fail('freeze_preview_v1',{...request,dates:{start_date:'2020-01-01',end_date:'2020-01-02'}},'VALIDATION_FAILED');
 });
 await t.test('P02 standalone termination preserves reservations and debt; linked renewal carries no old rights',async()=>{
  const learner=await person('p02-terminate-student'),terms={name:'Termination credits',kind:'credits',booking_mode:'flexible',credits:5,price_minor:'500',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'credit_ratio'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]};
  const pv=(await mut('product_publish_v1',{terms})).primary_id,sp=await must(owner,'sale_preview_v1',scope({person_id:learner.p,product_version_id:pv,start_date:'2027-04-01',end_date:'2027-05-01'})),sold=(await mut('sale_apply_v1',{preview:token(sp)})).primary_id;
  const sid=(await session(null,'2027-04-12T11:00:00Z')).primary_id,rid=(await mut('reservation_create_v1',{session_id:sid,person_id:learner.p,mode:'flexible',source_sale_id:sold})).primary_id;
  const debt=await rows('select id,amount_minor from core.debts where sale_id=$1',[sold]),p=await must(owner,'sale_terminate_preview_v1',scope({sale_id:sold,reason:'Explicit termination'})),before=await counts(),k=key();
  await inject('sale_terminate_apply_v1');await fail('sale_terminate_apply_v1',{preview:token(p)},'INTEGRITY_VIOLATION',owner,k);assert.deepEqual(await counts(),before);await clearFault();await mut('sale_terminate_apply_v1',{preview:token(p)},k);assert.equal((await mut('sale_terminate_apply_v1',{preview:token(p)},k)).replayed,true);
  assert.deepEqual(await rows('select id,amount_minor from core.debts where sale_id=$1',[sold]),debt);assert.equal((await rows('select state from core.reservations where id=$1',[rid]))[0].state,'active');assert.equal((await rows('select state from core.entitlement_allocations where reservation_id=$1',[rid]))[0].state,'reserved');
  const view=()=>must(owner,'entitlements_get_v1',scope({person_id:learner.p}));assert.equal((await view()).find(x=>x.sale_id===sold).available,0);
  const resourceOnly=await change(sid,{resources:[]});assert.deepEqual(resourceOnly.blockers,[]);await applyChange(resourceOnly);
  await mut('instructor_offer_send_v1',{person_id:i1.p,agreement_id:i1.agreement,sessions:[{session_id:sid,expected_version:(await get(sid)).version}]});await acceptSessionOffer(i1.u,org,c1,i1.p,sid);  await mut('attendance_start_v1',{session_id:sid,expected_version:(await get(sid)).version,actual_started_at:new Date(Date.now()-1000).toISOString(),reason:'Explicit start of protected terminated obligation'});
  await mut('attendance_mark_v1',{reservation_id:rid,expected_version:Number((await rows('select version from core.reservations where id=$1',[rid]))[0].version),result:'attended'});await mut('attendance_close_v1',{session_id:sid,expected_version:(await get(sid)).version,performed:false,performed_instructor_ids:[]});assert.equal((await rows('select state from core.entitlement_allocations where reservation_id=$1',[rid]))[0].state,'consumed');
  const renewal={previous_sale_id:sold,product_version_id:pv,start_date:'2027-04-20',end_date:'2027-05-20'},n=await must(owner,'sale_renew_preview_v1',scope(renewal));assert.equal(n.sale_lifecycle.overlap_days,11);assert.equal(n.sale_lifecycle.refund,null);
  // A lock conflict in the rolled-back trial sale is a retry, not a blocker of the preview.
  await inject('sale_apply_v1','40P01');const lost=await call(owner,'sale_renew_preview_v1',scope(renewal));await clearFault();assert.equal(lost.result.error?.code,'TEMPORARY_FAILURE',JSON.stringify(lost.result));assert.equal(lost.result.error.retryable,true);
  const beforeRenew=await counts();await inject('sale_renew_apply_v1');await fail('sale_renew_apply_v1',{preview:token(n)},'INTEGRITY_VIOLATION');assert.deepEqual(await counts(),beforeRenew);await clearFault();
  const renewed=await mut('sale_renew_apply_v1',{preview:token(n)});assert.equal((await rows('select previous_sale_id from core.sales where id=$1',[renewed.primary_id]))[0].previous_sale_id,sold);assert.equal((await rows('select source_sale_id from core.reservations where id=$1',[rid]))[0].source_sale_id,sold);assert.equal((await view()).find(x=>x.sale_id===renewed.primary_id).available,5);
  const eur=(await mut('product_publish_v1',{terms:{...terms,name:'Independent EUR renewal',currency:'EUR'}})).primary_id,ep=await must(owner,'sale_renew_preview_v1',scope({...renewal,previous_sale_id:renewed.primary_id,product_version_id:eur,start_date:'2027-05-20',end_date:'2027-06-20'}));assert.deepEqual(ep.blockers,[]);const eurSale=await mut('sale_renew_apply_v1',{preview:token(ep)});assert.equal((await rows('select currency from core.sales where id=$1',[eurSale.primary_id]))[0].currency,'EUR');
  await fail('sale_change_preview_v1',{sale_id:renewed.primary_id,new_product_version_id:eur,keep_reservation_ids:[],cancel_reservation_ids:[],start_date:'2027-05-20',end_date:'2027-06-20',reason:'No currency conversion'},'CURRENCY_MISMATCH');

 });
 await t.test('P02 product change previews all choices, rolls back simulation and atomically rebinds seats, debt and explicit credit offset',async()=>{
  const learner=await person('p02-change-student'),terms={name:'Change old credits',kind:'credits',booking_mode:'flexible',credits:10,price_minor:'1000',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'credit_ratio'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]};
  const pv=(await mut('product_publish_v1',{terms})).primary_id,nextProduct=(await mut('product_publish_v1',{terms:{...terms,name:'Change next credits',credits:4,price_minor:'500'}})).primary_id,sp=await must(owner,'sale_preview_v1',scope({person_id:learner.p,product_version_id:pv,start_date:'2027-05-01',end_date:'2027-06-01'})),sold=(await mut('sale_apply_v1',{preview:token(sp)})).primary_id;
  const sid1=(await session(null,'2027-05-12T11:00:00Z')).primary_id,sid2=(await session(null,'2027-05-13T11:00:00Z')).primary_id,keep=(await mut('reservation_create_v1',{session_id:sid1,person_id:learner.p,mode:'flexible',source_sale_id:sold})).primary_id,cancel=(await mut('reservation_create_v1',{session_id:sid2,person_id:learner.p,mode:'flexible',source_sale_id:sold})).primary_id;
  const debt=(await rows('select id from core.debts where sale_id=$1',[sold]))[0].id,collect=amount=>mut('collection_record_v1',{person_id:learner.p,debt_ids:[debt],amount_minor:String(amount),currency:'TRY',occurred_at:new Date().toISOString()});await collect(300);
  const request={sale_id:sold,new_product_version_id:nextProduct,keep_reservation_ids:[keep],cancel_reservation_ids:[cancel],start_date:'2027-05-01',end_date:'2027-06-01',reason:'Explicit product change',offset_minor:'300'},previewChange=()=>must(owner,'sale_change_preview_v1',scope(request));
  await fail('sale_change_preview_v1',{...request,cancel_reservation_ids:[]},'VALIDATION_FAILED');const before=await counts(),p=await previewChange();assert.deepEqual(await counts(),before);assert.deepEqual(p.blockers,[]);assert.equal(p.sale_lifecycle.refund.calculated_minor,'1000');assert.equal(p.sale_lifecycle.refund.credit_added_minor,'300');
  await collect(100);await fail('sale_change_apply_v1',{preview:token(p)},'PREVIEW_STALE');const p2=await previewChange();assert.equal(p2.sale_lifecycle.refund.credit_added_minor,'400');
  const snapshot=async()=>({counts:await counts(),sales:await rows('select id,state,version from core.sales where org_id=$1 order by id',[org]),debt:await rows('select private.debt_remaining($1,$2)::text remaining',[org,debt]),allocations:await ledger()});
  const state=await snapshot(),k=key();await inject('sale_change_apply_v1');await fail('sale_change_apply_v1',{preview:token(p2)},'INTEGRITY_VIOLATION',owner,k);assert.deepEqual(await snapshot(),state);await clearFault();
  const changed=await mut('sale_change_apply_v1',{preview:token(p2)},k);assert.equal((await mut('sale_change_apply_v1',{preview:token(p2)},k)).replayed,true);
  assert.equal((await rows('select state,source_sale_id from core.reservations where id=$1',[keep]))[0].source_sale_id,changed.primary_id);assert.equal((await rows('select state from core.reservations where id=$1',[cancel]))[0].state,'cancelled');
  assert.equal((await rows('select state from core.sales where id=$1',[sold]))[0].state,'terminated');assert.equal((await rows('select private.debt_remaining($1,$2)::text remaining',[org,debt]))[0].remaining,'0');assert.equal((await rows("select private.student_credit_available($1,$2,$3,'TRY')::text amount",[org,c1,learner.p]))[0].amount,'100');
  const newDebt=(await rows('select id from core.debts where sale_id=$1',[changed.primary_id]))[0].id;assert.equal((await rows('select private.debt_remaining($1,$2)::text remaining',[org,newDebt]))[0].remaining,'200');assert.equal((await rows('select count(*)::int n from private.p02_sale_settlements where sale_id=$1',[sold]))[0].n,1);
  await fail('sale_change_apply_v1',{preview:token(p2)},'PREVIEW_STALE');
 });
 await t.test('P02 cancellation binds waitlist membership and closes waiting entries, live offers and their notices once',async()=>{
  const sid=(await session(null,'2027-06-12T11:00:00Z',{capacity:{total:0}})).primary_id,one=await person('p02-wait-one'),two=await person('p02-wait-two'),three=await person('p02-wait-three');
  const terms={name:'Waitlist cancellation credits',kind:'credits',booking_mode:'flexible',credits:1,price_minor:'0',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]};
  const product=(await mut('product_publish_v1',{terms})).primary_id;
  for(const learner of [one,two,three]){
   const quote=await mut('sale_preview_v1',{person_id:learner.p,product_version_id:product,start_date:'2027-06-01',end_date:'2027-06-30'});
   await mut('sale_apply_v1',{preview:token(quote)});
  }
  const join=p=>mut('waitlist_join_v1',{session_id:sid,person_id:p}),a=await join(one.p);await join(two.p);
  const offer=key();await db.query("insert into core.seat_offers(id,org_id,center_id,entry_id,session_id,person_id,expires_at,state) values($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '15 minutes','active')",[offer,org,c1,a.primary_id,sid,one.p]);await db.query("update core.waitlist_entries set state='offered',version=version+1 where id=$1",[a.primary_id]);
  const body={session_id:sid,reason:'Explicit queue cancellation'},p=await must(owner,'session_cancel_preview_v1',scope(body));assert(p.effects.some(x=>x.entity.id===offer));
  await join(three.p);await fail('session_cancel_apply_v1',{preview:token(p)},'PREVIEW_STALE');const p2=await must(owner,'session_cancel_preview_v1',scope(body));await mut('session_cancel_apply_v1',{preview:token(p2)});
  assert((await rows('select state from core.waitlist_entries where session_id=$1',[sid])).every(x=>x.state==='closed'));assert.equal((await rows('select state from core.seat_offers where id=$1',[offer]))[0].state,'withdrawn');
  assert.equal((await rows("select count(*)::int n from core.notifications where org_id=$1 and subject_id=$2 and kind='session_cancelled_by_center'",[org,sid]))[0].n,3);
 });
 await t.test('P02 frozen refund methods use consumed rights and paid local days; free extensions never increase money',async()=>{
  const make=async(label,kind,refund,freeze={enabled:false,extends_validity:false},price='1000')=>{
   const learner=await person(label),terms={name:label,kind,booking_mode:'flexible',...(kind==='credits'?{credits:4}:{}),price_minor:price,currency:'TRY',freeze,refund,scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]};
   const pv=(await mut('product_publish_v1',{terms})).primary_id,sp=await must(owner,'sale_preview_v1',scope({person_id:learner.p,product_version_id:pv,start_date:'2027-07-01',end_date:'2027-08-01'})),sold=(await mut('sale_apply_v1',{preview:token(sp)})).primary_id;return {learner,pv,sold,terms};
  };
  const target=(await mut('product_publish_v1',{terms:{name:'Refund next',kind:'credits',booking_mode:'flexible',credits:4,price_minor:'500',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]}})).primary_id;
  const previewChange=sold=>must(owner,'sale_change_preview_v1',scope({sale_id:sold,new_product_version_id:target,keep_reservation_ids:[],cancel_reservation_ids:[],start_date:'2027-07-01',end_date:'2027-08-01',reason:'Explicit frozen refund terms'}));
  const used=await make('p02-used-unit','credits',{method:'used_at_unit_price',used_unit_minor:'400'}),sid=(await session(null,'2027-07-12T11:00:00Z')).primary_id,rid=(await mut('reservation_create_v1',{session_id:sid,person_id:used.learner.p,mode:'flexible',source_sale_id:used.sold})).primary_id;
  await mut('instructor_offer_send_v1',{person_id:i1.p,agreement_id:i1.agreement,sessions:[{session_id:sid,expected_version:(await get(sid)).version}]});await acceptSessionOffer(i1.u,org,c1,i1.p,sid);  await mut('attendance_start_v1',{session_id:sid,expected_version:(await get(sid)).version,actual_started_at:new Date(Date.now()-1000).toISOString(),reason:'Explicit early synthetic start'});
  await mut('attendance_mark_v1',{reservation_id:rid,expected_version:1,result:'no_show'});await mut('attendance_close_v1',{session_id:sid,expected_version:(await get(sid)).version,performed:false,performed_instructor_ids:[]});
  const original=await rows('select id,rights_snapshot,earnings_snapshot from core.attendance_closures where session_id=$1',[sid]);let p=await previewChange(used.sold);assert.equal(p.sale_lifecycle.refund.consumed,1);assert.equal(p.sale_lifecycle.refund.calculated_minor,'600');await mut('sale_change_apply_v1',{preview:token(p)});assert.deepEqual(await rows('select id,rights_snapshot,earnings_snapshot from core.attendance_closures where session_id=$1',[sid]),original);
  const timed=await make('p02-time-ratio','timed',{method:'time_ratio'},{enabled:true,extends_validity:true,max_days:30}),f=await must(owner,'freeze_preview_v1',scope({sale_id:timed.sold,dates:{start_date:'2027-07-10',end_date:'2027-07-17'},reason:'Free extension'}));await mut('freeze_apply_v1',{preview:token(f)});
  p=await previewChange(timed.sold);assert.equal(p.sale_lifecycle.refund.paid_days,31);assert.equal(p.sale_lifecycle.refund.calculated_minor,'1000');assert.equal((await rows('select end_date::text from core.sales where id=$1',[timed.sold]))[0].end_date,'2027-08-08');
  const localToday=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),day=n=>new Date(Date.parse(localToday+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
  const historical=await make('p02-time-elapsed','timed',{method:'time_ratio'},{enabled:true,extends_validity:true,max_days:30},'3100'),hp=await must(owner,'freeze_preview_v1',scope({sale_id:historical.sold,dates:{start_date:'2027-07-05',end_date:'2027-07-12'},reason:'Elapsed freeze fixture'})),hf=await mut('freeze_apply_v1',{preview:token(hp)});
  // Fixture represents an already completed seven-day freeze; the quote is exercised through Auth/Edge/RPC.
  await db.query("update core.sales set start_date=$2::date,end_date=$3::date,valid_from=$2::date::timestamp at time zone timezone,valid_until=$3::date::timestamp at time zone timezone,paid_days=31,version=version+1 where id=$1",[historical.sold,day(-19),day(19)]);
  await db.query("update core.freezes set starts_at=$2::date::timestamp at time zone 'Europe/Istanbul',planned_end=$3::date::timestamp at time zone 'Europe/Istanbul',actual_end=$3::date::timestamp at time zone 'Europe/Istanbul',state='ended',extension_until=$4::date::timestamp at time zone 'Europe/Istanbul',version=version+1 where id=$1",[hf.primary_id,day(-15),day(-8),day(19)]);
  const h=await must(owner,'sale_change_preview_v1',scope({sale_id:historical.sold,new_product_version_id:target,keep_reservation_ids:[],cancel_reservation_ids:[],start_date:localToday,end_date:day(31),reason:'Elapsed paid and frozen days'}));assert.equal(h.sale_lifecycle.refund.paid_days,31);assert.equal(h.sale_lifecycle.refund.unused,19);assert.equal(h.sale_lifecycle.refund.calculated_minor,'1900');
  const none=await make('p02-no-refund','credits',{method:'none'});p=await previewChange(none.sold);assert.equal(p.sale_lifecycle.refund.calculated_minor,'0');assert.equal(p.sale_lifecycle.refund.credit_added_minor,'0');
 });
 await t.test('revoked Auth session and direct authenticated RPC cannot bypass Edge',async()=>{
  const u=await authUser('program-revoked'),{env}=context();const response=await fetch(env.API_URL+'/auth/v1/logout?scope=global',{method:'POST',headers:{apikey:env.ANON_KEY,authorization:'Bearer '+u.jwt}});assert(response.ok);
  const r=await req('program_preview_v1',{class_id:class1,schedule:spec()},u);assert.equal(r.result.ok,false);assert(['SESSION_REVOKED','AUTH_REQUIRED'].includes(r.result.error.code));
  const raw=await fetch(env.API_URL+'/rest/v1/rpc/program_preview_v1',{method:'POST',headers:{apikey:env.ANON_KEY,authorization:'Bearer '+owner.jwt,'content-type':'application/json'},body:JSON.stringify({})});assert([401,403,404].includes(raw.status));
 });
 }finally{if(fault){await db.query('drop trigger if exists '+fault+' on core.audit_events');await db.query('drop function if exists private.'+fault+'()');}await db.end();}
});

test('Session capacity revision: total, categories, explicit override and physical ceiling',async t=>{
 const {platform,plan}=await fixturePlatform(),owner=await authUser('capacity-owner'),foreign=await authUser('capacity-foreign');
 const account=await must(owner,'account_get_v1');
 const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Capacity acceptance',initial_plan_id:plan},key())).primary_id;
 const db=await connect(),rows=async(q,a=[])=>(await db.query(q,a)).rows;
 let center;
 const scope=b=>({org_id:org,center_id:center,...b}),mut=(op,b={},k=key(),u=owner)=>must(u,op,scope(b),k);
 const req=(op,b,u=owner,k=key())=>call(u,op,scope(b),k);
 const fail=async(op,b,code,u=owner,k=key())=>{const r=await req(op,b,u,k);assert.equal(r.result.ok,false,JSON.stringify(r.result));assert.equal(r.result.error.code,code,JSON.stringify(r.result));};
 let fault;
 try{
 center=(await must(owner,'center_create_v1',{org_id:org,name:'Capacity center',timezone:'Europe/Istanbul'},key())).primary_id;
 const ownerPerson=(await rows('select owner_person_id from core.organizations where id=$1',[org]))[0].owner_person_id;
 await mut('center_manager_assign_v1',{person_id:ownerPerson});
 const payment=await mut('saas_payment_submit_v1',{amount_minor:'1000',currency:'TRY',reference:'synthetic capacity',occurred_at:new Date().toISOString()});await mut('saas_payment_verify_v1',{payment_id:payment.primary_id,accepted:true},key(),platform);
 const discipline=(await must(owner,'discipline_save_v1',{org_id:org,name:'Capacity discipline',state:'active'},key())).primary_id;await mut('center_discipline_set_v1',{discipline_id:discipline,state:'active'});
 const publish=(key,value)=>mut('policy_publish_v1',{center_id:null,key,value,effective_at:new Date().toISOString(),mandatory:false});
 await publish('student_cancel_group',{kind:'cancellation',terms:{cutoff_minutes:0,before_cutoff:'release',after_cutoff:'consume',no_show:'consume'}});
 await publish('reservation_window',{kind:'window',opens_minutes_before:100000,closes_minutes_before:0,manager_exception:false});
 await publish('negative_default',{kind:'integer',value:0});await publish('negative_upper',{kind:'integer',value:0});
 const room=(await mut('room_save_v1',{name:'Physical room',capacity:3})).primary_id;
 const allDay={weekdays:[1,2,3,4,5,6,7],local_start:'00:00:00',local_end:'24:00:00',valid_from:'2020-01-01'};
 await mut('availability_save_v1',{resource:{kind:'room',id:room},rule:allDay});
 const product=(await mut('product_publish_v1',{terms:{name:'Capacity rights',kind:'credits',booking_mode:'flexible',credits:10,price_minor:'0',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]}})).primary_id;
 async function student(label,withRights=true){
  const p=(await mut('person_create_v1',{display_name:label,contacts:[]})).primary_id;await mut('student_activate_v1',{person_id:p});
  const u=await authUser(label),a=await must(u,'account_get_v1');await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,a.id,p]);
  if(withRights){const preview=await must(owner,'sale_preview_v1',scope({person_id:p,product_version_id:product,start_date:new Date(Date.now()-86400000).toISOString().slice(0,10),end_date:new Date(Date.now()+30*86400000).toISOString().slice(0,10)}));await mut('sale_apply_v1',{preview:{id:preview.id,token:preview.token}});}
  return {p,u};
 }
 const people=[];for(let n=0;n<7;n++)people.push(await student('capacity-'+n));
 const noRight=await student('capacity-no-right',false);
 const at=new Date(Date.now()+5*86400000);at.setUTCHours(9,0,0,0);
 const input={discipline_id:discipline,format:'group',interval:{starts_at:at.toISOString(),ends_at:new Date(+at+3600000).toISOString()},resources:[{kind:'room',id:room}],assignments:[],capacity:{total:2,categories:{male:1,female:1}}};
 const sid=(await mut('session_create_v1',input)).primary_id;
 const body=(i,category='male')=>({session_id:sid,person_id:people[i].p,mode:'flexible',booking_category:category});
 const over=i=>({...body(i),reason:'Explicit supervised capacity exception'});
 await t.test('account gender, birth date and membership role remain independent and opt in',async()=>{
  const {p:person_id,u}=people[0],profile=()=>must(u,'person_get_v1',scope({person_id,include_person_details:true}));
  const user=await must(u,'account_get_v1'),before=await profile();
  assert.equal(before.preferred_role,null);assert.equal(before.gender,null);assert.equal(before.birth_date,null);
  const version=Number((await rows('select version from core.accounts where id=$1',[user.id]))[0].version);
  await must(u,'account_profile_update_v1',{display_name:before.display_name,expected_version:version,gender:'female'},key());
  assert.equal((await must(u,'account_get_v1')).identity.gender,'female');
  const active=await profile();assert.equal(active.gender,'female');assert.equal(active.preferred_role,null);
  const update={person_id,expected_version:active.version,patch:{preferred_role:'leader',birth_date:'2000-02-29'}};
  await fail('person_update_v1',{...update,patch:{birth_date:'2999-01-01'}},'VALIDATION_FAILED',u);
  await fail('person_update_v1',{...update,patch:{gender:'male'}},'FORBIDDEN',u);
  await fail('person_update_v1',update,'FORBIDDEN',people[1].u);
  await mut('person_update_v1',update,key(),u);
  const query={page:{},relationship:'student',student_status:'active'};
  const plain=await must(owner,'people_list_v1',scope(query));
  assert(plain.items.every(x=>!('gender' in x||'birth_date' in x||'preferred_role' in x)));
  const expanded=await must(owner,'people_list_v1',scope({...query,include_person_details:true}));
  assert.deepEqual(expanded.items.map(x=>x.id),plain.items.map(x=>x.id));
  const saved=expanded.items.find(x=>x.id===person_id);
  assert.equal(saved.gender,'female');assert.equal(saved.gender_source,'account');
  assert.equal(saved.preferred_role,'leader');assert.equal(saved.birth_date,'2000-02-29');
  await fail('people_list_v1',{...query,include_person_details:true},'FORBIDDEN',people[1].u);
  const self=(await must(u,'organizations_list_v1',{page:{}})).items.find(x=>x.id===org).self_context;
  assert.equal(self.centers.find(x=>x.center_id===center).preferred_role,'leader');
  const current=await profile();assert.equal(current.preferred_role,'leader');
  await mut('person_update_v1',{person_id,expected_version:current.version,patch:{preferred_role:null,birth_date:null}},key(),u);
  const cleared=await profile();assert.equal(cleared.birth_date,null);assert.equal(cleared.preferred_role,null);
 });
 await t.test('paired room defaults and an overfull room-only move preserve reservations',async()=>{
  const smaller=(await mut('room_save_v1',{name:'Small',capacity:1,usage_preference:'private'})).primary_id;
  await mut('availability_save_v1',{resource:{kind:'room',id:smaller},rule:allDay});
  await mut('center_discipline_set_v1',{discipline_id:discipline,state:'active',paired:true,duration_minutes:48,default_room_id:room,expected_version:1});
  const list=await must(owner,'disciplines_list_v1',scope({page:{},include_studio:true}));
  const studio=list.items.find(v=>v.id===discipline).studio;
  assert.equal(studio.paired,true);assert.equal(studio.default_room_id,room);assert.equal(studio.duration_minutes,48);
  const when=new Date(+at+2*86400000),interval={starts_at:when.toISOString(),ends_at:new Date(+when+3600000).toISOString()};
  const create={discipline_id:discipline,format:'group',interval,resources:input.resources,assignments:[]};
  await fail('session_create_v1',{...create,resources:[]},'VALIDATION_FAILED');
  const session_id=(await mut('session_create_v1',create)).primary_id;
  const get=()=>must(owner,'session_get_v1',scope({session_id}));
  const initial=(await get()).capacity;
  assert.equal(initial.total,2);assert.deepEqual(initial.categories,{leader:1,follower:1});
  const reserve=(i,category)=>({...body(i,category),session_id});
  await mut('reservation_create_v1',reserve(0,'leader'),key(),people[0].u);
  await fail('reservation_create_v1',reserve(1,'leader'),'CAPACITY_FULL');
  await fail('reservation_create_v1',reserve(1,'male'),'VALIDATION_FAILED');
  await mut('reservation_create_v1',reserve(1,'follower'),key(),people[1].u);
  assert.deepEqual((await get()).capacity.category_held,{leader:1,follower:1});
  const move=await must(owner,'session_change_preview_v1',scope({session_id,scope:'single',patch:{resources:[{kind:'room',id:smaller}]},reason:'Manager moves group'}));
  assert.deepEqual(move.blockers,[]);assert.deepEqual(move.sessions[0].room_warning,{room_capacity:1,held:2,total:2});
  await mut('session_change_apply_v1',{preview:{id:move.id,token:move.token}});
  const after=(await get()).capacity;
  assert.equal(after.held,2);assert.equal(after.room_capacity,1);assert.equal(after.remaining,0);
  await fail('reservation_capacity_override_v1',{...reserve(2,'leader'),reason:'Room already full'},'CAPACITY_FULL');
 });
 await t.test('center holiday previews held places, rejects stale impact and releases rights without restoring on lift',async()=>{
  const operation='availability_exception_save_v1',resource={kind:'center',id:center};
  const start=new Date(+at+3*86400000),interval={starts_at:start.toISOString(),ends_at:new Date(+start+3600000).toISOString()};
  const session_id=(await mut('session_create_v1',{...input,interval,capacity:{total:3}})).primary_id;
  const impact=async()=> (await must(owner,'management_state_get_v1',scope({operation,selector:{operation,key:{resource,impact_interval:interval}}}))).availability_impact;
  const before=await impact();assert.equal(before.total,1);assert.equal(before.reservations,0);
  const reservation=(await mut('reservation_create_v1',{session_id,person_id:people[0].p,mode:'flexible'})).primary_id;
  const command={resource,interval,session_action:'cancel',notify_members:false,reason:'Holiday',expected_version:before.center_version};
  await fail(operation,{...command,impact_proof:before.proof},'PREVIEW_STALE');
  const now=await impact();assert.equal(now.reservations,1);assert.equal(now.sessions[0].session_id,session_id);
  const saved=await mut(operation,{...command,impact_proof:now.proof});
  const state=async()=> (await rows('select state from core.sessions where id=$1',[session_id]))[0].state;
  assert.equal(await state(),'cancelled');
  assert.equal((await rows('select state from core.entitlement_allocations where reservation_id=$1',[reservation]))[0].state,'released');
  assert.deepEqual(await rows("select id from core.notifications where subject_id=$1 and kind='session_cancelled_by_center'",[session_id]),[]);
  await fail('session_create_v1',{...input,interval,resources:[]},'RESOURCE_CONFLICT');
  await mut(operation,{resource,action:'cancel',expected_version:saved.version,reason:'Holiday lifted',exception_id:saved.primary_id});
  assert.equal(await state(),'cancelled');
 });
 await t.test('one holiday cancels multiple booked sessions beyond the RPC UUID bank and replays once',async()=>{
  const operation='availability_exception_save_v1',resource={kind:'center',id:center};
  const start=+at+4*86400000,hour=3600000;
  const interval={starts_at:new Date(start).toISOString(),ends_at:new Date(start+3*hour).toISOString()};
  const sessions=[],reservations=[];
  for(let i=0;i<3;i++){
   const slot={starts_at:new Date(start+i*hour).toISOString(),ends_at:new Date(start+(i+1)*hour).toISOString()};
   const session=(await mut('session_create_v1',{...input,interval:slot,capacity:{total:3}})).primary_id;
   sessions.push(session);
   for(const member of people.slice(0,2)){
    reservations.push((await mut('reservation_create_v1',{session_id:session,person_id:member.p,mode:'flexible'})).primary_id);
   }
  }
  const {availability_impact:impact}=await must(owner,'management_state_get_v1',scope({operation,selector:{operation,key:{resource,impact_interval:interval}}}));
  assert.equal(impact.total,3);
  assert.equal(impact.reservations,6);
  const command={resource,interval,session_action:'cancel',reason:'Bulk holiday',expected_version:impact.center_version,impact_proof:impact.proof};
  const operation_key=key(),request=scope({client_api_version:1,request_id:key(),operation_key,...command});
  // Supply enough IDs for the command envelope, fewer than the former cancellation loop needed.
  await db.query('begin');
  let result;
  try{
   await db.query("set local request.jwt.claim.role='service_role'");
   [{result}]=await rows('select api_v1.availability_exception_save_v1($1,$2,$3,$4,$5) result',[request,owner.id,owner.session_id,Array.from({length:32},key),{verified_aal:'aal1'}]);
   assert.equal(result.ok,true,JSON.stringify(result));
   await db.query('commit');
  }catch(err){await db.query('rollback');throw err;}
  const replay=await mut(operation,command,operation_key);
  assert.equal(replay.replayed,true);
  assert.equal(replay.primary_id,result.data.primary_id);
  assert.equal((await rows("select count(*)::int n from core.sessions where id=any($1) and state='cancelled'",[sessions]))[0].n,3);
  assert.equal((await rows("select count(*)::int n from core.entitlement_allocations where reservation_id=any($1) and state='released'",[reservations]))[0].n,6);
  assert.equal((await rows("select count(*)::int n from core.notifications where org_id=$1 and subject_id=any($2) and kind='session_cancelled_by_center'",[org,sessions]))[0].n,6);
 });
 await t.test('XREQ-119 one approval cancels a session and the later open sessions of its program only',async()=>{
  const day=n=>new Date(+at+n*86400000).toISOString().slice(0,10),token=p=>({id:p.id,token:p.token});
  const cl=(await mut('class_save_v1',{name:'Series cancellation',discipline_id:discipline,external_open:true})).primary_id;
  const program=async(local_start,from,to)=>{
   const p=await must(owner,'program_preview_v1',scope({class_id:cl,schedule:{weekdays:[1,2,3,4,5,6,7],local_start,duration_minutes:60,starts_on:day(from),ends_on:day(to),assignments:[],capacity:{total:3}}}));
   assert.deepEqual(p.blockers,[]);await mut('program_apply_v1',{preview:token(p)});return p.sessions.map(x=>x.session_id);
  };
  const series=await program('15:00:00',8,14),other=await program('17:00:00',8,10);
  const slot={starts_at:day(12)+'T20:00:00Z',ends_at:day(12)+'T21:00:00Z'};
  const standalone=(await mut('session_create_v1',{...input,class_id:cl,resources:[],interval:slot,capacity:{total:3}})).primary_id;
  const [before,anchor,gone,closed,started,last]=series;
  const book=async(session_id,i)=>(await mut('reservation_create_v1',{session_id,person_id:people[i].p,mode:'flexible'})).primary_id;
  const kept=[await book(before,5),await book(other[1],5),await book(standalone,5)],ended=[await book(anchor,5),await book(anchor,6),await book(last,5)];
  const ask=(session_id,extra={})=>must(owner,'session_cancel_preview_v1',scope({session_id,reason:'Series ends',...extra}));
  await mut('session_cancel_apply_v1',{preview:token(await ask(gone))});
  await db.query("update core.sessions set attendance_state='closed' where id=$1",[closed]);
  await db.query('update core.sessions set actual_started_at=now() where id=$1',[started]);
  const states=async ids=>Object.fromEntries((await rows('select id,state from core.sessions where id=any($1)',[ids])).map(x=>[x.id,x.state]));
  await fail('session_cancel_preview_v1',{session_id:standalone,reason:'No series',scope:'this_and_future'},'POLICY_NOT_CONFIGURED');
  await fail('session_cancel_preview_v1',{session_id:anchor,reason:'Bad scope',scope:'all'},'VALIDATION_FAILED');
  assert.equal((await ask(anchor)).session_cancellation,undefined);
  const single=(await ask(anchor,{scope:'single'})).session_cancellation;
  assert.deepEqual([single.sessions.map(x=>x.session_id),single.skipped_sessions,single.reservations],[[anchor],[],2]);
  const future={scope:'this_and_future'},stale=await ask(anchor,future),impact=stale.session_cancellation;
  assert.deepEqual(impact.sessions.map(x=>[x.session_id,x.reservations,x.credits_returned]),[[anchor,2,2],[last,1,1]]);
  assert.deepEqual(impact.skipped_sessions.map(x=>[x.session_id,x.reason]),[[gone,'cancelled'],[closed,'attendance_closed'],[started,'started']]);
  assert.equal(impact.reservations,3);assert.equal(impact.credits_returned,3);
  assert.deepEqual(stale.effects.filter(x=>x.entity.type==='sessions').map(x=>x.entity.id),[anchor,last]);
  assert.deepEqual(stale.effects.filter(x=>x.entity.type==='reservations').map(x=>x.entity.id).sort(),[...ended].sort());
  ended.push(await book(last,6));
  await fail('session_cancel_apply_v1',{preview:token(stale)},'PREVIEW_STALE');
  assert.deepEqual(await states([anchor,last]),{[anchor]:'planned',[last]:'planned'});
  const p=await ask(anchor,future),k=key();
  fault='series_'+key().replaceAll('-','');
  await db.query('create function private.'+fault+"() returns trigger language plpgsql set search_path='' as $$begin raise exception using errcode='P0001',message='INTEGRITY_VIOLATION';end$$");
  await db.query('create trigger '+fault+" before update on core.sessions for each row when(new.id='"+last+"'::uuid and new.state='cancelled') execute function private."+fault+'()');
  await fail('session_cancel_apply_v1',{preview:token(p)},'INTEGRITY_VIOLATION',owner,k);
  await db.query('drop trigger '+fault+' on core.sessions');await db.query('drop function private.'+fault+'()');fault=null;
  assert.deepEqual(await states([anchor,last]),{[anchor]:'planned',[last]:'planned'});
  const done=await mut('session_cancel_apply_v1',{preview:token(p)},k);
  assert.deepEqual(done.related,[{type:'sessions',id:last}]);
  assert.equal(done.version,Number((await rows('select version from core.sessions where id=$1',[anchor]))[0].version));
  assert.equal((await mut('session_cancel_apply_v1',{preview:token(p)},k)).replayed,true);
  assert.deepEqual(await states([...series,...other,standalone]),{[before]:'planned',[anchor]:'cancelled',[gone]:'cancelled',[closed]:'planned',[started]:'planned',[last]:'cancelled',[other[0]]:'planned',[other[1]]:'planned',[standalone]:'planned'});
  const held=async ids=>(await rows('select distinct r.state,a.state rights from core.reservations r join core.entitlement_allocations a on a.reservation_id=r.id where r.id=any($1)',[ids]));
  assert.deepEqual(await held(ended),[{state:'cancelled',rights:'released'}]);assert.deepEqual(await held(kept),[{state:'active',rights:'reserved'}]);
  const told=async ids=>(await rows("select count(*)::int n from core.notifications where org_id=$1 and subject_id=any($2) and kind='session_cancelled_by_center'",[org,ids]))[0].n;
  assert.equal(await told([anchor,last]),4);
  const effects=(await rows("select diff#>'{facts,effects}' e from core.audit_events where org_id=$1 and operation_id=$2 and action='session_cancel_apply_v1'",[org,done.operation_id]))[0].e;
  assert.deepEqual(effects,{sessions_cancelled:2,reservations_cancelled:4,credits_returned:4,members_notified:2});
  await mut('session_cancel_apply_v1',{preview:token(await ask(other[0],{...future,notify_members:false}))});
  assert.deepEqual(await states(other),{[other[0]]:'cancelled',[other[1]]:'cancelled'});assert.equal(await told(other),0);
 });
 await t.test('XREQ-120 a weekly member keeps a place in every week that can be booked',async()=>{
  const day=n=>new Date(+at+n*86400000).toISOString().slice(0,10),token=p=>({id:p.id,token:p.token});
  const rights=async(person,credits,price='0')=>{
   const terms={name:'Weekly rights '+credits+price,kind:'credits',booking_mode:'flexible',credits,price_minor:price,currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]};
   const pack=(await mut('product_publish_v1',{terms})).primary_id,p=await must(owner,'sale_preview_v1',scope({person_id:person.p,product_version_id:pack,start_date:day(-6),end_date:day(25)}));
   await mut('sale_apply_v1',{preview:token(p)});
  };
  await publish('debt_booking',{kind:'boolean',value:true});
  const member=await student('weekly-member',false),debtor=await student('weekly-debtor',false);await rights(member,3);await rights(debtor,9,'100');
  const cl=(await mut('class_save_v1',{name:'Weekly couples',discipline_id:discipline,external_open:true})).primary_id;
  const program=await must(owner,'program_preview_v1',scope({class_id:cl,schedule:{weekdays:[1,2,3,4,5,6,7],local_start:'18:00:00',duration_minutes:60,starts_on:day(15),ends_on:day(22),assignments:[],capacity:{total:4,categories:{leader:2,follower:2}}}}));
  await mut('program_apply_v1',{preview:token(program)});
  const [before,first,gone,full,held,last,after]=program.sessions.map(x=>x.session_id);
  const book=async(session_id,person_id,mode='priority')=>(await mut('reservation_create_v1',{session_id,person_id,mode,booking_category:'leader'})).primary_id;
  await mut('session_cancel_apply_v1',{preview:token(await must(owner,'session_cancel_preview_v1',scope({session_id:gone,reason:'No lesson'})))});
  const taken=[await book(full,people[5].p,'flexible'),await book(full,people[6].p,'flexible')],single=await book(before,member.p),adopted=await book(held,member.p);
  const ask=(extra={})=>({action:'add',session_id:first,person_id:member.p,booking_category:'leader',notify_member:true,...extra}),look=extra=>must(owner,'series_membership_preview_v1',scope(ask(extra)));
  const places=async(person=member.p)=>Object.fromEntries((await rows("select session_id,id from core.reservations where org_id=$1 and person_id=$2 and state='active'",[org,person])).map(x=>[x.session_id,x.id]));
  const outcome=p=>p.series_membership.sessions.map(x=>[x.session_id,x.reason??x.status]);
  await fail('series_membership_preview_v1',ask({booking_category:undefined}),'VALIDATION_FAILED');
  await fail('series_membership_preview_v1',ask({session_id:sid}),'POLICY_NOT_CONFIGURED');
  await fail('series_membership_preview_v1',ask({session_id:gone}),'INVALID_STATE_TRANSITION');
  await fail('series_membership_preview_v1',ask(),'FORBIDDEN',member.u);
  await fail('series_membership_preview_v1',{...ask({action:'remove',booking_category:undefined}),reason:'Not a member'},'NOT_FOUND');
  // One right is left after the two single places, so the second free week has none.
  const stale=await look(),impact=stale.series_membership;
  assert.deepEqual(outcome(stale),[[first,'reserve'],[full,'CAPACITY_FULL'],[held,'kept'],[last,'ENTITLEMENT_UNAVAILABLE'],[after,'ENTITLEMENT_UNAVAILABLE']]);
  assert.deepEqual(impact.skipped_sessions.map(x=>[x.session_id,x.reason]),[[gone,'cancelled']]);
  assert.deepEqual([impact.reserved,impact.blocked,impact.credits],[1,3,1]);
  assert.deepEqual([impact.sessions[1].capacity,impact.sessions[1].occupied],[4,2]);
  assert.deepEqual(stale.effects,[{entity:{type:'sessions',id:first},action:'reserve',quantity:1}]);
  assert.deepEqual(await places(),{[before]:single,[held]:adopted});
  assert.equal((await rows('select count(*)::int n from private.series_memberships where org_id=$1',[org]))[0].n,0);
  const debt=(await look({person_id:debtor.p})).series_membership;assert.deepEqual([...new Set(debt.sessions.map(x=>x.reason))].sort(),['CAPACITY_FULL','DEBT_BOOKING_BLOCKED']);
  // Another member takes the last right-free place meanwhile: the approved plan no longer holds.
  const rival=[await book(first,people[5].p,'flexible'),await book(first,people[6].p,'flexible')];
  await fail('series_membership_apply_v1',{preview:token(stale)},'PREVIEW_STALE');assert.deepEqual(await places(),{[before]:single,[held]:adopted});
  for(const reservation_id of rival)await mut('reservation_cancel_v1',{reservation_id,expected_version:1,reason:'Frees the place'});
  await rights(member,1);
  const p=await look(),k=key();assert.deepEqual(outcome(p).map(x=>x[1]),['reserve','CAPACITY_FULL','kept','reserve','ENTITLEMENT_UNAVAILABLE']);
  fault='weekly_'+key().replaceAll('-','');
  await db.query('create function private.'+fault+"() returns trigger language plpgsql set search_path='' as $$begin raise exception using errcode='P0001',message='INTEGRITY_VIOLATION';end$$");
  await db.query('create trigger '+fault+" before insert on core.reservations for each row when(new.session_id='"+last+"'::uuid) execute function private."+fault+'()');
  await fail('series_membership_apply_v1',{preview:token(p)},'INTEGRITY_VIOLATION',owner,k);
  await db.query('drop trigger '+fault+' on core.reservations');await db.query('drop function private.'+fault+'()');fault=null;
  assert.deepEqual(await places(),{[before]:single,[held]:adopted});
  const done=await mut('series_membership_apply_v1',{preview:token(p)},k),booked=await places();
  assert.deepEqual(Object.keys(booked).sort(),[before,first,held,last].sort());assert.deepEqual(done.related,[first,last].map(x=>({type:'reservations',id:booked[x]})));
  assert.equal((await mut('series_membership_apply_v1',{preview:token(p)},k)).replayed,true);
  assert.deepEqual((await rows('select distinct mode,booking_category,source_sale_id is not null paid from core.reservations where id=any($1)',[[booked[first],booked[last]]])),[{mode:'priority',booking_category:'leader',paid:true}]);
  const told=async kind=>(await rows('select count(*)::int n from core.notifications where org_id=$1 and recipient_person_id=$2 and kind=$3',[org,member.p,kind]))[0].n;
  assert.equal(await told('series_membership_added'),1);
  const effects=async operation=>(await rows("select diff#>'{facts,effects}' e from core.audit_events where org_id=$1 and operation_id=$2 and action='series_membership_apply_v1'",[org,operation]))[0].e;
  assert.deepEqual(await effects(done.operation_id),{reservations_created:2,members_notified:1});
  await fail('series_membership_preview_v1',ask({booking_category:'follower'}),'INVALID_STATE_TRANSITION');
  // The group list separates weekly places from single ones and keeps a member without any place.
  const list=async(status='active')=>(await must(owner,'management_state_get_v1',scope({operation:'reservation_cancel_v1',selector:{operation:'reservation_cancel_v1',key:{directory:'class',class_id:cl,status,interval:{starts_at:day(14)+'T00:00:00Z',ends_at:day(24)+'T00:00:00Z'}}},page:{}}))).items.map(x=>x.group_student);
  const weekly=async()=>Object.fromEntries((await list()).find(x=>x.person_id===member.p).reservations.map(x=>[x.session_id,x.weekly]));
  assert.deepEqual(await weekly(),{[before]:false,[first]:true,[held]:true,[last]:true});
  await mut('series_membership_apply_v1',{preview:token(await look({person_id:debtor.p,booking_category:'follower'}))});
  const waiting=(await list()).find(x=>x.person_id===debtor.p);assert.deepEqual([waiting.reservations,waiting.weekly_memberships.map(x=>[x.starts_at!==null,x.ends_at,x.booking_category])],[[],[[true,null,'follower']]]);
  // A renewed package and a freed place book the blocked weeks later; a week cancelled on its own stays free.
  const fill=async()=>{await db.query("update private.series_memberships set next_check_at=now()-interval '1 minute' where org_id=$1 and ends_at is null",[org]);await db.query('select private.series_memberships_fill($1)',[org]);};
  await fill();assert.deepEqual(await places(),booked);assert.deepEqual(await places(debtor.p),{});
  await mut('reservation_cancel_v1',{reservation_id:booked[last],expected_version:1,reason:'Away this week'});
  await mut('reservation_cancel_v1',{reservation_id:taken[0],expected_version:1,reason:'Frees the place'});await rights(member,2);
  await fill();const filled=await places();assert.deepEqual(Object.keys(filled).sort(),[before,first,full,held,after].sort());assert.equal(await told('series_membership_added'),2);
  assert.equal((await rows("select next_check_at from private.series_memberships where org_id=$1 and person_id=$2",[org,member.p]))[0].next_check_at,null);
  // Leaving returns the later weekly places with the single cancellation rule and keeps the rest.
  const own=await book(last,member.p,'flexible');
  const leave=await look({action:'remove',session_id:full,booking_category:undefined,reason:'Leaves the group',notify_member:false});
  assert.deepEqual(outcome(leave),[[full,'cancel'],[held,'cancel'],[last,'kept'],[after,'cancel']]);assert.deepEqual([leave.series_membership.cancelled,leave.series_membership.credits],[3,3]);
  const left=await mut('series_membership_apply_v1',{preview:token(leave)});
  assert.deepEqual(await places(),{[before]:single,[first]:booked[first],[last]:own});assert.deepEqual(await effects(left.operation_id),{reservations_cancelled:3,credits_returned:3,members_notified:0});
  assert.deepEqual((await rows('select distinct r.cancellation_reason,a.state from core.reservations r join core.entitlement_allocations a on a.reservation_id=r.id where r.id=any($1)',[[filled[full],adopted,filled[after]]])),[{cancellation_reason:'Leaves the group',state:'released'}]);
  assert.deepEqual(await weekly(),{[before]:false,[first]:true});assert.equal(await told('series_membership_ended'),0);
  await fill();assert.deepEqual(await places(),{[before]:single,[first]:booked[first],[last]:own});
  // An earlier leave also shortens a membership that already has an end.
  const earlier=()=>look({action:'remove',booking_category:undefined,reason:'Leaves earlier',notify_member:false}),sooner=await earlier();
  assert.deepEqual(outcome(sooner),[[first,'cancel']]);await mut('series_membership_apply_v1',{preview:token(sooner)});
  assert.deepEqual(await places(),{[before]:single,[last]:own});
  await fail('series_membership_preview_v1',ask({action:'remove',booking_category:undefined,reason:'Already left'}),'NOT_FOUND');
  // The membership of a merged record goes on for the remaining person.
  const former=await student('weekly-former',false);
  await mut('series_membership_apply_v1',{preview:token(await look({person_id:former.p}))});
  await db.query("update core.people set state='merged',merged_into_id=$2 where id=$1",[former.p,member.p]);
  await fill();const merged=await places();assert(merged[first]);
  const gather=await earlier();assert.deepEqual(outcome(gather).filter(x=>x[1]==='cancel').map(x=>x[0]).sort(),Object.keys(merged).filter(x=>![before,last].includes(x)).sort());
  await mut('series_membership_apply_v1',{preview:token(gather)});assert.deepEqual(await places(),{[before]:single,[last]:own});
  // A missing document names every week it blocks.
  const [file,doc,version]=[key(),key(),key()];
  await db.query("insert into core.files(id,org_id,purpose,object_key,mime,size_bytes,state) values($1,$2,'document',$3,'application/pdf',1,'ready')",[file,org,'synthetic/'+file]);
  await db.query("insert into core.documents(id,org_id,name,state) values($1,$2,'Synthetic requirement','active')",[doc,org]);
  await db.query("insert into core.document_versions(id,org_id,document_id,file_id,version_label,content_hash,effective_at) values($1,$2,$3,$4,'1','synthetic',now()-interval '1 minute')",[version,org,doc,file]);
  await db.query("insert into core.document_requirements(id,org_id,document_version_id,scope,operation,renewed_acceptance) values($1,$2,$3,$4,'reservation',true)",[key(),org,version,{center_ids:[center]}]);
  assert.deepEqual(outcome(await look({session_id:held})).map(x=>x[1]),['DOCUMENT_REQUIRED','kept','DOCUMENT_REQUIRED']);
  await db.query("update core.documents set state='inactive' where id=$1",[doc]);
 });
 await t.test('single total/category DTO and physical room validation',async()=>{
  const view=await must(owner,'session_get_v1',scope({session_id:sid}));assert.equal(view.capacity.total,2);assert.deepEqual(view.capacity.categories,input.capacity.categories);assert.equal(view.capacity.remaining,2);assert.equal(view.capacity.room_capacity,3);assert(!('nominal' in view));assert(!('maximum' in view));
  await fail('session_capacity_set_v1',{session_id:sid,expected_version:1,capacity:{total:4},reason:'Exceeds physical room'},'CAPACITY_FULL');
  await fail('session_capacity_set_v1',{session_id:sid,expected_version:1,capacity:{total:2,categories:{male:-1,female:1}},reason:'Invalid category'},'VALIDATION_FAILED');
  await fail('session_create_v1',{...input,capacity:{nominal:2,maximum:3}},'VALIDATION_FAILED');
 });
 await t.test('capacity-only preview/apply checks physical limits and category activation without rewriting resources',async()=>{
  const start=new Date(+at+86400000),plain=(await mut('session_create_v1',{...input,interval:{starts_at:start.toISOString(),ends_at:new Date(+start+3600000).toISOString()},capacity:{total:2}})).primary_id;
  const preview=capacity=>must(owner,'session_change_preview_v1',scope({session_id:plain,scope:'single',patch:{capacity},reason:'Capacity-only review regression'}));
  const apply=p=>mut('session_change_apply_v1',{preview:{id:p.id,token:p.token}});
  const before=await rows('select id,version,state from core.resource_bookings where session_id=$1 order by id',[plain]);
  const excessive=await preview({total:4});assert.equal(excessive.blockers[0].code,'CAPACITY_FULL');
  await fail('session_change_apply_v1',{preview:{id:excessive.id,token:excessive.token}},'CAPACITY_FULL');
  await mut('reservation_create_v1',{session_id:plain,person_id:people[0].p,mode:'flexible'});
  const segmented=await preview({total:2,categories:{male:1,female:1}});assert.equal(segmented.blockers[0].code,'VALIDATION_FAILED');
  await fail('session_change_apply_v1',{preview:{id:segmented.id,token:segmented.token}},'VALIDATION_FAILED');
  const valid=await preview({total:3});assert.deepEqual(valid.blockers,[]);await apply(valid);
  assert.equal((await must(owner,'session_get_v1',scope({session_id:plain}))).capacity.total,3);
  assert.deepEqual(await rows('select id,version,state from core.resource_bookings where session_id=$1 order by id',[plain]),before);
 });
 await t.test('category limit blocks normal booking; override is explicit and audited once',async()=>{
  await mut('reservation_create_v1',body(0),key(),people[0].u);
  await fail('reservation_create_v1',body(1),'CAPACITY_FULL');
  await fail('reservation_capacity_override_v1',over(1),'FORBIDDEN',people[1].u);
  await fail('reservation_capacity_override_v1',over(1),'NOT_FOUND',foreign);
  await fail('reservation_capacity_override_v1',{...over(1),reason:' '},'VALIDATION_FAILED');
  const k=key(),a=await mut('reservation_capacity_override_v1',over(1),k);assert.equal((await mut('reservation_capacity_override_v1',over(1),k)).replayed,true);
  const audit=(await rows('select actor_account_id,reason,diff from core.audit_events where operation_id=$1',[a.operation_id]))[0];assert.equal(audit.actor_account_id,account.id);assert.equal(audit.diff.category,'male');assert.equal(audit.diff.category_excess,1);assert(audit.reason);
  assert.equal((await rows('select count(*)::int n from core.audit_events where operation_id=$1',[a.operation_id]))[0].n,1);
  const cap=(await must(owner,'session_get_v1',scope({session_id:sid}))).capacity;assert.equal(cap.total,2);assert.deepEqual(cap.categories,input.capacity.categories);assert.equal(cap.held,2);assert.equal(cap.remaining,0);assert.equal(cap.category_remaining.male,0);assert.equal(cap.category_remaining.female,1);
  await fail('reservation_capacity_override_v1',{...over(1),reason:'Changed'},'IDEMPOTENCY_PAYLOAD_MISMATCH',owner,k);
 });
 await t.test('total/full physical ceiling and concurrent last place remain atomic',async()=>{
  await fail('reservation_create_v1',body(2,'female'),'CAPACITY_FULL');
  const answers=await Promise.all([2,3].map(i=>req('reservation_capacity_override_v1',{...body(i,'female'),reason:'Last physical place'})));
  assert.equal(answers.filter(r=>r.result.ok).length,1,JSON.stringify(answers));assert.equal(answers.find(r=>!r.result.ok).result.error.code,'CAPACITY_FULL');
  assert.equal((await rows("select count(*)::int n from core.reservations where session_id=$1 and state='active'",[sid]))[0].n,3);
  await fail('reservation_capacity_override_v1',over(4),'CAPACITY_FULL');
  await fail('room_save_v1',{room_id:room,expected_version:1,name:'Too small',capacity:2},'CAPACITY_FULL');
 });
 await t.test('permanent capacity change is separate and rights failure/audit failure roll back',async()=>{
  await mut('room_save_v1',{room_id:room,expected_version:1,name:'Room extended',capacity:6});
  await mut('session_capacity_set_v1',{session_id:sid,expected_version:1,capacity:{total:3,categories:{male:2,female:1}},reason:'Permanent configuration'});
  const b={session_id:sid,person_id:noRight.p,mode:'flexible',booking_category:'male',reason:'Capacity does not grant rights'};
  const denied=await req('reservation_capacity_override_v1',b);assert.equal(denied.result.ok,false);assert(['ENTITLEMENT_UNAVAILABLE','CREDIT_LIMIT_EXCEEDED','PARTICIPATION_BLOCKED'].includes(denied.result.error.code),JSON.stringify(denied.result));
  const before=await rows('select id from core.reservations where org_id=$1 order by id',[org]),k=key();
  fault='cap_'+key().replaceAll('-','');await db.query('create function private.'+fault+"() returns trigger language plpgsql set search_path='' as $$begin raise exception using errcode='P0001',message='INTEGRITY_VIOLATION';end$$");await db.query('create trigger '+fault+" before insert on core.audit_events for each row when (new.org_id='"+org+"'::uuid and new.action='reservation_capacity_override_v1') execute function private."+fault+'()');
  await fail('reservation_capacity_override_v1',over(4),'INTEGRITY_VIOLATION',owner,k);assert.deepEqual(await rows('select id from core.reservations where org_id=$1 order by id',[org]),before);
  await db.query('drop trigger '+fault+' on core.audit_events');await db.query('drop function private.'+fault+'()');fault=null;
  await mut('reservation_capacity_override_v1',over(4),k);
 });
 await t.test('assigned instructor and explicitly granted staff; revoked authority blocks receipt replay',async()=>{
  const teacher=noRight;
  const role=(await mut('role_assign_v1',{person_id:teacher.p,role:'instructor',scope:{center_id:center}})).primary_id;
  const k=key();await fail('reservation_capacity_override_v1',over(5),'FORBIDDEN',teacher.u,k);
  await mut('availability_save_v1',{resource:{kind:'person',id:teacher.p},rule:allDay});
  const agreement=key();await db.query("insert into core.instructor_agreements(id,org_id,center_id,person_id,discipline_id,format,valid_from,model,terms,state) values($1,$2,$3,$4,$5,'group','2020-01-01','session_fixed',$6,'active')",[agreement,org,center,teacher.p,discipline,{model:'session_fixed',currency:'TRY',components:[{kind:'session_fixed',amount_minor:'100'}],room_fee:{kind:'free',order:'before_instructor_share'}}]);
  const version=(await must(owner,'session_get_v1',scope({session_id:sid}))).version;
  await mut('session_assignment_set_v1',{session_id:sid,expected_version:version,person_id:teacher.p,duty:'instructor',agreement_id:agreement});await acceptSessionOffer(teacher.u,org,center,teacher.p,sid);
  const weekly=()=>must(owner,'instructor_agreements_list_v1',scope({person_ids:[teacher.p],page:{},week_start:new Date(+at-86400000).toISOString().slice(0,10),include_acceptance:true}));
  const estimate=(await weekly()).items.find(a=>a.id===agreement);
  assert.equal(estimate.document_status,'pending');
  assert.deepEqual(estimate.weekly_estimate,{currency:'TRY',total_minor:'100',session_count:1,reservation_count:4,unknown_sessions:0});
  const newRoom=(await mut('room_save_v1',{name:'Alternate room'})).primary_id;
  await mut('availability_save_v1',{resource:{kind:'room',id:newRoom},rule:allDay});
  const move=await must(owner,'session_change_preview_v1',scope({session_id:sid,scope:'single',patch:{resources:[{kind:'room',id:newRoom}]},reason:'Room change after acceptance'}));
  assert.deepEqual(move.blockers,[]);
  await mut('session_change_apply_v1',{preview:{id:move.id,token:move.token}});
  assert.deepEqual((await weekly()).items.find(a=>a.id===agreement).weekly_estimate,estimate.weekly_estimate);
  assert.equal((await must(owner,'session_get_v1',scope({session_id:sid}))).capacity.room_capacity,10);
  await mut('reservation_capacity_override_v1',over(5),k,teacher.u);
  const assignedVersion=(await must(owner,'session_get_v1',scope({session_id:sid}))).version;
  await mut('session_assignment_set_v1',{session_id:sid,expected_version:assignedVersion,person_id:teacher.p,duty:'instructor',state:'inactive'});
  await fail('reservation_capacity_override_v1',over(5),'FORBIDDEN',teacher.u,k);
  await mut('session_assignment_set_v1',{session_id:sid,expected_version:assignedVersion+1,person_id:teacher.p,duty:'instructor',agreement_id:agreement});await acceptSessionOffer(teacher.u,org,center,teacher.p,sid);
  const revokeImpact=await mut('role_revoke_preview_v1',{assignment_id:role,expected_version:1});
  await mut('role_revoke_v1',{impact_approval:{id:revokeImpact.id,token:revokeImpact.token},assignment_id:role,expected_version:1,reason:'Live teacher authority revoked'});
  await fail('reservation_capacity_override_v1',over(5),'FORBIDDEN',teacher.u,k);
  const staff=people[6];await mut('role_assign_v1',{person_id:staff.p,role:'staff',scope:{center_id:center}});
  const sk=key();await fail('reservation_capacity_override_v1',over(6),'FORBIDDEN',staff.u,sk);
  // Only a manager decides on a place above the capacity: it cannot be granted, and a choice stored earlier has no effect.
  const pv=(await rows('select version from core.people where id=$1',[staff.p]))[0].version;
  await fail('permission_set_v1',{person_id:staff.p,expected_version:Number(pv),permission:'reservation.capacity_override',enabled:true},'FORBIDDEN');
  await db.query("insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,'reservation.capacity_override',true)",[key(),org,center,staff.p]);
  await fail('reservation_capacity_override_v1',over(6),'FORBIDDEN',staff.u,sk);
 });
 await t.test('weekly hours are advisory per day and leave requires a manager decision',async()=>{
  const teacher=await student('weekly-instructor',false),resource={kind:'person',id:teacher.p};
  await mut('role_assign_v1',{person_id:teacher.p,role:'instructor',scope:{center_id:center}});
  const monday={weekdays:[1],local_start:'09:00:00',local_end:'17:00:00',valid_from:'2020-01-01'};
  const rules=await rows("select id,version from core.availability_rules where resource_id=$1 and state='active'",[teacher.p]);
  for(const rule of rules)await mut('availability_save_v1',{resource,rule_id:rule.id,expected_version:Number(rule.version),action:'retire',reason:'Change preferences'},key(),teacher.u);
  const seconds=async day=>Number((await rows("select private.p06_available_seconds($1,$2,'person',$3,$4::timestamptz,$4::timestamptz+interval '1 day') n",[org,center,teacher.p,day+'T00:00:00+03:00']))[0].n);
  assert.equal(await seconds('2031-01-06'),86400);
  await mut('availability_save_v1',{resource,rule:monday},key(),teacher.u);
  assert.equal(await seconds('2031-01-06'),28800);assert.equal(await seconds('2031-01-07'),86400);
  const interval={starts_at:'2031-01-06T16:00:00Z',ends_at:'2031-01-06T17:00:00Z'};
  const check=()=>rows("select private.assert_availability($1,$2,'person',$3,$4,$5)",[org,center,teacher.p,interval.starts_at,interval.ends_at]);
  await check();
  const operation='availability_exception_save_v1';
  const list=()=>must(teacher.u,'management_state_get_v1',scope({operation,selector:{operation,key:{resource}}}));
  const expected_version=(await list()).center_version;
  const saved=await mut(operation,{resource,action:'request',interval,expected_version,reason:'Personal details'},key(),teacher.u);
  const pending=await list();assert.equal(pending.items[0].state,'pending');assert(!JSON.stringify(pending).includes('Personal details'));
  await check();
  const decision={resource,action:'approve',exception_id:saved.primary_id,reason:'Approved',expected_version:saved.version};
  await fail(operation,decision,'FORBIDDEN',teacher.u);await mut(operation,decision);
  assert.equal((await list()).items[0].state,'active');
  await assert.rejects(check(),/RESOURCE_CONFLICT/);
 });
 await t.test('room values and version are readable through the scoped management selector',async()=>{
  const request=scope({operation:'room_save_v1',selector:{operation:'room_save_v1',key:{room_id:room}}});
  const page=await must(owner,'management_state_get_v1',request);assert.equal(page.items.length,1);assert.equal(page.items[0].current.values.capacity,6);assert.equal(page.items[0].versions[0].version,2);
  const denied=await call(people[0].u,'management_state_get_v1',request);assert.equal(denied.result.error.code,'FORBIDDEN');
 });
 }finally{if(fault){await db.query('drop trigger if exists '+fault+' on core.audit_events');await db.query('drop function if exists private.'+fault+'()');}await db.end();}
});
