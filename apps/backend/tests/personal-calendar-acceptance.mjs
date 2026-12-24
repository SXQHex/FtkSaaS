import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {once} from 'node:events';import {startCalendarProxy} from '../transports/calendar-proxy.mjs';
import {authUser,fixturePlatform,must,call,context,asOrganizationManager} from './api-client.mjs';
import {connect} from '../scripts/db.mjs';import {newUuidV7 as key} from '../scripts/uuid.mjs';
test('ST-03 personal calendar real HTTP GET, native Auth, live SQL scope and credential lifecycle',{timeout:300000},async t=>{
 const fixture=JSON.parse(fs.readFileSync('.dev/calendar-fixture.json','utf8')),{env}=context();
 assert.equal(new URL(fixture.origin).hostname,'127.0.0.1');
 const proxy=startCalendarProxy({port:fixture.port,supabaseUrl:env.API_URL,anonKey:env.ANON_KEY});await once(proxy,'listening');
 const db=await connect(),rows=async(sql,args=[])=>(await db.query(sql,args)).rows;let org,center,person,studentPerson,session,room,discipline,ownerLink,studentLink,studentCreateKey;
 const {platform,plan}=await fixturePlatform(),owner=await authUser('calendar-owner'),student=await authUser('calendar-student');
 const scoped=b=>({org_id:org,center_id:center,...b}),api=(op,b={},u=owner,k=key())=>must(u,op,scoped(b),k);
 const create=(kinds,u=owner,k=key())=>must(u,'calendar_link_create_v1',{organization_scope:{org_id:org},kinds},k);
 const list=u=>must(u,'calendar_links_get_v1',{page:{limit:200}});
 const feed=async credential=>{let response;try{response=await fetch(credential.subscription_url,{signal:AbortSignal.timeout(35000)});}catch{throw Error('Native calendar HTTP request failed');}return {status:response.status,headers:response.headers,text:await response.text()};};
 const calendar=async credential=>{const result=await feed(credential);assert.equal(result.status,200);assert(result.text.startsWith('BEGIN:VCALENDAR\r\n'));assert(result.text.endsWith('END:VCALENDAR\r\n'));return result;};
 const denied=async(u,op,b,code)=>{const v=await call(u,op,b,key());assert.equal(v.result.ok,false);assert.equal(v.result.error.code,code);};
 try{
  await db.query("update core.saas_plan_versions set name='starter' where id=$1",[plan]);const account=await must(owner,'account_get_v1'),member=await must(student,'account_get_v1');
  org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Synthetic personal calendar',initial_plan_id:plan},key())).primary_id;
  const pay=await api('saas_payment_submit_v1',{amount_minor:'1000',currency:'TRY',reference:'SYNTHETIC CALENDAR',occurred_at:new Date().toISOString()});await api('saas_payment_verify_v1',{payment_id:pay.primary_id,accepted:true},platform);
  center=(await api('center_create_v1',{name:'Calendar center',timezone:'UTC'})).primary_id;person=(await rows('select owner_person_id from core.organizations where id=$1',[org]))[0].owner_person_id;await api('center_manager_assign_v1',{person_id:person});
  discipline=(await must(owner,'discipline_save_v1',{org_id:org,name:'Yoga',state:'active'},key())).primary_id;await api('center_discipline_set_v1',{discipline_id:discipline,state:'active'});room=(await api('room_save_v1',{name:'Calendar room',capacity:10})).primary_id;await api('role_assign_v1',{person_id:person,role:'instructor',scope:{center_id:center}});
  for(const resource of [{kind:'room',id:room},{kind:'person',id:person}])await api('availability_save_v1',{resource,rule:{weekdays:[1,2,3,4,5,6,7],local_start:'00:00:00',local_end:'24:00:00',valid_from:'2020-01-01'}});
  const start=new Date();start.setUTCDate(start.getUTCDate()+1);start.setUTCHours(10,0,0,0);const end=new Date(+start+3600000);session=(await api('session_create_v1',{discipline_id:discipline,format:'group',interval:{starts_at:start.toISOString(),ends_at:end.toISOString()},resources:[{kind:'room',id:room}],assignments:[{person_id:person,duty:'instructor'}],capacity:{total:10}})).primary_id;
  studentPerson=(await api('person_create_v1',{display_name:'Private calendar student',contacts:[]})).primary_id;await api('student_activate_v1',{person_id:studentPerson});await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,member.id,studentPerson]);
  // Synthetic read-boundary records, as in the sharing fixture. Business reservation
  // creation/entitlement consumption are independently exercised by ST-02.
  const policy=(await rows('select id from core.policy_versions where org_id=$1 limit 1',[org]))[0].id;
  for(const target of [person,studentPerson])await db.query("insert into core.reservations(id,org_id,center_id,session_id,person_id,mode,state,policy_version_id) values($1,$2,$3,$4,$5,'flexible','active',$6)",[key(),org,center,session,target,policy]);
  await t.test('explicit kinds, account isolation, replay and one item for combined own participation/duty',async()=>{
   const initial=await list(owner);assert.equal(initial.items.length,0);assert.equal(initial.service_ready,true);assert.deepEqual(initial.supported_kinds,['lessons','duties']);const k=key();ownerLink=await create(['lessons','duties'],owner,k);const replay=await create(['lessons','duties'],owner,k);assert.equal(replay.replayed,true);assert(ownerLink.subscription_url===replay.subscription_url,'Credential retry must retain its URL');assert.equal((await list(owner)).items.length,1);
   studentCreateKey=key();studentLink=await create(['lessons'],student,studentCreateKey);assert.equal((await list(student)).items.length,1);assert.notEqual(ownerLink.link.id,studentLink.link.id);assert(!JSON.stringify(await list(owner)).includes('subscription_url'));
   const actual=await feed(ownerLink);assert.equal(actual.status,200);assert.match(actual.headers.get('content-type'),/^text\/calendar/);assert.match(actual.headers.get('cache-control'),/no-store/);const unfolded=actual.text.replace(/\r\n[ \t]/g,'');assert.equal((unfolded.match(/BEGIN:VEVENT/g)||[]).length,1);assert(unfolded.includes('Yoga'));assert(unfolded.includes('Calendar room'));assert(unfolded.includes(session));for(const hidden of [student.email,studentPerson,'ATTENDEE:','12345','debt','phone'])assert(!unfolded.includes(hidden));
   const head=await fetch(ownerLink.subscription_url,{method:'HEAD',signal:AbortSignal.timeout(35000)});
   assert.equal(head.status,200);assert.equal(await head.text(),'');assert.equal(head.headers.get('content-length'),String(Buffer.byteLength(actual.text)));assert.match(head.headers.get('cache-control'),/no-store/);
   const gatewayUrl=env.API_URL+'/functions/v1/personal-calendar'+new URL(ownerLink.subscription_url).pathname;
   for(const method of ['GET','HEAD']){
    const requestedAt=Date.now(),direct=await fetch(gatewayUrl,{method,signal:AbortSignal.timeout(35000)});
    const body=await direct.text();
    if(direct.status!==200){
     let worker=null;try{const code=direct.headers.get('x-ftk-calendar-worker')??JSON.parse(body)?.code;worker=['BOOT_ERROR','WORKER_ERROR','WORKER_LIMIT','WORKER_TIMEOUT'].includes(code)?code:null;}catch{worker=null;}
     const value=direct.headers.get('x-ftk-calendar-failure');
     const gateway=['configuration','upstream-http','upstream-fetch','upstream-fetch-timeout','upstream-body','upstream-size','upstream-json','upstream-application','ics-base64'].includes(value)?value:null;
     const status=Number(direct.headers.get('x-ftk-calendar-upstream-status')),upstream=status>=100&&status<=599?status:null;
     console.error('Native calendar failure: '+JSON.stringify({method,status:direct.status,elapsed_ms:Date.now()-requestedAt,gateway,upstream,worker}));
    }
    assert.equal(direct.status,200,'Native calendar gateway must accept calendar clients without Auth headers');
    if(method==='GET'){
     // Separate HTTP requests have separate generation instants. Every event's
     // DTSTAMP must be fresh; all other bytes must still match exactly.
     const stamps=[...body.matchAll(/^DTSTAMP:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\r$/gm)];
     assert.equal(stamps.length,(body.match(/BEGIN:VEVENT/g)||[]).length);assert(stamps.length>0);
     for(const [,y,m,d,h,min,sec] of stamps){const at=Date.UTC(+y,+m-1,+d,+h,+min,+sec);assert(at>=requestedAt-2000&&at<=Date.now()+2000,'DTSTAMP must reflect this feed request');}
     const stable=text=>text.replace(/^DTSTAMP:\d{8}T\d{6}Z\r$/gm,'DTSTAMP:<request-time>\r');
     assert.equal(stable(body),stable(actual.text));
    }else assert.equal(body,'');
    assert.match(direct.headers.get('cache-control'),/no-store/);
   }
   const token=new URL(ownerLink.subscription_url).pathname.split('/').at(-1).slice(0,-4),stored=await rows("select result from core.operation_receipts where actor_account_id=$1 and operation like 'calendar_link_%'",[account.id]);assert(!JSON.stringify(stored).includes(token));assert(!JSON.stringify(stored).includes('subscription_url'));assert(!JSON.stringify(await rows('select * from private.personal_calendar_history where account_id=$1',[account.id])).includes(token));
   await denied(student,'calendar_link_revoke_v1',{link_id:ownerLink.link.id,expected_version:ownerLink.link.version},'NOT_FOUND');await denied(owner,'calendar_link_create_v1',{organization_scope:{org_id:org},kinds:['events']},'VALIDATION_FAILED');
  });
  await t.test('studio program is independent of own participation and closes on manager role loss',async()=>{
   const scope={org_id:org,center_id:center},body={organization_scope:scope,kinds:['studio_program']},k=key();
   await denied(student,'calendar_link_create_v1',body,'NOT_FOUND');
   await denied(owner,'calendar_link_create_v1',{...body,kinds:['studio_program','duties']},'VALIDATION_FAILED');
   const credential=await must(owner,'calendar_link_create_v1',body,k);
   assert.equal(credential.link.center_id,center);
   const studioList=u=>must(u,'calendar_links_get_v1',{studio_program_scope:scope,page:{limit:10}});
   assert.equal((await list(owner)).items.some(x=>x.id===credential.link.id),false);
   assert.deepEqual((await studioList(owner)).items,[credential.link]);
   assert.deepEqual((await studioList(student)).items,[]);
   const rotate={organization_scope:scope,link_id:credential.link.id,expected_version:credential.link.version};
   await denied(owner,'calendar_link_rotate_v1',{...rotate,organization_scope:{org_id:org}},'NOT_FOUND');
   try{
    await db.query("update core.session_assignments set state='inactive' where session_id=$1",[session]);
    await db.query("update core.reservations set state='cancelled' where org_id=$1 and person_id=$2",[org,person]);
    const result=await calendar(credential);assert(result.text.includes('BEGIN:VEVENT'));assert(!result.text.includes('Private calendar student'));
    assert(!(await calendar(ownerLink)).text.includes('BEGIN:VEVENT'));
   }finally{
    await db.query("update core.session_assignments set state='active' where session_id=$1",[session]);
    await db.query("update core.reservations set state='active' where org_id=$1 and person_id=$2",[org,person]);
   }
   const renewed=await must(owner,'calendar_link_rotate_v1',rotate,key());assert.equal((await feed(credential)).status,404);
   await db.query("update core.role_assignments set state='inactive' where org_id=$1 and person_id=$2 and scope_center_id=$3 and role='center_manager'",[org,person,center]);
   try{
    await asOrganizationManager(db,org,person,async()=>{
     assert.equal((await feed(renewed)).status,404);
     await denied(owner,'calendar_link_rotate_v1',{...rotate,expected_version:renewed.link.version},'NOT_FOUND');
    });
    await must(owner,'calendar_link_revoke_v1',{link_id:renewed.link.id,expected_version:renewed.link.version},key());
   }finally{await db.query("update core.role_assignments set state='active' where org_id=$1 and person_id=$2 and scope_center_id=$3 and role='center_manager'",[org,person,center]);}
  });
  await t.test('current times, cancellations, duties and Starter selected session bounds are read afresh',async()=>{
   await db.query("update core.reservations set state='cancelled' where org_id=$1 and person_id=$2",[org,studentPerson]);assert(!(await calendar(studentLink)).text.includes('BEGIN:VEVENT'));await db.query("update core.reservations set state='active' where org_id=$1 and person_id=$2",[org,studentPerson]);
   await db.query("update core.rooms set name='Updated calendar room',version=version+1 where id=$1",[room]);const next=new Date(+start+7200000);await db.query('update core.sessions set starts_at=$1,ends_at=$2,version=version+1 where id=$3',[next,new Date(+next+3600000),session]);let current=await calendar(studentLink);assert(current.text.includes('Updated calendar room'));assert(current.text.includes('DTSTART:'+next.toISOString().slice(0,19).replaceAll('-','').replaceAll(':','')+'Z'));
   const duties=await create(['duties']);await db.query("update core.role_assignments set state='inactive' where org_id=$1 and person_id=$2 and role='instructor'",[org,person]);assert(!(await calendar(duties)).text.includes('BEGIN:VEVENT'));await db.query("update core.role_assignments set state='active' where org_id=$1 and person_id=$2 and role='instructor'",[org,person]);assert((await calendar(duties)).text.includes('BEGIN:VEVENT'));
   // The selected discipline differs from an old Business session in this same
   // kept center. The personal feed must enforce the normal Starter read guard.
   const old=await rows('select discipline_id from core.sessions where id=$1',[session]);const foreignDiscipline=key();await db.query("insert into core.disciplines(id,org_id,name,state) values($1,$2,'Synthetic unselected','inactive')",[foreignDiscipline,org]);
   await db.query("insert into core.center_disciplines(id,org_id,center_id,discipline_id,state) values($1,$2,$3,$4,'inactive')",[key(),org,center,foreignDiscipline]);
   await db.query('update core.sessions set discipline_id=$1 where id=$2',[foreignDiscipline,session]);
   await db.query("insert into private.p07_subscription_scope(subscription_id,kept_center_id,starter_scope) select id,$2::uuid,$3::jsonb from core.saas_subscriptions where org_id=$1 order by created_at desc,id desc limit 1 on conflict(subscription_id) do update set kept_center_id=excluded.kept_center_id,starter_scope=excluded.starter_scope",[org,center,{center_id:center,room_id:room,discipline_id:discipline,instructor_id:person,student_person_ids:[studentPerson]}]);
   assert(!(await calendar(studentLink)).text.includes('BEGIN:VEVENT'));await db.query('update core.sessions set discipline_id=$1 where id=$2',[old[0].discipline_id,session]);assert((await calendar(studentLink)).text.includes('BEGIN:VEVENT'));
   await db.query("update core.sessions set state='cancelled' where id=$1",[session]);assert(!(await calendar(ownerLink)).text.includes('BEGIN:VEVENT'));await db.query("update core.sessions set state='planned' where id=$1",[session]);
  });
  await t.test('rotation and revocation close old GET URLs and block obsolete command replay',async()=>{
   const previous=studentLink,k=key(),body={organization_scope:{org_id:org},link_id:previous.link.id,expected_version:previous.link.version};studentLink=await must(student,'calendar_link_rotate_v1',body,k);assert(studentLink.subscription_url!==previous.subscription_url,'Rotation must replace the credential');assert.equal((await feed(previous)).status,404);assert.equal((await feed(studentLink)).status,200);const retry=await must(student,'calendar_link_rotate_v1',body,k);assert(retry.subscription_url===studentLink.subscription_url,'Rotation retry must retain its URL');
   const replaced=studentLink;studentLink=await must(student,'calendar_link_rotate_v1',{organization_scope:{org_id:org},link_id:studentLink.link.id,expected_version:studentLink.link.version},key());assert.equal((await feed(replaced)).status,404);
   const oldRotate=await call(student,'calendar_link_rotate_v1',body,k);assert.equal(oldRotate.result.ok,false);assert.equal(oldRotate.result.error.code,'NOT_FOUND');
   const oldCreate=await call(student,'calendar_link_create_v1',{organization_scope:{org_id:org},kinds:['lessons']},studentCreateKey);assert.equal(oldCreate.result.ok,false);assert.equal(oldCreate.result.error.code,'NOT_FOUND');
   await denied(student,'calendar_link_rotate_v1',body,'VERSION_CONFLICT');const revokeKey=key(),revoke={link_id:studentLink.link.id,expected_version:studentLink.link.version};await must(student,'calendar_link_revoke_v1',revoke,revokeKey);assert.equal((await feed(studentLink)).status,404);assert.equal((await must(student,'calendar_link_revoke_v1',revoke,revokeKey)).replayed,true);const closedReplay=await call(student,'calendar_link_rotate_v1',body,k);assert.equal(closedReplay.result.ok,false);assert.equal(closedReplay.result.error.code,'NOT_FOUND');
  });
  await t.test('live membership/account/org loss closes feeds while own revoke remains possible',async()=>{
   studentLink=await create(['lessons'],student);await db.query("update core.account_links set state='revoked' where org_id=$1 and account_id=$2",[org,member.id]);assert.equal((await feed(studentLink)).status,404);await must(student,'calendar_link_revoke_v1',{link_id:studentLink.link.id,expected_version:studentLink.link.version},key());await db.query("update core.account_links set state='active' where org_id=$1 and account_id=$2",[org,member.id]);
   await db.query("update core.accounts set state='pending' where id=$1",[account.id]);assert.equal((await feed(ownerLink)).status,404);await db.query("update core.accounts set state='active' where id=$1",[account.id]);
   const before=await rows('select state from core.organizations where id=$1',[org]);await db.query("update core.organizations set state='closed' where id=$1",[org]);assert.equal((await feed(ownerLink)).status,404);await must(owner,'calendar_link_revoke_v1',{link_id:ownerLink.link.id,expected_version:ownerLink.link.version},key());await db.query('update core.organizations set state=$1 where id=$2',[before[0].state,org]);
  });
 }finally{await db.end();await new Promise(resolve=>proxy.close(resolve));}
});
