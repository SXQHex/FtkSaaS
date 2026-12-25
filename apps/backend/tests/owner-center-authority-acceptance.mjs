import test from 'node:test';
import assert from 'node:assert/strict';
import {authUser,fixturePlatform,must,call} from './api-client.mjs';
import {connect} from '../scripts/db.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';

test('the Owner runs every center of the organization without a manager assignment',{timeout:300000},async t=>{
 const db=await connect();t.after(()=>db.end());
 const {platform,plan}=await fixturePlatform();
 const [owner,deputy,manager,outsider]=await Promise.all(['owner-authority','owner-authority-deputy','owner-authority-manager','owner-authority-outsider'].map(x=>authUser(x)));
 const account=await must(owner,'account_get_v1'),outsiderAccount=await must(outsider,'account_get_v1');
 const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Synthetic owner authority',initial_plan_id:plan},key())).primary_id;
 const foreignOrg=(await must(platform,'organization_create_v1',{verified_account_id:outsiderAccount.id,name:'Synthetic foreign authority',initial_plan_id:plan},key())).primary_id;
 const ownerPerson=(await db.query('select owner_person_id from core.organizations where id=$1',[org])).rows[0].owner_person_id;
 const [center,second]=[(await must(owner,'center_create_v1',{org_id:org,name:'First',timezone:'UTC'},key())).primary_id,(await must(owner,'center_create_v1',{org_id:org,name:'Second',timezone:'UTC'},key())).primary_id];
 const foreignCenter=(await must(outsider,'center_create_v1',{org_id:foreignOrg,name:'Foreign',timezone:'UTC'},key())).primary_id;
 const scoped=b=>({org_id:org,center_id:center,...b});
 const api=(op,b={},u=owner)=>must(u,op,scoped(b),key());
 const denied=async(op,b,code,u=owner)=>{const r=await call(u,op,scoped(b),key());assert.equal(r.result.ok,false,op);assert.equal(r.result.error.code,code,JSON.stringify(r.result));};
 const payment=await api('saas_payment_submit_v1',{amount_minor:'1000',currency:'TRY',reference:'Synthetic owner authority',occurred_at:new Date().toISOString()});
 await api('saas_payment_verify_v1',{payment_id:payment.primary_id,accepted:true},platform);
 const link=async(user,name)=>{
  const linked=await must(user,'account_get_v1'),person=(await api('person_create_v1',{display_name:name,contacts:[]})).primary_id;
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,linked.id,person]);
  return person;
 };
 const deputyPerson=await link(deputy,'Synthetic deputy'),managerPerson=await link(manager,'Synthetic manager');
 const storedManagers=async()=>(await db.query("select person_id from core.role_assignments where org_id=$1 and role='center_manager' and state='active' order by id",[org])).rows.map(x=>x.person_id);

 await t.test('center work succeeds in every own center and stores no assignment',async()=>{
  const discipline=(await must(owner,'discipline_save_v1',{org_id:org,name:'Yoga',state:'active'},key())).primary_id;
  for(const center_id of [center,second]){
   await api('center_discipline_set_v1',{center_id,discipline_id:discipline,state:'active'});
   await api('room_save_v1',{center_id,name:'Room',capacity:10});
   await api('class_save_v1',{center_id,name:'Class',discipline_id:discipline,external_open:false});
   const member=(await api('person_create_v1',{center_id,display_name:'Synthetic member',contacts:[]})).primary_id;
   await api('student_activate_v1',{center_id,person_id:member});
   await api('lead_save_v1',{center_id,person_id:member,source:'phone',interest:'Synthetic',assigned_to:ownerPerson});
  }
  await api('role_assign_v1',{person_id:managerPerson,role:'staff',scope:{center_id:center}});
  assert.deepEqual(await storedManagers(),[]);
 });
 await t.test('own scope reads report the authority',async()=>{
  const item=(await must(owner,'organizations_list_v1',{page:{},include_self_management_scope:true,include_self_center_permissions:true})).items.find(x=>x.id===org);
  assert.equal(item.self_management_scope.owner,true);
  assert.deepEqual([...item.self_management_scope.managed_center_ids].sort(),[center,second].sort());
  assert.deepEqual(item.self_center_permissions.map(x=>[x.center_id,x.center_manager]).sort(),[[center,true],[second,true]].sort());
 });
 await t.test('the authority ends at the organization boundary',async()=>{
  await denied('room_save_v1',{org_id:foreignOrg,center_id:foreignCenter,name:'Foreign room',capacity:5},'NOT_FOUND');
  await denied('room_save_v1',{center_id:foreignCenter,name:'Foreign room',capacity:5},'NOT_FOUND');
 });
 await t.test('an organization manager still needs an assignment',async()=>{
  await api('org_manager_assign_v1',{person_id:deputyPerson});
  await denied('room_save_v1',{name:'Deputy room',capacity:5},'FORBIDDEN',deputy);
  const item=(await must(deputy,'organizations_list_v1',{page:{},include_self_management_scope:true})).items.find(x=>x.id===org);
  assert.deepEqual(item.self_management_scope.managed_center_ids,[]);
 });
 await t.test('settlement and discounts keep their explicit grants',async()=>{
  const version=async()=>(await api('settlement_authority_get_v1',{person_id:ownerPerson})).version;
  await denied('settlement_requests_list_v1',{page:{}},'FORBIDDEN');
  await denied('settlement_authority_set_v1',{person_id:ownerPerson,expected_version:await version(),granted:true,reason:'Synthetic owner without assignment'},'NOT_FOUND');
  assert.equal((await db.query("select count(*)::int n from core.permission_overrides where org_id=$1 and person_id=$2 and permission='sale.discount'",[org,ownerPerson])).rows[0].n,0);
 });
 await t.test('removing the own manager assignment takes nothing away',async()=>{
  const grant=await api('center_manager_assign_v1',{person_id:ownerPerson});
  const impact=(await api('role_revoke_preview_v1',{role:'center_manager',assignment_id:grant.primary_id,expected_version:grant.version})).center_manager_impact;
  assert.deepEqual(impact.lost_permissions,[]);assert.equal(impact.handover_required,false);assert.deepEqual(impact.open_leads,[]);
  await api('center_manager_revoke_v1',{person_id:ownerPerson,expected_version:grant.version,reason:'Synthetic redundant assignment'});
  assert.deepEqual(await storedManagers(),[]);
  await api('room_save_v1',{name:'After removal',capacity:4});
 });
 await t.test('the Owner can take over the open leads of a removed manager',async()=>{
  const grant=await api('center_manager_assign_v1',{person_id:deputyPerson});
  const target=(await api('person_create_v1',{display_name:'Synthetic candidate',contacts:[]})).primary_id;
  await api('lead_save_v1',{person_id:target,source:'phone',interest:'Synthetic',assigned_to:deputyPerson});
  const impact=(await api('role_revoke_preview_v1',{role:'center_manager',assignment_id:grant.primary_id,expected_version:grant.version})).center_manager_impact;
  assert.equal(impact.handover_required,true);assert(impact.recipients.some(x=>x.person_id===ownerPerson));
 });
 await t.test('a second factor required from center managers also covers the Owner',async()=>{
  await must(owner,'settings_update_v1',{scope:'organization',org_id:org,expected_version:0,patch:{program_duration_minutes:45}},key());
  const policy=roles=>db.query("update private.frontend_settings set values=values||jsonb_build_object('security_policy',jsonb_build_object('mfa_roles',$2::jsonb,'sensitive_reauth_max_age_seconds',null)) where scope_key=$1",['organization:'+org,JSON.stringify(roles)]);
  try{
   await policy(['center_manager']);
   const r=await call(owner,'room_save_v1',scoped({name:'Without second factor',capacity:4}),key());
   assert.equal(r.result.ok,false);assert.equal(r.result.error.code,'AUTH_REQUIRED');
   assert.equal((await db.query("select count(*)::int n from core.rooms where org_id=$1 and name='Without second factor'",[org])).rows[0].n,0);
  }finally{await policy([]);}
  await api('room_save_v1',{name:'After policy',capacity:4});
 });
 await t.test('the authority moves with ownership and leaves the former Owner at once',async()=>{
  await api('platform_owner_set_v1',{verified_account_id:(await must(manager,'account_get_v1')).id,reason:'Synthetic transfer'},platform);
  await denied('room_save_v1',{name:'Former owner',capacity:4},'FORBIDDEN');
  await api('room_save_v1',{center_id:second,name:'New owner',capacity:4},manager);
 });
});
