import test from 'node:test';
import assert from 'node:assert/strict';
import {preparationFixture} from './starter-preparation-fixture.mjs';
import {acceptSessionOffer,authUser,must,call} from './api-client.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';

test('W1-BE-35 role and state filters precede paging and preserve native manager visibility and commands',async t=>{
 const f=await preparationFixture({studentUser:true,studentMembership:true});
 const {db,org,center,api,owner,student,studentPerson}=f;t.after(()=>db.end());
 await db.query("update core.saas_plan_versions set name='business' where id=$1",[f.plan]);
 const other=(await must(owner,'center_create_v1',{org_id:org,name:'Synthetic remote team',timezone:'UTC'},key())).primary_id;
 const ownerPerson=(await db.query('select owner_person_id from core.organizations where id=$1',[org])).rows[0].owner_person_id;
 await api('center_manager_assign_v1',{center_id:other,person_id:ownerPerson});
 await api('role_assign_v1',{person_id:studentPerson,role:'student',scope:{center_id:center}});
 const linked=async(label,role,scope=center)=>{
  const user=await authUser(label.toLowerCase().replaceAll(' ','-')),account=await must(user,'account_get_v1');
  const person=(await api('person_create_v1',{display_name:label,contacts:[]})).primary_id;
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,account.id,person]);
  const grant=await api(role==='org_manager'?'org_manager_assign_v1':'center_manager_assign_v1',{center_id:scope,person_id:person});
  return {user,person,grant};
 };
 const cm=await linked('Synthetic team CM','center_manager');
 const remote=await linked('Synthetic remote CM','center_manager',other);
 const om=await linked('Synthetic team OM','org_manager');
 const omOrganizations=await must(om.user,'organizations_list_v1',{page:{},include_self_management_scope:true});
 assert.deepEqual(omOrganizations.items.find(item=>item.id===org)?.self_management_scope,
  {owner:false,org_manager:true,managed_center_ids:[]});
 const retired=await linked('Synthetic former OM','org_manager');
 const read=(body={},user=owner)=>must(user,'roles_list_v1',{org_id:org,page:{},...body});
 const reject=async(body,code,user=owner)=>{
  const {result}=await call(user,'roles_list_v1',{org_id:org,page:{},...body});
  assert.equal(result.ok,false);assert.equal(result.error.code,code);
 };
 const allBefore=await read();
 const retiredRole=allBefore.items.find(x=>x.id===retired.grant.primary_id);
 await api('org_manager_revoke_v1',{person_id:retired.person,expected_version:retiredRole.version,reason:'Synthetic team history'});
 const expected=async(role,state,scope)=> (await db.query('select id from core.role_assignments where org_id=$1 and role=$2 and ($3::text is null or state=$3) and ($4::uuid is null or scope_center_id=$4) order by created_at,id',[org,role,state??null,scope??null])).rows.map(x=>x.id);
 const all=await read(),allIds=all.items.map(x=>x.id);
 for(const state of ['active','inactive']){
  const result=await read({role:'org_manager',state,page:{limit:1}});
  assert.deepEqual(result.items.map(x=>x.id),await expected('org_manager',state));
  assert.equal(result.next_cursor,null);assert.equal(result.items.length,1);
 }
 const first=await read({role:'org_manager',page:{limit:1}});
 assert(first.next_cursor);assert.equal(first.items.length,1);
 const next=await read({role:'org_manager',page:{limit:1,cursor:first.next_cursor}});
 assert.equal(next.next_cursor,null);assert.deepEqual([...first.items,...next.items].map(x=>x.id),await expected('org_manager'));
 assert([...first.items,...next.items].every(x=>allIds.includes(x.id)));
 assert.deepEqual((await read({role:'org_manager',state:'active',person_id:om.person})).items.map(x=>x.id),[om.grant.primary_id]);
 assert.deepEqual((await read({center_id:center,role:'org_manager'})).items,[]);
 assert.deepEqual((await read({role:'owner'})).items,[]); // Ownership is not synthesized as a stored assignment.
 const centered=await read({center_id:center,role:'center_manager',state:'active'});
 assert.deepEqual(centered.items.map(x=>x.id),await expected('center_manager','active',center));
 assert(!centered.items.some(x=>x.id===remote.grant.primary_id));
 for(const body of [{role:'center_manager'},{role:'org_manager',state:'active'},{role:'org_manager',person_id:om.person},{role:'org_manager',center_id:center}])await reject({...body,page:{cursor:first.next_cursor}},'VALIDATION_FAILED');
 await reject({role:'org_manager',page:{cursor:first.next_cursor}},'VALIDATION_FAILED',om.user);
 const cmFirst=await read({role:'center_manager',state:'active',page:{limit:1}},cm.user);
 assert(cmFirst.next_cursor);assert(cmFirst.items.every(x=>x.scope_center_id===center));
 assert.deepEqual((await read({role:'org_manager'},cm.user)).items,[]);
 await reject({center_id:other,role:'center_manager'},'FORBIDDEN',cm.user);
 await reject({role:'center_manager'},'FORBIDDEN',student);
 await api('role_assign_v1',{person_id:studentPerson,role:'staff',scope:{center_id:center}});
 await reject({role:'center_manager'},'FORBIDDEN',student);
 const badAssign=await call(student,'center_manager_assign_v1',{org_id:org,center_id:center,person_id:studentPerson},key());
 assert.equal(badAssign.result.ok,false);assert.equal(badAssign.result.error.code,'FORBIDDEN');
 const operational=await call(owner,'role_assign_v1',{org_id:org,center_id:center,person_id:studentPerson,role:'center_manager',scope:{center_id:center}},key());
 assert.equal(operational.result.ok,false);assert.equal(operational.result.error.code,'VALIDATION_FAILED');
 const foreign=await authUser('synthetic-foreign-team');await reject({role:'org_manager'},'NOT_FOUND',foreign);
 const safe=JSON.stringify(centered);for(const hidden of ['account_id','auth_user_id','token'])assert(!safe.includes(hidden));
 const before=(await db.query('select (select count(*) from core.role_assignments where org_id=$1) roles,(select count(*) from core.audit_events where org_id=$1) audits,(select count(*) from core.operation_receipts where org_id=$1) receipts',[org])).rows[0];
 await read({role:'center_manager',state:'active'});
 assert.deepEqual((await db.query('select (select count(*) from core.role_assignments where org_id=$1) roles,(select count(*) from core.audit_events where org_id=$1) audits,(select count(*) from core.operation_receipts where org_id=$1) receipts',[org])).rows[0],before);
 const cmRole=(await read({person_id:cm.person,role:'center_manager'})).items[0];
 await api('center_manager_revoke_v1',{person_id:cm.person,expected_version:cmRole.version,reason:'Synthetic live revocation'});
 await reject({role:'center_manager',state:'active',page:{cursor:cmFirst.next_cursor}},'FORBIDDEN',cm.user);
 await db.query("update core.saas_plan_versions set features=array_remove(features,'F05') where id=$1",[f.plan]);
 try{await reject({role:'org_manager'},'PLAN_FEATURE_UNAVAILABLE');}finally{await db.query("update core.saas_plan_versions set features=features||array['F05'] where id=$1",[f.plan]);}
});

