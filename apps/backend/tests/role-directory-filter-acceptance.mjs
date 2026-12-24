import test from 'node:test';
import assert from 'node:assert/strict';
import {preparationFixture} from './starter-preparation-fixture.mjs';
import {authUser,must,call} from './api-client.mjs';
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
 assert.deepEqual(await read(owner),ownerScope);
 assert.deepEqual((await own(owner)).self_context.centers.map(x=>x.center_id),[center,remote].sort());
 await api('center_manager_assign_v1',{center_id:remote,person_id:person});
 assert.deepEqual(await read(manager),{...managerScope,managed_center_ids:[center,remote].sort()});
 assert((await directory(owner,person)).result.ok);
 await db.query("update core.saas_plan_versions set name='starter' where id=$1",[f.plan]);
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
  await api('permission_set_v1',{person_id:person,grants:settable.map(permission=>({permission,enabled:false})),expected_version:Number(current.version)});
 };
 const sql=async(expression,...args)=>(await db.query('select '+expression+' v',args)).rows[0].v;

 assert.equal(await read(student),null);
 const manager=await linked('permission-manager','center_manager_assign_v1');
 const reader=await linked('permission-org-manager','org_manager_assign_v1');
 const instructor=await linked('permission-instructor','role_assign_v1',{role:'instructor',scope:{center_id:center}});
 assert.equal(await read(reader.user),null);assert.equal(await read(instructor.user),null);
 const [managed]=await read(manager.user);
 assert.deepEqual({...managed,permissions:undefined},{center_id:center,center_manager:true,staff:false,permissions:undefined});
 const managerOnly=['center.manage','schedule.manage','product.manage','entitlement.correct','finance.refund','event.manage','event.close','attendance.correct','attendance.block','attendance.close','earnings.manage'];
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

 for(const permission of settable){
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
 const closed=await set([{permission:'schedule.read',enabled:false}]);
 assert.deepEqual((await enabled()).sort(),['crm.read','invite.student','person.activate','person.manage','person.read','product.read']);
 assert.deepEqual(await events(),[]);assert.equal((await reads.schedule()).error?.code,'FORBIDDEN');
 const linked=(await db.query("select diff from core.audit_events where org_id=$1 and operation_id=$2 and subject_table='people'",[org,closed.operation_id])).rows[0].diff.linked_grants;
 assert.deepEqual(linked.map(x=>x.permission),['attendance.draft','request.resolve','request.write','reservation.capacity_override','reservation.write']);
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
 const settable=(await db.query('select private.settable_team_permissions() p')).rows[0].p;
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
  instructor_payment_correct_v1:[{...base,payment_id:paid,correction:{direction:'decrease',amount_minor:'1',currency:'TRY',occurred_at:interval.starts_at}}],
 };
 await db.query("insert into core.event_registrations(id,org_id,center_id,event_id,person_id,amount_minor,currency,terms_hash,state,attendance_result,terms_snapshot) select $1,org_id,center_id,id,$2,0,'TRY',$3,'completed','attended',terms from core.events where id=$4",[registration,studentPerson,'a'.repeat(64),announced]);
 for(const [operation,[body,durable]] of Object.entries(corrections))
  assert.equal((await as(operation,body,durable??true)).error?.code,'FORBIDDEN',operation);
 for(const permission of ['attendance.correct','entitlement.correct','finance.refund','event.close','event.manage','earnings.manage'])
  await set([{permission,enabled:true}],'FORBIDDEN');
});
