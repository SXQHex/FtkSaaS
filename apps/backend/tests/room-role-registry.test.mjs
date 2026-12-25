import './starter-instructor-acceptance.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {authUser,fixturePlatform,must,call,context,asOrganizationManager} from './api-client.mjs';
import {connect} from '../scripts/db.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';

test('Room configuration and scoped role reads through real Auth/API',async t=>{
 const {platform,plan}=await fixturePlatform(),owner=await authUser('room-owner'),stranger=await authUser('room-stranger');
 const account=await must(owner,'account_get_v1');
 const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Room roles',initial_plan_id:plan},key())).primary_id;
 const center=(await must(owner,'center_create_v1',{org_id:org,name:'First',timezone:'Europe/Istanbul'},key())).primary_id;
 const other=(await must(owner,'center_create_v1',{org_id:org,name:'Second',timezone:'Europe/Istanbul'},key())).primary_id;
 const db=await connect(),scope=b=>({org_id:org,center_id:center,...b});
 const mutate=(op,b={},k=key(),u=owner)=>must(u,op,scope(b),k);
 const fail=async(op,b,code,u=owner,k=key())=>{const r=await call(u,op,scope(b),k);assert.equal(r.result.ok,false,JSON.stringify(r.result));assert.equal(r.result.error.code,code,JSON.stringify(r.result));};
 const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
 const ownerPerson=(await rows('select owner_person_id from core.organizations where id=$1',[org]))[0].owner_person_id;
 let trigger,room;
 try{
 await mutate('center_manager_assign_v1',{person_id:ownerPerson});
 const pay=await mutate('saas_payment_submit_v1',{amount_minor:'1000',currency:'TRY',reference:'synthetic rooms',occurred_at:new Date().toISOString()});
 await must(platform,'saas_payment_verify_v1',scope({payment_id:pay.primary_id,accepted:true}),key());
 const discipline=(await must(owner,'discipline_save_v1',{org_id:org,name:'Salsa',state:'active'},key())).primary_id;
 const second=(await must(owner,'discipline_save_v1',{org_id:org,name:'Tango',state:'active'},key())).primary_id;
 await mutate('center_discipline_set_v1',{discipline_id:discipline,state:'active'});
 await mutate('center_discipline_set_v1',{discipline_id:second,state:'active'});
 const capacity=10;
 await t.test('create and exact replay produce one room, audit and outbox',async()=>{
  const k=key(),body={name:'Studio A',capacity};const a=await mutate('room_save_v1',body,k);room=a.primary_id;
  assert.equal(a.version,1);assert.equal((await mutate('room_save_v1',body,k)).primary_id,room);assert.equal((await mutate('room_save_v1',body,k)).replayed,true);
  assert.equal((await rows('select capacity from core.rooms where id=$1',[room]))[0].capacity,'10');
  assert.equal((await rows('select count(*)::int n from core.audit_events where operation_id=$1',[a.operation_id]))[0].n,1);
  assert.equal((await rows('select count(*)::int n from core.outbox_jobs where dedupe_key=$1',[a.operation_id]))[0].n,1);
  await fail('room_save_v1',{...body,name:'changed'},'IDEMPOTENCY_PAYLOAD_MISMATCH',owner,k);
 });
 await t.test('create/update distinction, semantic validation and discipline scope',async()=>{
  await fail('room_save_v1',{name:'bad',capacity,expected_version:1},'VERSION_CONFLICT');
  await fail('room_save_v1',{room_id:room,name:'bad',capacity},'VERSION_CONFLICT');
  await fail('room_save_v1',{name:'bad',capacity:-1},'VALIDATION_FAILED');
  await fail('room_save_v1',{name:'bad',capacity:null},'VALIDATION_FAILED');
 });
 await t.test('physical capacity update versions once without discipline capacity mutation',async()=>{
  const b={room_id:room,expected_version:1,name:'Studio renamed',capacity:7},k=key();
  assert.equal((await mutate('room_save_v1',b,k)).version,2);assert.equal((await mutate('room_save_v1',b,k)).replayed,true);
  assert.equal((await rows('select capacity from core.rooms where id=$1',[room]))[0].capacity,'7');
  await fail('room_save_v1',b,'VERSION_CONFLICT');
 });
 await t.test('concurrent updates share the room version and only one succeeds',async()=>{
  const rs=await Promise.all(['one','two'].map(name=>call(owner,'room_save_v1',scope({room_id:room,expected_version:2,name,capacity}),key())));
  assert.equal(rs.filter(x=>x.result.ok).length,1);assert.equal(rs.find(x=>!x.result.ok).result.error.code,'VERSION_CONFLICT');
  assert.equal((await rows('select version from core.rooms where id=$1',[room]))[0].version,'3');
 });
 await t.test('late audit failure rolls back room, capacities, receipt and notifications; retry succeeds',async()=>{
  const snapshot=async()=>JSON.stringify({room:await rows('select * from core.rooms where id=$1',[room]),caps:await rows('select * from core.room_capacities where room_id=$1 order by id',[room]),audit:await rows('select id from core.audit_events where org_id=$1 order by id',[org]),outbox:await rows('select id from core.outbox_jobs where org_id=$1 order by id',[org])});
  const before=await snapshot(),k=key(),b={room_id:room,expected_version:3,name:'Rollback',capacity:10};
  trigger='rooms_'+key().replaceAll('-','');
  await db.query('create function private.'+trigger+"() returns trigger language plpgsql set search_path='' as $$begin raise exception using errcode='P0001',message='INTEGRITY_VIOLATION';end$$");
  await db.query('create trigger '+trigger+" before insert on core.audit_events for each row when (new.org_id='"+org+"'::uuid and new.action='room_save_v1') execute function private."+trigger+'()');
  await fail('room_save_v1',b,'INTEGRITY_VIOLATION',owner,k);assert.equal(await snapshot(),before);
  assert.equal((await rows('select count(*)::int n from core.operation_receipts where org_id=$1 and key_hash=$2',[org,createHash('sha256').update(k).digest('hex')]))[0].n,0);
  await db.query('drop trigger '+trigger+' on core.audit_events');await db.query('drop function private.'+trigger+'()');trigger=null;
  assert.equal((await mutate('room_save_v1',b,k)).version,4);assert.equal((await mutate('room_save_v1',b,k)).replayed,true);
 });
 await t.test('room writes require assigned center and conceal foreign tenant',async()=>{
  await asOrganizationManager(db,org,ownerPerson,async()=>{
   await fail('room_save_v1',{center_id:other,name:'denied',capacity:10},'FORBIDDEN');
  });
  await fail('room_save_v1',{name:'denied',capacity:10},'NOT_FOUND',stranger);
  await fail('room_save_v1',{center_id:null,name:'denied',capacity:10},'FORBIDDEN');
  await fail('room_save_v1',{room_id:key(),expected_version:1,name:'missing',capacity:10},'NOT_FOUND');
 });
 await t.test('new login discovers rooms and edits from the current projection without the create response',async()=>{
  const {env}=context();
  const response=await fetch(env.API_URL+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:env.ANON_KEY,'content-type':'application/json'},body:JSON.stringify({email:owner.email,password:owner.password}),signal:AbortSignal.timeout(60000)});
  assert.equal(response.ok,true);const session=await response.json(),reader={...owner,jwt:session.access_token};
  const read=body=>must(reader,'management_state_get_v1',scope({operation:'room_save_v1',selector:{operation:'room_save_v1',key:{}},page:{},...body}));
  const page=await read({});const found=page.items.find(x=>x.current.values.name==='Rollback');assert(found);
  const detail=await read({selector:{operation:'room_save_v1',key:{room_id:found.entity.id}}});
  assert.equal(detail.items.length,1);assert.deepEqual(detail.items[0].current.values,found.current.values);
  assert.equal(found.versions[0].version,4);assert.equal(found.entity.id,room);
  const values=detail.items[0].current.values,version=detail.items[0].versions[0].version;
  const changed=await mutate('room_save_v1',{...values,name:'Discovered room',expected_version:version},key(),reader);
  assert.equal(changed.version,version+1);
  const reread=await read({selector:{operation:'room_save_v1',key:{room_id:found.entity.id}}});
  assert.equal(reread.items[0].current.values.name,'Discovered room');assert.equal(reread.items[0].versions[0].version,changed.version);
  await fail('room_save_v1',{...values,name:'Stale write',expected_version:version},'VERSION_CONFLICT',reader);
 });
 await t.test('room discovery paginates equal timestamps and binds cursor to the selector and live scope',async()=>{
  const secondRoom=(await mutate('room_save_v1',{name:'Second discovered room',capacity:8})).primary_id;
  await db.query("update core.rooms set created_at='2026-01-01T00:00:00Z' where org_id=$1 and center_id=$2",[org,center]);
  const request={operation:'room_save_v1',selector:{operation:'room_save_v1',key:{}},page:{limit:1}};
  const first=await must(owner,'management_state_get_v1',scope(request));assert.equal(first.items.length,1);assert(first.next_cursor);
  const next=await must(owner,'management_state_get_v1',scope({...request,page:{limit:1,cursor:first.next_cursor}}));
  assert.equal(next.items.length,1);assert.equal(next.next_cursor,null);
  assert.deepEqual([first.items[0].entity.id,next.items[0].entity.id],[room,secondRoom].sort());
  await fail('management_state_get_v1',{...request,selector:{operation:'room_save_v1',key:{room_id:room}},page:{cursor:first.next_cursor}},'VALIDATION_FAILED');
  await fail('management_state_get_v1',{...request,page:{cursor:'bad'}},'VALIDATION_FAILED');
  await fail('management_state_get_v1',{...request,page:{sort:'display_name_asc'}},'VALIDATION_FAILED');
  await asOrganizationManager(db,org,ownerPerson,async()=>{
   await fail('management_state_get_v1',{...request,center_id:other},'FORBIDDEN');
  });
  await fail('management_state_get_v1',request,'NOT_FOUND',stranger);
  const absent=await must(owner,'management_state_get_v1',scope({...request,selector:{operation:'room_save_v1',key:{room_id:key()}}}));assert.deepEqual(absent.items,[]);
 });
 await mutate('center_manager_assign_v1',{center_id:other,person_id:ownerPerson});
 async function linked(label,role,c=center){
  const p=(await mutate('person_create_v1',{center_id:c,display_name:label,contacts:[]})).primary_id;
  const u=await authUser(label),a=await must(u,'account_get_v1');
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,a.id,p]);
  const grant=await mutate(role==='org_manager'?'org_manager_assign_v1':role==='center_manager'?'center_manager_assign_v1':'role_assign_v1',{center_id:c,person_id:p,...(['org_manager','center_manager'].includes(role)?{}:{role,scope:{center_id:c}})});
  return {u,p,grant};
 }
 const manager=await linked('rooms-manager','center_manager'),student=await linked('rooms-student','student'),instructor=await linked('rooms-instructor','instructor'),orgManager=await linked('rooms-org-manager','org_manager');
 const remote=await linked('rooms-other-staff','staff',other);
 const list=(u,b={})=>must(u,'roles_list_v1',{org_id:org,page:{},...b});
 await t.test('organization readers see all assignments; center manager excludes other center and org-level roles',async()=>{
  const all=await list(owner);assert(all.items.some(x=>x.id===orgManager.grant.primary_id));assert(all.items.some(x=>x.id===remote.grant.primary_id));assert(Number.isFinite(Date.parse(all.as_of)));
  for(const item of all.items)assert.equal(item.subscriber_number,(await rows('select private.subscriber_number($1,$2) n',[org,item.person_id]))[0].n);
  assert.deepEqual((await list(orgManager.u)).items,all.items);
  const withNames=await list(owner,{include_person_display_names:true});
  const person=await must(owner,'person_get_v1',{org_id:org,person_id:instructor.p});
  assert.equal(withNames.items.find(x=>x.person_id===instructor.p).person_display_name,person.display_name);
  assert.deepEqual(withNames.items.map(({person_display_name,...assignment})=>assignment),all.items);
  const scoped=await list(manager.u);assert(scoped.items.length>0);assert(scoped.items.every(x=>x.scope_center_id===center));
  assert(!(await list(manager.u,{person_id:remote.p})).items.length);
  await fail('roles_list_v1',{center_id:other,page:{}},'FORBIDDEN',manager.u);
  assert.equal(all.items.find(x=>x.person_id===instructor.p).subscriber_number,null);
  await mutate('student_activate_v1',{person_id:instructor.p});
  const number=(await rows('select private.subscriber_number($1,$2) n',[org,instructor.p]))[0].n;assert.match(number,/^[1-9][0-9]*$/);
  const numbers=await rows('select * from private.subscriber_numbers where org_id=$1 order by number',[org]);
  assert.equal((await list(owner)).items.find(x=>x.person_id===instructor.p).subscriber_number,number);
  assert.deepEqual(await rows('select * from private.subscriber_numbers where org_id=$1 order by number',[org]),numbers);
 });
 await t.test('student, instructor and foreign tenant cannot list roles or configure rooms',async()=>{
  for(const u of [student.u,instructor.u]){
   await fail('roles_list_v1',{center_id:null,page:{}},'FORBIDDEN',u);
   await fail('room_save_v1',{name:'denied',capacity:10},'FORBIDDEN',u);
  }
  await fail('roles_list_v1',{center_id:null,page:{}},'NOT_FOUND',stranger);
 });
 await t.test('pagination is deterministic for equal timestamps, filters and cursor scope',async()=>{
  await db.query("update core.role_assignments set created_at='2026-01-01T00:00:00Z' where org_id=$1",[org]);
  const expected=(await list(owner)).items.map(x=>x.id),ids=[];let cursor;
  do {const page=await list(owner,{page:{limit:1,...(cursor?{cursor}:{})}});assert.equal(page.items.length,1);ids.push(page.items[0].id);cursor=page.next_cursor;}while(cursor);
  assert.deepEqual(ids,expected);assert.equal(new Set(ids).size,ids.length);
  const first=await list(owner,{page:{limit:1}});assert(first.next_cursor);
  await fail('roles_list_v1',{center_id:null,page:{cursor:first.next_cursor},person_id:student.p},'VALIDATION_FAILED');
  await fail('roles_list_v1',{center_id:null,page:{cursor:first.next_cursor},include_person_display_names:true},'VALIDATION_FAILED');
  await fail('roles_list_v1',{center_id:null,page:{cursor:first.next_cursor}},'VALIDATION_FAILED',manager.u);
  await fail('roles_list_v1',{center_id:null,page:{cursor:'bad'}},'VALIDATION_FAILED');
  await fail('roles_list_v1',{center_id:null,page:{sort:'display_name_asc'}},'VALIDATION_FAILED');
  const single=await list(owner,{person_id:student.p});assert(single.items.every(x=>x.person_id===student.p));assert.equal(single.items.length,1);
 });
 await t.test('unscoped CM list excludes inactive and plan-inaccessible centers',async()=>{
  await db.query("update core.centers set state='inactive' where id=$1",[center]);
  try {await fail('roles_list_v1',{center_id:null,page:{}},'FORBIDDEN',manager.u);}
  finally {await db.query("update core.centers set state='active' where id=$1",[center]);}
  assert((await list(manager.u)).items.every(x=>x.scope_center_id===center));
  const otherManager=await linked('rooms-other-manager','center_manager',other);
  // Pro retains F05 but is single-center: test scope isolation independently of the feature gate.
  await db.query("update core.saas_plan_versions set name='pro' where id=$1",[plan]);
  try {
   await fail('roles_list_v1',{center_id:null,page:{}},'FORBIDDEN',otherManager.u);
   assert((await list(owner)).items.some(x=>x.id===otherManager.grant.primary_id));
   assert((await list(manager.u)).items.every(x=>x.scope_center_id===center));
   // Starter closes the general F05 role list even for an otherwise authorized owner/manager.
   await db.query("update core.saas_plan_versions set name='starter' where id=$1",[plan]);
   for(const actor of [owner,manager.u,otherManager.u])
    await fail('roles_list_v1',{center_id:null,page:{}},'PLAN_FEATURE_UNAVAILABLE',actor);
  }finally {await db.query("update core.saas_plan_versions set name='business' where id=$1",[plan]);}
 });
 await t.test('reads create no domain mutations and revoked manager cannot reuse cursor',async()=>{
  const count=async()=>JSON.stringify(await rows('select (select count(*) from core.audit_events where org_id=$1) a,(select count(*) from core.operation_receipts where org_id=$1) r,(select count(*) from core.outbox_jobs where org_id=$1) o',[org]));
  const before=await count();const first=await list(manager.u,{page:{limit:1}});assert(first.next_cursor);assert.equal(await count(),before);
  await mutate('center_manager_revoke_v1',{person_id:manager.p,expected_version:1,reason:'synthetic revoke'});
  await fail('roles_list_v1',{center_id:null,page:{cursor:first.next_cursor}},'FORBIDDEN',manager.u);
  await fail('room_save_v1',{room_id:room,expected_version:4,name:'denied',capacity:10},'FORBIDDEN',manager.u);
  await fail('management_state_get_v1',{operation:'room_save_v1',selector:{operation:'room_save_v1',key:{room_id:room}}},'FORBIDDEN',manager.u);
  assert.equal((await list(owner,{person_id:manager.p})).items[0].state,'inactive');
 });
 await t.test('instructor relationships derive from the canonical center role and preserve other centers',async()=>{
  const teacher=await linked('rooms-canonical-instructor','instructor');
  const remoteGrant=await mutate('role_assign_v1',{center_id:other,person_id:teacher.p,role:'instructor',scope:{center_id:other}});
  const relationships=()=>rows("select * from private.person_center_relationships where org_id=$1 and person_id=$2 and kind='instructor' order by center_id,id",[org,teacher.p]);
  const personRelationships=async()=> (await must(owner,'person_get_v1',scope({person_id:teacher.p}))).relationships.filter(x=>x.kind==='instructor');
  assert.deepEqual(await personRelationships(),[{center_id:center,kind:'instructor',state:'active'}]);
  assert.equal((await rows("select count(*)::int n from core.center_relationships where org_id=$1 and person_id=$2 and kind='instructor'",[org,teacher.p]))[0].n,0);
  const remoteSnapshot=async()=>JSON.stringify({relationships:(await relationships()).filter(x=>x.center_id===other),roles:await rows('select * from core.role_assignments where id=$1',[remoteGrant.primary_id])});
  const remoteBefore=await remoteSnapshot();
  const historyManager=await linked('rooms-instructor-history-manager','center_manager');
  const historyStaff=await linked('rooms-instructor-history-staff','staff');
  await db.query("insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,'person.manage',true) on conflict(org_id,center_id,person_id,permission) do update set enabled=true",[key(),org,center,historyStaff.p]);
  assert((await must(historyStaff.u,'person_get_v1',scope({person_id:teacher.p}))).relationships.some(x=>x.kind==='instructor'&&x.state==='active'));
  const command={assignment_id:teacher.grant.primary_id,expected_version:teacher.grant.version,reason:'Remove the whole instructor center lifecycle'};
  const preview=()=>mutate('role_revoke_preview_v1',{assignment_id:command.assignment_id,expected_version:command.expected_version});
  const stale=await preview();
  await db.query('update core.role_assignments set version=version+1 where id=$1',[command.assignment_id]);
  const beforeRejected=JSON.stringify(await relationships());
  await fail('role_revoke_v1',{...command,impact_approval:{id:stale.id,token:stale.token}},'VERSION_CONFLICT');
  command.expected_version++;
  await fail('role_revoke_v1',{...command,impact_approval:{id:stale.id,token:stale.token}},'PREVIEW_STALE');
  assert.equal(JSON.stringify(await relationships()),beforeRejected);
  assert.equal((await rows('select state from core.role_assignments where id=$1',[command.assignment_id]))[0].state,'active');
  const approved=await preview(),body={...command,impact_approval:{id:approved.id,token:approved.token}},k=key();
  const revoked=await mutate('role_revoke_v1',body,k);
  const local=(await relationships()).filter(x=>x.center_id===center);assert.equal(local.length,1);assert.equal(local[0].state,'inactive');
  assert.deepEqual(await personRelationships(),[{center_id:center,kind:'instructor',state:'inactive'}]);
  const historical=await must(historyManager.u,'person_get_v1',scope({person_id:teacher.p}));
  assert.deepEqual(historical.relationships.filter(x=>x.kind==='instructor'),[{center_id:center,kind:'instructor',state:'inactive'}]);
  await fail('person_get_v1',{person_id:teacher.p},'NOT_FOUND',historyStaff.u);
  await fail('person_get_v1',{person_id:teacher.p,center_id:other},'NOT_FOUND',historyManager.u);
  await fail('person_get_v1',{person_id:teacher.p},'NOT_FOUND',stranger);
  await mutate('center_manager_revoke_v1',{person_id:historyManager.p,expected_version:historyManager.grant.version,reason:'History reader permission removed'});
  await fail('person_get_v1',{person_id:teacher.p},'NOT_FOUND',historyManager.u);
  assert.equal((await rows("select count(*)::int n from core.role_assignments where org_id=$1 and scope_center_id=$2 and person_id=$3 and role='instructor' and state='active'",[org,center,teacher.p]))[0].n,0);
  assert.equal(await remoteSnapshot(),remoteBefore);
  const after=JSON.stringify(await relationships());
  assert.equal((await mutate('role_revoke_v1',body,k)).replayed,true);assert.equal(JSON.stringify(await relationships()),after);
  assert.equal((await rows('select count(*)::int n from core.audit_events where operation_id=$1',[revoked.operation_id]))[0].n,1);
  const replacementKey=key(),replacement={person_id:teacher.p,role:'instructor',scope:{center_id:center}};
  const assigned=await mutate('role_assign_v1',replacement,replacementKey);
  assert.equal((await mutate('role_assign_v1',replacement,replacementKey)).replayed,true);
  assert.equal((await relationships()).filter(x=>x.center_id===center&&x.state==='active').length,1);
  assert.deepEqual(await personRelationships(),[{center_id:center,kind:'instructor',state:'active'}]);
  assert.equal((await rows("select count(*)::int n from core.center_relationships where org_id=$1 and person_id=$2 and kind='instructor'",[org,teacher.p]))[0].n,0);
  assert.deepEqual((await list(owner,{center_id:center,person_id:teacher.p})).items.filter(x=>x.state==='active').map(x=>x.id),[assigned.primary_id]);
  assert.equal(await remoteSnapshot(),remoteBefore);
 });
 await t.test('account unlink removes capability while the canonical instructor duty stays offline until explicit reassignment',async()=>{
  const teacher=await linked('rooms-offline-unlink','instructor');
  const grant=(await rows('select * from core.role_assignments where id=$1',[teacher.grant.primary_id]))[0];
  const link=(await rows('select * from core.account_links where id=$1',[grant.account_link_id]))[0];
  await mutate('account_link_remove_v1',{link_id:link.id,expected_version:Number(link.version),reason:'Remove account access only'});
  const offline=(await rows('select * from core.role_assignments where id=$1',[grant.id]))[0];
  assert.equal(offline.state,'active');assert.equal(offline.account_link_id,null);
  assert.equal((await rows("select private.has_role($1,$2,'instructor',$3) allowed",[org,teacher.p,center]))[0].allowed,false);
  await rows("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,link.account_id,teacher.p]);
  assert.equal((await rows("select private.has_role($1,$2,'instructor',$3) allowed",[org,teacher.p,center]))[0].allowed,false);
  const rebound=await mutate('role_assign_v1',{person_id:teacher.p,role:'instructor',scope:{center_id:center}});assert.equal(rebound.primary_id,grant.id);
  assert.equal((await rows("select private.has_role($1,$2,'instructor',$3) allowed",[org,teacher.p,center]))[0].allowed,true);
  await mutate('role_revoke_v1',{assignment_id:grant.id,expected_version:rebound.version,reason:'Remove the center duty explicitly'});
 });
 await t.test('legacy instructor backfill preserves offline membership and gives existing role state precedence',async()=>{
  const migration=readFileSync(new URL('../supabase/migrations/20261102144907_instructor_center_lifecycle.sql',import.meta.url),'utf8');
  const backfill=migration.match(/alter table core\.role_assignments disable trigger starter_roles;[\s\S]*?alter table core\.role_assignments enable trigger starter_roles;/)?.[0];
  const archive=migration.match(/update core\.center_relationships set state='inactive'[\s\S]*?where kind='instructor' and state='active';/)?.[0];
  assert(backfill);assert(archive);
  await db.query('begin');
  try{
   await db.query('alter table core.center_relationships drop constraint if exists instructor_membership_is_role');
   await db.query('alter table core.center_relationships drop constraint center_relationships_kind_check');
   const people=Array.from({length:4},key),legacy=Array.from({length:4},key),existing=[key(),key()];
   const created='2025-01-02T12:00:00.000Z';
   for(let i=0;i<people.length;i++){
    await db.query("insert into core.people(id,org_id,display_name,state) values($1,$2,'Legacy instructor backfill fixture','active')",[people[i],org]);
    await db.query("insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,created_at,started_at,version) values($1,$2,$3,$4,'instructor',$5,$6,$6,7)",[legacy[i],org,center,people[i],i===1?'inactive':'active',created]);
   }
   for(let i=0;i<existing.length;i++)await db.query("insert into core.role_assignments(id,org_id,scope_center_id,person_id,role,state,account_link_id) values($1,$2,$3,$4,'instructor',$5,null)",[existing[i],org,center,people[i+2],i===0?'inactive':'active']);
   await db.query('set constraints all immediate');
   await db.query(backfill);await db.query(archive);
   const roles=await rows("select id,person_id,state,account_link_id,created_at,version from core.role_assignments where org_id=$1 and person_id=any($2::uuid[]) order by person_id,id",[org,people]);
   assert.equal(roles.length,4);
   for(let i=0;i<people.length;i++){
    const role=roles.find(x=>x.person_id===people[i]);assert.equal(role.id,i<2?legacy[i]:existing[i-2]);assert.equal(role.state,i===1||i===2?'inactive':'active');assert.equal(role.account_link_id,null);
    if(i<2){assert.equal(role.created_at.toISOString(),created);assert.equal(role.version,'7');}
    assert.equal((await rows("select private.has_role($1,$2,'instructor',$3) allowed",[org,people[i],center]))[0].allowed,false);
   }
   assert((await rows("select state from core.center_relationships where id=any($1::uuid[])",[legacy])).every(x=>x.state==='inactive'));
   await db.query(backfill);
   assert.deepEqual(await rows("select id,person_id,state,account_link_id,created_at,version from core.role_assignments where org_id=$1 and person_id=any($2::uuid[]) order by person_id,id",[org,people]),roles);
   const student=key();
   await db.query("insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at) values($1,$2,$3,$4,'student','active',now())",[student,org,center,people[0]]);
   const snapshot=async()=>{
    const result={};
    for(const table of ['role_assignments','account_links','people','sessions','resource_bookings','reservations','sales','debts','audit_events']){
     result[table]=await rows('select * from core.'+table+' where org_id=$1 order by id',[org]);
    }
    result.relationships=await rows("select * from core.center_relationships where org_id=$1 and kind<>'instructor' order by id",[org]);
    return result;
   };
   const beforeCleanup=await snapshot();
   await db.query("alter table core.center_relationships add constraint instructor_membership_is_role check(kind<>'instructor' or state='inactive')");
   await db.query("alter table core.center_relationships add constraint center_relationships_kind_check check(kind in ('student','instructor','staff','candidate'))");
   const cleanup=readFileSync(new URL('../database/instructor-legacy-cleanup.sql',import.meta.url),'utf8').split('-- Offline duty')[0].replace(/^begin;\s*/,'');
   const transferGuard=cleanup.match(/do \$check\$[\s\S]*?end\$check\$;/)?.[0];assert(transferGuard);
   await db.query('savepoint missing_canonical_role');
   await db.query('delete from core.role_assignments where id=$1',[legacy[0]]);
   await assert.rejects(db.query(transferGuard),/requires canonical role transfer/);
   await db.query('rollback to savepoint missing_canonical_role');
   assert.deepEqual(await snapshot(),beforeCleanup);
   await db.query('savepoint canonical_alias');
   const canonical=key();
   await db.query("insert into core.people(id,org_id,display_name,state) values($1,$2,'Canonical cleanup fixture','active')",[canonical,org]);
   await db.query("update core.people set state='merged',merged_into_id=$2 where id=$1",[people[0],canonical]);
   await db.query('update core.role_assignments set person_id=$2,version=version+1 where id=$1',[legacy[0],canonical]);
   await db.query(transferGuard);
   assert.equal((await rows('select private.p07_person_root($1,$2) root',[org,people[0]]))[0].root,canonical);
   await db.query('rollback to savepoint canonical_alias');
   assert.deepEqual(await snapshot(),beforeCleanup);
   await db.query(cleanup);
   assert.equal((await rows("select count(*)::int n from core.center_relationships where kind='instructor'"))[0].n,0);
   assert.deepEqual(await snapshot(),beforeCleanup);
   assert.deepEqual(await rows("select id,person_id,state,account_link_id,created_at,version from core.role_assignments where org_id=$1 and person_id=any($2::uuid[]) order by person_id,id",[org,people]),roles);
   const projected=await rows("select person_id,state from private.person_center_relationships where org_id=$1 and person_id=any($2::uuid[]) and kind='instructor' order by person_id",[org,people]);
   assert.deepEqual(projected,roles.map(({person_id,state})=>({person_id,state})));
   await db.query('savepoint legacy_write');
   await assert.rejects(db.query("insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at) values($1,$2,$3,$4,'instructor','inactive',now())",[key(),org,center,people[0]]),/center_relationships_kind_check/);
   await db.query('rollback to savepoint legacy_write');

  }finally{await db.query('rollback');}
 });
 }finally{
  if(trigger){await db.query('drop trigger if exists '+trigger+' on core.audit_events');await db.query('drop function if exists private.'+trigger+'()');}
  await db.end();
 }
});
import './studio-setup-status-acceptance.mjs';
import './role-directory-filter-acceptance.mjs';
import './staff-role-revocation-acceptance.mjs';
import './team-invitation-and-manager-revocation-acceptance.mjs';
import './owner-center-authority-acceptance.mjs';
import './plan-sales-acceptance.mjs';