test('W1-BE-42 native Starter self scope preserves live management authority and F05',async t=>{
 const f=await preparationFixture({studentUser:true,studentMembership:true});
 const {db,org,center,api,owner,student,studentPerson}=f;
 t.after(()=>db.end());
 const manager=await authUser('starter-self-manager'),account=await must(manager,'account_get_v1');
 const person=(await api('person_create_v1',{display_name:'Synthetic Starter center manager',contacts:[]})).primary_id;
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",
  [key(),org,account.id,person]);
 const grant=await api('center_manager_assign_v1',{person_id:person});
 const listing=async(user,option={include_self_management_scope:true})=>(await must(user,'organizations_list_v1',{page:{},...option})).items;
 const own=async(user,option)=>(await listing(user,option)).find(item=>item.id===org);
 const read=async user=>(await own(user))?.self_management_scope;
 const ownerScope={owner:true,org_manager:false,managed_center_ids:[center]};
 const managerScope={owner:false,org_manager:false,managed_center_ids:[center]};
 assert.deepEqual(await read(owner),ownerScope);
 assert.deepEqual(await read(manager),managerScope);
 assert.equal(await read(student),null);
 assert.deepEqual((await own(student)).self_context.centers.map(item=>item.center_id),[center]);
 const outsider=await authUser('starter-self-outsider');
 assert.equal(await own(outsider),undefined);
 const legacy=await own(owner,{});
 assert(!Object.hasOwn(legacy,'self_management_scope'));
 assert.deepEqual(await own(owner,{include_self_management_scope:false}),legacy);
 const suppliedPerson=await call(manager,'organizations_list_v1',{page:{},include_self_management_scope:true,person_id:studentPerson});
 assert.equal(suppliedPerson.result.error?.code,'VALIDATION_FAILED');

 const directory=(user,target)=>call(user,'roles_list_v1',{org_id:org,page:{},person_id:target});
 const assertStarterGate=async()=>{
  for(const [user,target] of [[owner,person],[manager,person],[manager,studentPerson]]){
   assert.equal((await directory(user,target)).result.error?.code,'PLAN_FEATURE_UNAVAILABLE');
  }
 };
 await assertStarterGate();
 const staff=await call(owner,'role_assign_v1',{org_id:org,center_id:center,person_id:studentPerson,role:'staff',scope:{center_id:center}},key());
 assert.equal(staff.result.error?.code,'PLAN_FEATURE_UNAVAILABLE');

 await api('center_manager_revoke_v1',{person_id:person,expected_version:grant.version,reason:'Synthetic live scope revocation'});
 assert.equal(await read(manager),null);
 assert.deepEqual(await read(owner),ownerScope);
 await api('center_manager_assign_v1',{person_id:person});
 assert.deepEqual(await read(manager),managerScope);

 // Reuse the same authenticated sessions before and after the effective plan
 // changes. The older first center is the kept center for this fixture.
 await db.query("update core.saas_plan_versions set name='business' where id=$1",[f.plan]);
 const remote=(await must(owner,'center_create_v1',{org_id:org,name:'Synthetic second managed center',timezone:'UTC'},key())).primary_id;
 assert.deepEqual(await read(owner),{...ownerScope,managed_center_ids:[center,remote].sort()});
 assert.deepEqual((await own(owner)).self_context.centers.map(x=>x.center_id),[center,remote].sort());
 await api('center_manager_assign_v1',{center_id:remote,person_id:person});
 assert.deepEqual(await read(manager),{...managerScope,managed_center_ids:[center,remote].sort()});
 assert((await directory(owner,person)).result.ok);
 await db.query("update core.saas_plan_versions set name='starter' where id=$1",[f.plan]);
 assert.deepEqual(await read(owner),ownerScope);
 assert.deepEqual(await read(manager),managerScope);
 assert.deepEqual((await own(owner)).self_context.centers.map(x=>x.center_id),[center]);
 await assertStarterGate();
});

test('XREQ-106 managers and staff read one live center permission list for themselves only',async t=>{
 const f=await preparationFixture({studentUser:true,studentMembership:true});
 const {db,org,center,api,owner,student,studentPerson}=f;t.after(()=>db.end());
 const plan=name=>db.query('update core.saas_plan_versions set name=$2 where id=$1',[f.plan,name]);
 await plan('business');
 const listing=async(user,option={include_self_center_permissions:true})=>(await must(user,'organizations_list_v1',{page:{},...option})).items.find(x=>x.id===org);
 const read=async user=>(await listing(user))?.self_center_permissions;
 const linked=async(label,operation,body={})=>{
  const user=await authUser(label),account=await must(user,'account_get_v1');
  const person=(await api('person_create_v1',{display_name:'Synthetic '+label,contacts:[]})).primary_id;
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,account.id,person]);
  await api(operation,{person_id:person,...body});return {user,person};
 };
 const settable=(await db.query('select private.settable_team_permissions() p')).rows[0].p;
 const grant=async(person,permission,enabled)=>{
  const current=(await db.query('select version from core.people where org_id=$1 and id=$2',[org,person])).rows[0];
  await api('permission_set_v1',{person_id:person,permission,enabled,expected_version:Number(current.version)});
 };
 const closeAll=async person=>{
  const current=(await db.query('select version from core.people where org_id=$1 and id=$2',[org,person])).rows[0];
  await api('permission_set_v1',{person_id:person,grants:settable.filter(p=>p!=='sale.discount').map(permission=>({permission,enabled:false})),expected_version:Number(current.version)});
 };
 const sql=async(expression,...args)=>(await db.query('select '+expression+' v',args)).rows[0].v;

 assert.equal(await read(student),null);
 const manager=await linked('permission-manager','center_manager_assign_v1');
 const reader=await linked('permission-org-manager','org_manager_assign_v1');
 const instructor=await linked('permission-instructor','role_assign_v1',{role:'instructor',scope:{center_id:center}});
 assert.equal(await read(reader.user),null);assert.equal(await read(instructor.user),null);
 const [managed]=await read(manager.user);
 assert.deepEqual({...managed,permissions:undefined},{center_id:center,center_manager:true,staff:false,permissions:undefined});
 const managerOnly=['center.manage','product.manage','entitlement.correct','finance.refund','event.close','attendance.correct','attendance.block','attendance.close','earnings.manage'];
 for(const permission of [...managerOnly,...settable.filter(p=>p!=='sale.discount')])assert(managed.permissions.includes(permission),permission);
 assert(!managed.permissions.includes('sale.discount'));
 await grant(manager.person,'sale.discount',true);
 assert((await read(manager.user))[0].permissions.includes('sale.discount'));

 const remote=(await must(owner,'center_create_v1',{org_id:org,name:'Synthetic remote permissions',timezone:'UTC'},key())).primary_id;
 const assigned=await api('role_assign_v1',{person_id:studentPerson,role:'staff',scope:{center_id:center}});
 const own=async()=>{const rows=await read(student);assert.equal(rows.length,1);assert.equal(rows[0].center_id,center);assert.equal(rows[0].staff,true);assert.equal(rows[0].center_manager,false);return rows[0].permissions;};
 assert.deepEqual(await own(),[...await sql('private.default_staff_permissions()'),'event.register'].sort());
 // Staff stored before the defaults keep only native invitation authority.
 await db.query('delete from core.permission_overrides where org_id=$1 and person_id=$2',[org,studentPerson]);
 assert.deepEqual(await own(),['invite.student']);
 assert.equal((await call(student,'roles_list_v1',{org_id:org,person_id:studentPerson,page:{}})).result.error?.code,'FORBIDDEN');
 const create=()=>call(student,'person_create_v1',{org_id:org,center_id:center,display_name:'Synthetic staff-created person',contacts:[]},key());
 assert.equal((await create()).result.error?.code,'FORBIDDEN');
 await grant(studentPerson,'person.manage',true);
 assert.deepEqual(await own(),['invite.student','person.manage','person.read','product.read']);
 assert((await create()).result.ok);
 await closeAll(studentPerson);assert.deepEqual(await own(),[]);

 for(const permission of settable.filter(p=>p!=='sale.discount')){
  await grant(studentPerson,permission,true);
  const permissions=await own();assert(permissions.includes(permission),permission);
  assert.equal(await sql('private.staff_grant($1,$2,$3,$4)',org,studentPerson,center,permission),true);
  assert.equal(permissions.includes('schedule.read'),await sql('private.schedule_staff($1,$2,$3)',org,studentPerson,center));
  for(const closed of managerOnly)assert(!permissions.includes(closed),closed);
  await closeAll(studentPerson);
  assert(!(await own()).includes(permission),permission);
 }
 assert.deepEqual(await own(),[]);
 assert.equal(await sql('private.can_invite($1,$2,$3,$2)',org,studentPerson,center),false);
 // A stored value outside the grantable list never becomes a permission.
 await db.query("insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,'finance.refund',true)",[key(),org,center,studentPerson]);
 assert.deepEqual(await own(),[]);
 await grant(studentPerson,'reservation.write',true);
 assert.deepEqual(await own(),['event.register','person.read','reservation.write','schedule.read']);
 assert.deepEqual(await sql('to_jsonb(private.center_permissions($1,$2,$3))',org,studentPerson,remote),[]);

 const legacy=await listing(student,{});assert(!Object.hasOwn(legacy,'self_center_permissions'));
 assert.equal((await call(student,'organizations_list_v1',{page:{},include_self_center_permissions:true,person_id:manager.person})).result.error?.code,'VALIDATION_FAILED');
 assert.equal(await read(await authUser('permission-outsider')),undefined);

 await plan('starter');
 try{assert.equal(await read(student),null);assert((await read(manager.user))[0].permissions.includes('schedule.manage'));}finally{await plan('business');}
 assert((await own()).includes('reservation.write'));
 await db.query("update core.role_assignments set state='inactive' where id=$1",[assigned.primary_id]);
 assert.equal(await read(student),null);
});

test('First staff assignment opens the default matrix and corrections stay with managers',async t=>{
 const f=await preparationFixture({studentUser:true,studentMembership:true});
 const {db,org,center,api,owner,studentPerson}=f;t.after(()=>db.end());
 await db.query("update core.saas_plan_versions set name='business' where id=$1",[f.plan]);
 const defaults=['attendance.draft','crm.daily','crm.read','invite.student','person.activate','person.manage','person.read','product.read','request.resolve','request.write','reservation.write','schedule.read'];
 const staff=await authUser('default-matrix-staff'),account=await must(staff,'account_get_v1');
 const person=(await api('person_create_v1',{display_name:'Synthetic default staff',contacts:[]})).primary_id;
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,account.id,person]);
 const stored=async()=>(await db.query('select permission,enabled from core.permission_overrides where org_id=$1 and center_id=$2 and person_id=$3 order by permission',[org,center,person])).rows;
 const enabled=async()=>(await stored()).filter(x=>x.enabled).map(x=>x.permission);
 const set=async(grants,expected)=>{
  const version=Number((await db.query('select version from core.people where id=$1',[person])).rows[0].version);
  const {result}=await call(owner,'permission_set_v1',{org_id:org,center_id:center,person_id:person,expected_version:version,grants},key());
  if(expected){assert.equal(result.error?.code,expected,JSON.stringify(result));return;}
  assert.equal(result.ok,true,JSON.stringify(result));return result.data;
 };
 const as=async(operation,body,durable=true)=>(await call(staff,operation,{org_id:org,center_id:center,...body},durable?key():undefined)).result;

 const assigned=await api('role_assign_v1',{person_id:person,role:'staff',scope:{center_id:center}});
 assert.deepEqual(await enabled(),defaults);assert.equal((await stored()).length,defaults.length);
 const audit=(await db.query("select diff from core.audit_events where org_id=$1 and operation_id=$2 and action='role_assign_v1'",[org,assigned.operation_id])).rows[0];
 assert.deepEqual(audit.diff.default_permissions,defaults);

 // The person who answers the phone reads the program, events, packages and members at once.
 const hour=3600000,interval={starts_at:new Date(Date.now()-hour).toISOString(),ends_at:new Date(Date.now()+72*hour).toISOString()};
 const event=async state=>{
  const id=key();await db.query("insert into core.events(id,org_id,center_id,name,starts_at,ends_at,timezone,venue,nominal,maximum,terms,state,published,attendance_state,attendance_revision) values($1,$2,$3,$4,$5,$6,'UTC',$7,10,10,$8,$9,false,'open',0)",
   [id,org,center,'Synthetic '+state,new Date(Date.now()+24*hour),new Date(Date.now()+25*hour),{kind:'external',timezone:'UTC',name:'Synthetic venue',address:'Synthetic fixture address'},{fee_minor:'0',currency:'TRY',full_payment_required:false,allowed_product_version_ids:[],
    cancellation:{cutoff_minutes:60,before_cutoff:'release',after_cutoff:'consume',no_show:'consume'},refund:{method:'none'}},state]);return id;
 };
 const announced=await event('published'),draft=await event('draft');
 const events=async()=>{const listed=await as('event_list_v1',{interval,page:{}},false);assert.equal(listed.ok,true,JSON.stringify(listed));return listed.data.items.map(x=>x.id);};
 assert.deepEqual(await events(),[announced]);
 assert.equal((await as('event_get_v1',{event_id:announced},false)).ok,true);
 assert.equal((await as('event_get_v1',{event_id:draft},false)).error?.code,'NOT_FOUND');
 const reads={schedule:()=>as('calendar_get_v1',{interval,page:{}},false),products:()=>as('products_list_v1',{page:{}},false),leads:()=>as('leads_list_v1',{page:{}},false)};
 for(const [name,read] of Object.entries(reads))assert.equal((await read()).ok,true,name);
 const people=async()=>(await as('people_list_v1',{page:{}},false)).data.items.map(x=>x.id);
 assert((await people()).includes(studentPerson));

 // A read stays without its writes; closing the read closes them; a write brings its read back.
 await set([{permission:'crm.daily',enabled:false}]);assert.equal((await reads.leads()).ok,true);
 // Their closing is covered in the schedule and event management test; store both as closed first.
 await set(['schedule.manage','event.manage'].map(permission=>({permission,enabled:false})));
 const closed=await set([{permission:'schedule.read',enabled:false}]);
 assert.deepEqual((await enabled()).sort(),['crm.read','invite.student','person.activate','person.manage','person.read','product.read']);
 assert.deepEqual(await events(),[]);assert.equal((await reads.schedule()).error?.code,'FORBIDDEN');
 const linked=(await db.query("select diff from core.audit_events where org_id=$1 and operation_id=$2 and subject_table='people'",[org,closed.operation_id])).rows[0].diff.linked_grants;
 assert.deepEqual(linked.map(x=>x.permission),['attendance.draft','request.resolve','request.write','reservation.write']);
 await set([{permission:'product.read',enabled:false}]);assert.equal((await reads.products()).error?.code,'FORBIDDEN');
 await set([{permission:'person.read',enabled:false}]);assert(!(await people()).includes(studentPerson));
 await set([{permission:'reservation.write',enabled:true}]);
 assert.deepEqual(await enabled(),['crm.read','person.read','reservation.write','schedule.read']);
 const before=await stored();
 await set([{permission:'reservation.write',enabled:true},{permission:'schedule.read',enabled:false}],'VALIDATION_FAILED');
 assert.deepEqual(await stored(),before);

 // A later assignment keeps the manager's choices instead of the defaults.
 await db.query("update core.role_assignments set state='inactive' where id=$1",[assigned.primary_id]);
 await api('role_assign_v1',{person_id:person,role:'staff',scope:{center_id:center}});
 assert.deepEqual(await stored(),before);

 // With every grantable permission on, no correction becomes available.
 const settable=(await db.query('select private.settable_team_permissions() p')).rows[0].p.filter(p=>p!=='sale.discount');
 await set(settable.map(permission=>({permission,enabled:true})));
 assert.deepEqual((await enabled()).sort(),[...settable].sort());
 const id=key(),reason='Synthetic correction',registration=key(),preview={id,token:'synthetic'},base={reason,expected_version:1};
 const approval={impact_approval:preview,accepted_reservation_ids:[]};
 // Real targets prove that the authority, not a missing record, refuses the staff member.
 const discipline=(await must(owner,'discipline_save_v1',{org_id:org,name:'Yoga',state:'active'},key())).primary_id;
 await api('center_discipline_set_v1',{discipline_id:discipline,state:'active'});
 const product=(await api('product_publish_v1',{terms:{name:'Synthetic correction credits',kind:'credits',booking_mode:'flexible',credits:4,price_minor:'1000',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'credit_ratio'},scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:discipline,usage_targets:['lesson']}]}})).primary_id;
 const offer=await api('sale_preview_v1',{person_id:studentPerson,product_version_id:product,start_date:f.day(1),end_date:f.day(61)});
 const sale=(await api('sale_apply_v1',{preview:{id:offer.id,token:offer.token}})).primary_id;
 const debt=(await db.query('select id from core.debts where org_id=$1 and sale_id=$2',[org,sale])).rows[0].id;
 const collected=await api('collection_record_v1',{person_id:studentPerson,debt_ids:[debt],amount_minor:'400',currency:'TRY',occurred_at:new Date().toISOString()}),payment=collected.primary_id;
 const paid=key();await db.query("insert into core.instructor_payments(id,org_id,center_id,person_id,amount_minor,currency,occurred_at,operation_id) values($1,$2,$3,$4,1000,'TRY',now(),$5)",[paid,org,center,f.person,collected.operation_id]);
 const duty=key();await db.query("insert into core.event_assignments(id,org_id,center_id,event_id,person_id,duty,fee_minor,currency) values($1,$2,$3,$4,$5,'instructor',700,'TRY')",[duty,org,center,announced,f.person]);
 const corrections={
  attendance_correct_preview_v1:[{session_id:id,corrections:[],reason},false],
  attendance_correct_apply_v1:[{preview}],
  credit_adjust_v1:[{sale_id:sale,quantity:1,direction:'increase',reason,...approval}],
  entitlement_extend_v1:[{...base,sale_id:sale,end_date:'2027-01-31',...approval}],
  sale_terminate_preview_v1:[{sale_id:sale,reason},false],
  sale_refund_preview_v1:[{sale_id:sale,reason},false],
  collection_correct_preview_v1:[{cash_movement_id:payment,reason,correction:{direction:'decrease',amount_minor:'1',currency:'TRY',occurred_at:interval.starts_at}},false],
  collection_correct_apply_v1:[{preview}],
  debt_adjust_v1:[{debt_id:debt,amount_minor:'1',direction:'decrease',reason}],
  event_attendance_correct_v1:[{...base,registration_id:registration,result:'attended'}],
  event_actual_start_correct_v1:[{...base,event_id:announced,actual_started_at:null}],
  event_duty_verify_v1:[{assignment_id:duty,expected_version:1,performed:true}],
  instructor_payment_correct_v1:[{...base,payment_id:paid,correction:{direction:'decrease',amount_minor:'1',currency:'TRY',occurred_at:interval.starts_at}}],
 };
 await db.query("insert into core.event_registrations(id,org_id,center_id,event_id,person_id,amount_minor,currency,terms_hash,state,attendance_result,terms_snapshot) select $1,org_id,center_id,id,$2,0,'TRY',$3,'completed','attended',terms from core.events where id=$4",[registration,studentPerson,'a'.repeat(64),announced]);
 for(const [operation,[body,durable]] of Object.entries(corrections))
  assert.equal((await as(operation,body,durable??true)).error?.code,'FORBIDDEN',operation);
 for(const permission of ['attendance.correct','entitlement.correct','finance.refund','event.close','center.manage','earnings.manage','sale.discount','reservation.capacity_override'])
  await set([{permission,enabled:true}],'FORBIDDEN');
});

test('Staff run single sessions and event drafts while programs, terms and publishing stay with managers',async t=>{
 const f=await preparationFixture({schedule:true,studentUser:true,studentMembership:true});
 const {db,org,center,api,owner,person:instructor,room,discipline,classId,studentPerson}=f;t.after(()=>db.end());
 await db.query("update core.saas_plan_versions set name='business' where id=$1",[f.plan]);
 const agreement=(await api('instructor_agreement_publish_v1',{person_id:instructor,discipline_id:discipline,format:'group',valid:{starts_at:'2020-01-01T00:00:00Z',ends_at:'2030-01-01T00:00:00Z'},reason:'Synthetic staff schedule agreement',
  terms:{model:'session_fixed',currency:'TRY',components:[{kind:'session_fixed',amount_minor:'100'}],room_fee:{kind:'free',order:'before_instructor_share'}}})).primary_id;
 const {staff,account,person}=await programStaff(f,'program-staff');
 const set=async(permission,enabled)=>api('permission_set_v1',{person_id:person,permission,enabled,expected_version:await version('people',person)});
 const version=async(table,id)=>Number((await db.query('select version from core.'+table+' where id=$1',[id])).rows[0].version);
 const send=(operation,body={},durable=true,target=center)=>call(staff,operation,{org_id:org,center_id:target,...body},durable?key():undefined).then(x=>x.result);
 const ok=async(...args)=>{const result=await send(...args);assert.equal(result.ok,true,args[0]+' '+JSON.stringify(result));return result.data;};
 const refused=async(code,...args)=>{const result=await send(...args);assert.equal(result.error?.code,code,args[0]+' '+JSON.stringify(result));};
 const manage=(operation,selectorKey={})=>['management_state_get_v1',{operation,selector:{operation,key:selectorKey},page:{}},false];
 const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10),at=(n,hour)=>day(n)+'T'+hour+':00:00.000Z';
 const span=(n,from,to)=>({starts_at:at(n,from),ends_at:at(n,to)});
 const remote=(await must(owner,'center_create_v1',{org_id:org,name:'Synthetic remote program',timezone:'UTC'},key())).primary_id;
 const teacher={person_id:instructor,duty:'instructor'},reason='Synthetic staff decision',preview=x=>({preview:{id:x.id,token:x.token}});
 const program={class_id:classId,schedule:{room_id:room,weekdays:[1,2,3,4,5,6,7],local_start:'09:00:00',starts_on:day(3),ends_on:day(5),duration_minutes:60,assignments:[{...teacher,agreement_id:agreement}],capacity:{total:5}}};
 const session=(extra={})=>({class_id:classId,discipline_id:discipline,format:'group',interval:span(4,'12','13'),resources:[{kind:'room',id:room}],assignments:[teacher],capacity:{total:5},...extra});
 const terms={fee_minor:'500',currency:'TRY',full_payment_required:false,allowed_product_version_ids:[],cancellation:{cutoff_minutes:60,before_cutoff:'release',after_cutoff:'consume',no_show:'consume'},refund:{method:'none'}};
 const event=(extra={})=>({name:'Staff event',interval:span(8,'10','11'),timezone:'UTC',venue:{kind:'internal',room_id:room,timezone:'UTC'},capacity:{nominal:5,maximum:5},discipline_ids:[discipline],assignments:[teacher],...extra});

 // Both permissions start closed, with every form read that belongs to them.
 const own=async()=>(await must(staff,'organizations_list_v1',{page:{},include_self_center_permissions:true})).items.find(x=>x.id===org).self_center_permissions[0].permissions;
 for(const permission of ['schedule.manage','event.manage'])assert(!(await own()).includes(permission),permission);
 await refused('FORBIDDEN','session_create_v1',session());await refused('FORBIDDEN','event_save_v1',event());
 for(const read of [manage('room_save_v1'),manage('class_save_v1'),['disciplines_list_v1',{page:{}},false],['roles_list_v1',{role:'instructor',state:'active',page:{}},false]])await refused('FORBIDDEN',...read);

 // The manager builds the program; staff read what the session form needs, without pay.
 const planned=await api('program_preview_v1',program);assert.deepEqual(planned.blockers,[]);await api('program_apply_v1',preview(planned));
 const [first,second]=planned.sessions.map(x=>x.session_id);
 await set('schedule.manage',true);assert((await own()).includes('schedule.manage'));assert(!(await own()).includes('event.manage'));
 await refused('FORBIDDEN','event_save_v1',event());
 assert.deepEqual((await ok(...manage('room_save_v1'))).items.map(x=>x.entity.id),[room]);
 assert.deepEqual((await ok('disciplines_list_v1',{page:{}},false)).items.map(x=>x.id),[discipline]);
 assert.deepEqual((await ok(...manage('class_save_v1'))).items.map(x=>x.entity.id),[classId]);
 const programs=await ok(...manage('program_preview_v1',{class_id:classId}));
 assert.equal(programs.items[0].current.values.schedule.capacity.total,5);assert(!JSON.stringify(programs).includes(agreement));
 const instructors=await ok('roles_list_v1',{role:'instructor',state:'active',page:{}},false);
 assert.deepEqual(instructors.items.map(x=>x.person_id),[instructor]);assert(!('account_access_granted' in instructors.items[0]));
 await refused('FORBIDDEN','roles_list_v1',{role:'staff',page:{}},false);await refused('FORBIDDEN','roles_list_v1',{page:{}},false);

 const payTerms={model:'session_fixed',currency:'TRY',components:[{kind:'session_fixed',amount_minor:'900'}],room_fee:{kind:'free',order:'before_instructor_share'}};
 const helper=(await programStaff(f,'program-assistant','assistant')).person;
 await db.query("insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at) values($1,$2,$3,$4,'student','active',now())",[key(),org,center,helper]);
 await api('availability_save_v1',{resource:{kind:'person',id:helper},rule:{weekdays:[1,2,3,4,5,6,7],local_start:'00:00:00',local_end:'23:59:00',valid_from:f.day(-1)}});

 // Classes, the weekly program, the capacity and cancellation are the manager's decisions.
 const cancelled=await api('session_cancel_preview_v1',{session_id:second,reason});
 const decisions={
  class_save_v1:[{name:'Staff class',discipline_id:discipline,external_open:false}],program_preview_v1:[program,false],program_apply_v1:[preview(planned)],
  class_assignment_set_v1:[{class_id:classId,...teacher}],session_capacity_set_v1:[{session_id:first,expected_version:await version('sessions',first),capacity:{total:4},reason}],
  session_cancel_preview_v1:[{session_id:second,reason},false],session_cancel_apply_v1:[preview(cancelled)],
  room_save_v1:[{name:'Staff room',capacity:3}],
 };
 for(const [operation,[body,durable]] of Object.entries(decisions))await refused('FORBIDDEN',operation,body,durable??true);
 await refused('FORBIDDEN',...manage('class_assignment_set_v1',{class_id:classId,...teacher}));

 // Staff open one session inside the class capacity, move it and assign its instructor.
 await refused('FORBIDDEN','session_create_v1',session({capacity:{total:6}}));
 await refused('FORBIDDEN','session_create_v1',session({capacity:{total:5,categories:{female:3,male:2}}}));
 await refused('CAPACITY_FULL','session_create_v1',session({class_id:null,capacity:{total:11}}));
 await refused('POLICY_NOT_CONFIGURED','session_create_v1',session({class_id:null,resources:[]}));
 await refused('FORBIDDEN','session_create_v1',session(),true,remote);
 // A retry after the manager lowers the capacity still returns the finished command.
 const again=key(),create=()=>call(staff,'session_create_v1',{org_id:org,center_id:center,...session()},again).then(x=>x.result),made=await create();
 assert.equal(made.ok,true,JSON.stringify(made));const opened=made.data.primary_id;
 const limit=async nominal=>db.query("update core.program_versions set spec_snapshot=jsonb_set(spec_snapshot,'{capacity,nominal}',$2) where class_id=$1",[classId,JSON.stringify(nominal)]);
 await limit(3);assert.equal((await create()).data?.replayed,true);await limit(5);
 assert.equal((await ok(...manage('session_change_preview_v1',{session_id:first,scope:'single'}))).items[0].entity.id,first);
 const change=(extra={})=>({session_id:first,scope:'single',reason,patch:{interval:span(3,'12','13')},...extra});
 await refused('FORBIDDEN','session_change_preview_v1',change({scope:'this_and_future'}),false);
 await refused('FORBIDDEN','session_change_preview_v1',change({patch:{capacity:{total:9}}}),false);
 const moved=await ok('session_change_preview_v1',change(),false);assert.deepEqual(moved.blockers,[]);
 assert(!JSON.stringify(moved.sessions).includes(agreement));await ok('session_change_apply_v1',preview(moved));
 const duty=async(extra={})=>({session_id:opened,expected_version:await version('sessions',opened),...teacher,...extra});
 await ok('session_assignment_set_v1',await duty({state:'inactive'}));await ok('session_assignment_set_v1',await duty());
 await refused('FORBIDDEN','session_assignment_set_v1',await duty({agreement_id:agreement}));
 await refused('FORBIDDEN','session_assignment_set_v1',await duty({offer_terms:payTerms}));
 await refused('FORBIDDEN','session_create_v1',session({interval:span(5,'12','13'),assignments:[{...teacher,agreement_id:agreement}]}));

 // Special pay that a manager agreed for one session survives every staff edit of its duties.
 const special=(await api('session_create_v1',session({interval:span(6,'12','13'),assignments:[{...teacher,offer_terms:payTerms}],inherit_class_assignments:false}))).primary_id;
 const offers=async state=>(await db.query("select id,terms from private.instructor_offers where org_id=$1 and state=$2 and sessions @> $3::jsonb",[org,state,JSON.stringify([{session_id:special}])])).rows;
 const [waiting]=await offers('pending');assert.deepEqual(waiting.terms,payTerms);
 const reassign=async()=>({session_id:special,expected_version:await version('sessions',special),...teacher});
 await refused('FORBIDDEN','session_assignment_set_v1',await reassign());assert.deepEqual((await offers('pending')).map(x=>x.id),[waiting.id]);
 // Removing the duty first does not open a way back to the standard pay.
 const removed=async()=>{
  await ok('session_assignment_set_v1',{...await reassign(),state:'inactive'});assert.deepEqual(await offers('pending'),[]);
  await refused('FORBIDDEN','session_assignment_set_v1',await reassign());
  const unassigned=await ok('calendar_get_v1',{interval:span(6,'12','13'),needs_instructor:true,page:{}},false);
  assert.equal(unassigned.items.find(x=>x.id===special)?.management_attention,'instructor_required');
  await api('session_assignment_set_v1',{...await reassign(),offer_terms:payTerms});
 };
 await removed();
 await acceptSessionOffer(owner,org,center,instructor,special);
 const pay=async()=>(await db.query("select agreement_id from core.session_assignments where session_id=$1 and duty='instructor' and state='active'",[special])).rows[0].agreement_id,agreed=await pay();assert(agreed&&agreed!==agreement);
 await ok('session_assignment_set_v1',await reassign());
 const helped=await ok('session_change_preview_v1',{session_id:special,scope:'single',reason,patch:{assignments:[teacher,{person_id:helper,duty:'assistant'}]}},false);
 assert.deepEqual(helped.blockers,[]);await ok('session_change_apply_v1',preview(helped));
 assert.equal(await pay(),agreed);assert.deepEqual(await offers('pending'),[]);
 await removed();
 // Moving the session or leaving the instructor out of a change does not either.
 const reschedule=(id,patch)=>ok('session_change_preview_v1',{session_id:id,scope:'single',reason,patch},false);
 await ok('session_change_apply_v1',preview(await reschedule(special,{interval:span(6,'14','15')})));assert.deepEqual(await offers('pending'),[]);
 await refused('FORBIDDEN','session_assignment_set_v1',await reassign());
 await api('session_assignment_set_v1',{...await reassign(),offer_terms:payTerms});await acceptSessionOffer(owner,org,center,instructor,special);
 await ok('session_change_apply_v1',preview(await reschedule(special,{assignments:[]})));
 await refused('FORBIDDEN','session_change_preview_v1',{session_id:special,scope:'single',reason,patch:{assignments:[teacher]}},false);

 // Special pay that the manager sends after a staff preview, or next to a standard duty, stays pending.
 const later=(await api('session_create_v1',session({interval:span(7,'12','13'),assignments:[],inherit_class_assignments:false}))).primary_id;
 const waits=async()=>(await db.query("select count(*)::int n from private.instructor_offers where org_id=$1 and state='pending' and agreement_id is null and sessions @> $2::jsonb",[org,JSON.stringify([{session_id:later}])])).rows[0].n;
 const offerSpecial=async()=>api('session_assignment_set_v1',{session_id:later,expected_version:await version('sessions',later),...teacher,offer_terms:payTerms});
 const early=await reschedule(later,{assignments:[teacher]});assert.deepEqual(early.blockers,[]);
 await offerSpecial();assert.equal(await waits(),1);
 assert(['FORBIDDEN','PREVIEW_STALE'].includes((await send('session_change_apply_v1',preview(early))).error?.code));assert.equal(await waits(),1);
 await api('session_assignment_set_v1',{session_id:later,expected_version:await version('sessions',later),...teacher});
 await acceptSessionOffer(owner,org,center,instructor,later);await offerSpecial();assert.equal(await waits(),1);
 await refused('FORBIDDEN','session_change_preview_v1',{session_id:later,scope:'single',reason,patch:{interval:span(7,'14','15')}},false);
 assert.equal(await waits(),1);

 // A make-up session replaces a session that the manager cancelled, within its capacity.
 await api('session_cancel_apply_v1',preview(await api('session_cancel_preview_v1',{session_id:second,reason})));
 const makeUp=(total,extra={})=>({replaces_id:second,interval:span(5,'14','15'),resources:[{kind:'room',id:room}],capacity:{total},...extra});
 await refused('FORBIDDEN','replacement_session_create_v1',makeUp(6));await ok('replacement_session_create_v1',makeUp(5));

 // A preview made as a manager cannot carry a program change into a later staff apply.
 const managed=await api('session_change_preview_v1',change({scope:'this_and_future',patch:{interval:span(3,'16','17')}}));
 await db.query('update core.previews set actor_account_id=$1 where id=$2',[account.id,managed.id]);
 await refused('FORBIDDEN','session_change_apply_v1',preview(managed));

 // Event drafts: staff prepare the draft, the manager decides its terms and fees and publishes it.
 await set('schedule.manage',false);await refused('FORBIDDEN','session_create_v1',session());
 await set('event.manage',true);await refused('FORBIDDEN','event_save_v1',event(),true,remote);
 assert.deepEqual((await ok(...manage('room_save_v1'))).items.map(x=>x.entity.id),[room]);
 const paid={...teacher,fee_minor:'700',currency:'TRY'};
 await refused('FORBIDDEN','event_save_v1',event({terms}));await refused('FORBIDDEN','event_save_v1',event({assignments:[paid]}));
 const incomplete=async body=>assert.equal((await call(owner,'event_save_v1',{org_id:org,center_id:center,...event(body)},key())).result.error?.code,'VALIDATION_FAILED');
 await incomplete({terms});await incomplete({assignments:[paid]});
 const draft=(await ok('event_save_v1',event())).primary_id,edit=async(extra={})=>event({event_id:draft,expected_version:await version('events',draft),...extra});
 const publish=()=>call(owner,'event_publish_v1',{org_id:org,center_id:center,event_id:draft,published:true},key()).then(x=>x.result);
 const read=()=>ok('event_get_v1',{event_id:draft},false),fee=async()=>(await db.query('select fee_minor::text,currency from core.event_assignments where event_id=$1',[draft])).rows;
 assert.equal((await read()).terms_pending,true);assert.equal((await publish()).error?.code,'POLICY_NOT_CONFIGURED');
 const interval={starts_at:at(-2,'00'),ends_at:at(20,'00')};
 assert.deepEqual((await ok('event_list_v1',{interval,page:{}},false)).items.map(x=>[x.id,x.terms_pending]),[[draft,true]]);
 await ok('event_save_v1',await edit({name:'Staff event renamed'}));assert.equal((await read()).terms_pending,true);
 await api('event_save_v1',await edit({terms,assignments:[paid]}));assert(!('terms_pending' in await read()));
 // A later staff edit keeps the manager's terms and fee; the staff reads show no duty fee.
 await ok('event_save_v1',await edit({name:'Staff event renamed'}));
 assert.deepEqual(await fee(),[{fee_minor:'700',currency:'TRY'}]);
 const view=await read();assert.equal(view.name,'Staff event renamed');assert.deepEqual(view.terms,terms);assert(!('terms_pending' in view));
 assert(!('assignment_terms' in view));assert.deepEqual(view.duties,[]);
 const visibleFees=[];
 JSON.stringify(view,(field,value)=>{
  if(field==='fee_minor')visibleFees.push(value);
  // Identifiers and timestamps can contain the same digits as the private fee.
  assert.notEqual(typeof value==='number'?String(value):value,paid.fee_minor,'Staff event read exposed the duty fee');
  return value;
 });
 assert.deepEqual(visibleFees,[terms.fee_minor]);
 // A duty that staff add waits for its fee again.
 await ok('event_save_v1',await edit({assignments:[{person_id:instructor,duty:'assistant'}]}));
 assert.equal((await read()).terms_pending,true);assert.equal((await publish()).error?.code,'POLICY_NOT_CONFIGURED');
 await api('event_save_v1',await edit({terms,assignments:[paid]}));
 const drop=await api('event_cancel_preview_v1',{event_id:draft,reason});
 await refused('FORBIDDEN','event_publish_v1',{event_id:draft,published:true});
 await refused('FORBIDDEN','event_cancel_preview_v1',{event_id:draft,reason},false);await refused('FORBIDDEN','event_cancel_apply_v1',preview(drop));
 assert.equal((await publish()).ok,true);await refused('FORBIDDEN','event_save_v1',await edit());

 // Staff see who joins, record the start and complete the event; corrections stay closed.
 const offer=await api('event_registration_preview_v1',{event_id:draft,person_id:studentPerson});
 const registered=await api('event_register_v1',{event_id:draft,person_id:studentPerson,...(offer.id?preview(offer):{})});
 assert.deepEqual((await read()).registrations.map(x=>x.id),[registered.primary_id]);
 await db.query("update core.events set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=$1",[draft]);
 await ok('event_actual_start_record_v1',{event_id:draft,expected_version:await version('events',draft),actual_started_at:new Date(Date.now()-3600000).toISOString(),reason});
 await ok('event_complete_v1',{event_id:draft});
 await refused('FORBIDDEN','event_actual_start_correct_v1',{event_id:draft,expected_version:await version('events',draft),actual_started_at:null,reason});
 const assignment=(await db.query('select id,version from core.event_assignments where event_id=$1',[draft])).rows[0];
 await refused('FORBIDDEN','event_duty_verify_v1',{assignment_id:assignment.id,expected_version:Number(assignment.version),performed:true});
 await refused('FORBIDDEN','event_attendance_close_v1',{event_id:draft,expected_version:await version('events',draft)});
 assert.equal((await db.query("select permission from private.runtime_operations where name='publication_set_v1'")).rows[0].permission,'center.manage');

 // Turning the program read off closes both writes at once.
 await set('schedule.manage',true);await set('schedule.read',false);
 const left=await own();for(const permission of ['schedule.manage','event.manage','schedule.read'])assert(!left.includes(permission),permission);
 await refused('FORBIDDEN','event_save_v1',event());await refused('FORBIDDEN','session_create_v1',session());await refused('FORBIDDEN',...manage('room_save_v1'));
});

test('Staff sell at the list price for the package duration that a manager set',async t=>{
 const f=await preparationFixture({schedule:true,studentUser:true,studentMembership:true});
 const {db,org,center,api,discipline,studentPerson,day}=f;t.after(()=>db.end());
 await db.query("update core.saas_plan_versions set name='business' where id=$1",[f.plan]);
 const {staff,person}=await programStaff(f,'sale-staff');
 const set=async(permission,target=person)=>api('permission_set_v1',{person_id:target,permission,enabled:true,expected_version:Number((await db.query('select version from core.people where id=$1',[target])).rows[0].version)});
 await set('sale.write');
 const publish=async days=>(await api('product_publish_v1',{terms:{name:'Synthetic package '+(days??'open'),kind:'credits',booking_mode:'flexible',credits:4,price_minor:'1000',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'credit_ratio'},
  scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:discipline,usage_targets:['lesson']}],...(days&&{suggested_validity_days:days})}})).primary_id;
 const fixed=await publish(30),open=await publish();
 const sell=(user,operation,body)=>call(user,operation,{org_id:org,center_id:center,...body},operation.includes('apply')?key():undefined).then(x=>x.result);
 const offer=(product,end,extra={})=>({person_id:studentPerson,product_version_id:product,start_date:day(2),end_date:day(end),...extra});
 for(const end of [31,33,365])assert.equal((await sell(staff,'sale_preview_v1',offer(fixed,end))).error?.code,'FORBIDDEN',String(end));
 assert.equal((await sell(staff,'sale_preview_v1',offer(open,32))).error?.code,'POLICY_NOT_CONFIGURED');
 const quote=await sell(staff,'sale_preview_v1',offer(fixed,32));assert.equal(quote.ok,true,JSON.stringify(quote));
 assert.equal(quote.data.discount.status,'permission_required');assert.equal(quote.data.sale.end_date,day(32));
 const sold=await sell(staff,'sale_apply_v1',{preview:{id:quote.data.id,token:quote.data.token}});assert.equal(sold.ok,true,JSON.stringify(sold));
 const renew=end=>sell(staff,'sale_renew_preview_v1',{previous_sale_id:sold.data.primary_id,product_version_id:fixed,start_date:day(40),end_date:day(end)});
 assert.equal((await renew(100)).error?.code,'FORBIDDEN');
 const renewal=await renew(70);assert.equal(renewal.ok,true,JSON.stringify(renewal));assert.deepEqual(renewal.data.blockers,[]);

 // A manager still chooses the dates freely and needs the explicit discount grant.
 for(const [product,end] of [[fixed,90],[open,45]])assert.equal((await sell(f.owner,'sale_preview_v1',offer(product,end))).ok,true);
 await api('policy_publish_v1',{center_id:null,key:'sale_discount_percent_upper',value:{kind:'integer',value:20},effective_at:new Date(Date.now()-1000).toISOString(),mandatory:false});
 await db.query("insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,'sale.discount',true)",[key(),org,center,person]);
 const reduced={net_minor:'900'};
 assert.equal((await sell(staff,'sale_preview_v1',offer(fixed,32,reduced))).error?.code,'FORBIDDEN');
 assert.equal((await sell(f.owner,'sale_preview_v1',offer(fixed,32,reduced))).error?.code,'FORBIDDEN');
 await set('sale.discount',f.person);
 const discounted=await sell(f.owner,'sale_preview_v1',offer(fixed,32,reduced));assert.equal(discounted.ok,true,JSON.stringify(discounted));assert.equal(discounted.data.sale.debt_minor,'900');
});

// A linked account whose person has the staff role with the default matrix, or another center role.
async function programStaff({db,org,center,api},label,role='staff'){
 const staff=await authUser(label),account=await must(staff,'account_get_v1');
 const person=(await api('person_create_v1',{display_name:'Synthetic '+label,contacts:[]})).primary_id;
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,account.id,person]);
 await api('role_assign_v1',{person_id:person,role,scope:{center_id:center}});
 return {staff,account,person};
}
