import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {lifecycleFixture} from './crm-lifecycle-fixture.mjs';
import {authUser,must} from './api-client.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';

async function teamFixture(t){
 const base=await lifecycleFixture(t);
 const {db,org,center,plan,api,person,ownerPerson}=base;
 await db.query("update core.saas_plan_versions set name='business' where id=$1",[plan]);
 const otherCenter=(await api('center_create_v1',{center_id:null,name:'Another synthetic center',timezone:'UTC'})).primary_id;
 await api('center_manager_assign_v1',{center_id:otherCenter,person_id:ownerPerson});

 async function linkedPerson(name){
  const user=await authUser(name.toLowerCase().replaceAll(' ','-'));
  const personId=await person(name);
  const account=await must(user,'account_get_v1');
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",
   [key(),org,account.id,personId]);
  return {user,personId};
 }
 const teamManager=await linkedPerson('Synthetic team manager');
 const managerAssignment=await api('center_manager_assign_v1',{person_id:teamManager.personId});

 return {...base,otherCenter,linkedPerson,teamManager,managerAssignment};
}

test('XREQ-083 and XREQ-085 preserve live team authority and assignment identity',{timeout:300000},async t=>{

 await t.test('XREQ-083 reads only exact open invitation roles through existing authorized selectors',async scenario=>{
  const {db,org,center,api,denied,otherCenter,linkedPerson,teamManager}=await teamFixture(scenario);
  const email='invite-'+key()+'@ftksaas.invalid';
  const {primary_id:personId}=await api('person_create_v1',{display_name:'Synthetic pending team',contacts:[{kind:'email',value:email}]});
  const operator=await linkedPerson('Synthetic invitation staff');
  await api('role_assign_v1',{person_id:operator.personId,role:'staff',scope:{center_id:center}});
  await api('student_activate_v1',{person_id:personId});
  const send=async()=>{
   const {job_id}=await api('account_access_send_v1',{person_id:personId});
   return (await db.query('select invitation_id from private.invitation_deliveries where job_id=$1',[job_id])).rows[0].invitation_id;
  };
  const operation='account_access_revoke_v1';
  const request=(key,extra={})=>({operation,selector:{operation,key},page:{},...extra});
  const read=(key,extra={},user)=>api('management_state_get_v1',request(key,extra),undefined,user);
  const exact=invitation_id=>({invitation_id,include_pending_team_roles:true});
  const roles=async id=>(await read(exact(id))).items[0].pending_team_roles;
  const assign=role=>role==='center_manager'?api('center_manager_assign_v1',{person_id:personId}):
   api('role_assign_v1',{person_id:personId,role,scope:{center_id:center}});

  const expired=await send();
  await assign('staff');
  await db.query("update core.invitations set expires_at=now()-interval '1 second' where id=$1",[expired]);
  assert.deepEqual(await roles(expired),[]);

  const replaced=await send();
  const replacedStaff=await assign('staff');
  assert.deepEqual(await roles(replaced),[{assignment_id:replacedStaff.primary_id,role:'staff',state:'pending'}]);
  const active=await send();
  const assigned=[];
  for(const role of ['center_manager','instructor','staff']){
   const row=await assign(role);
   assigned.push({assignment_id:row.primary_id,role,state:'pending'});
  }
  assert.deepEqual(await roles(replaced),[]);
  assert.deepEqual(await roles(active),assigned);
  const directory=await read({directory:'center',status:'pending',include_pending_team_roles:true},{},teamManager.user);
  assert.deepEqual(directory.items.find(row=>row.entity.id===active).pending_team_roles,assigned);
  const byPerson=await read({person_id:personId,include_pending_team_roles:true});
  assert.deepEqual(byPerson.items.find(row=>row.entity.id===active).pending_team_roles,assigned);
  assert.equal((await read({invitation_id:active})).items[0].pending_team_roles,undefined);
  assert.deepEqual((await read({person_id:personId,include_pending_team_roles:true},{center_id:otherCenter})).items,[]);
  await denied('management_state_get_v1',request(exact(active),{center_id:otherCenter}),'NOT_FOUND');
  await denied('management_state_get_v1',request(exact(active)),'FORBIDDEN',key(),operator.user);

  assert.equal((await db.query('select count(*)::int n from core.permission_overrides where person_id=$1',[personId])).rows[0].n,0);
  const token=randomBytes(32).toString('hex');
  await db.query('update core.invitations set token_hash=$2 where id=$1',[active,createHash('sha256').update(token).digest('hex')]);
  const invitee=await authUser('pending-team',email);
  await must(invitee,'account_access_accept_v1',{token},key());
  assert.deepEqual(await roles(active),[]);
  // The pending staff role opens the default matrix only with the acceptance.
  const accepted=(await db.query('select array_agg(permission order by permission) stored,private.default_staff_permissions() defaults from core.permission_overrides where org_id=$1 and center_id=$2 and person_id=$3 and enabled',[org,center,personId])).rows[0];
  assert.deepEqual(accepted.stored,[...accepted.defaults].sort());
  const effective=await api('roles_list_v1',{person_id:personId,state:'active',page:{}});
  assert.deepEqual(effective.items.map(row=>row.id).sort(),assigned.map(row=>row.assignment_id).sort());
 });

 await t.test('XREQ-112 stores a center-scoped class selection until verified acceptance',async scenario=>{
  const {db,org,center,api,denied,owner,otherCenter}=await teamFixture(scenario);
  const email='classes-'+key()+'@ftksaas.invalid';
  const {primary_id:person_id}=await api('person_create_v1',{display_name:'Class invite',contacts:[{kind:'email',value:email}]});
  const discipline_id=(await must(owner,'discipline_save_v1',{org_id:org,name:'Invited discipline',state:'active'},key())).primary_id;
  for(const center_id of [center,otherCenter])await api('center_discipline_set_v1',{center_id,discipline_id,state:'active'});
  const create=async(name,center_id=center)=>(await api('class_save_v1',{center_id,discipline_id,name,external_open:false})).primary_id;
  const first=await create('First'),second=await create('Second'),other=await create('Other',otherCenter);
  await denied('account_access_send_v1',{person_id,instructor_class_ids:[first,other]},'NOT_FOUND');
  const send=async ids=>{
   const {job_id}=await api('account_access_send_v1',{person_id,instructor_class_ids:ids});
   return (await db.query('select invitation_id from private.invitation_deliveries where job_id=$1',[job_id])).rows[0].invitation_id;
  };
  const stale=await send([second]),invitation_id=await send([first,second]);
  const operation='account_access_revoke_v1';
  const read=async id=>(await api('management_state_get_v1',{operation,selector:{operation,key:{invitation_id:id,include_pending_team_roles:true}},page:{}})).items[0];
  assert.equal((await read(stale)).instructor_classes,undefined);
  const pending=await read(invitation_id);assert.deepEqual(pending.instructor_classes.requested.sort(),[first,second].sort());
  assert.equal(pending.pending_team_roles[0].role,'instructor');assert.equal(pending.instructor_classes.applied,null);
  const assignments=async()=> (await db.query("select class_id from core.class_assignments where org_id=$1 and person_id=$2 and state='active'",[org,person_id])).rows;
  assert.deepEqual(await assignments(),[]);
  await db.query("update core.classes set state='inactive',version=version+1 where id=$1",[second]);
  const token=randomBytes(32).toString('hex');
  await db.query('update core.invitations set token_hash=$2 where id=$1',[invitation_id,createHash('sha256').update(token).digest('hex')]);
  const invitee=await authUser('invited-classes',email),opKey=key();
  await must(invitee,'account_access_accept_v1',{token},opKey);
  assert.deepEqual(await assignments(),[{class_id:first}]);
  const result=await read(invitation_id);
  assert.deepEqual(result.instructor_classes.applied,[first]);assert.deepEqual(result.instructor_classes.skipped,[second]);
  const list=await api('disciplines_list_v1',{include_studio:true,page:{}});
  assert.deepEqual(list.items.find(x=>x.id===discipline_id).studio.instructors.map(x=>x.class_id),[first,null]);
  assert.equal((await db.query('select count(*)::int n from core.session_assignments where person_id=$1',[person_id])).rows[0].n,0);
 });
 await t.test('XREQ-085 applies approved handover and removal together with current permissions',async scenario=>{
  const {db,org,center,api,denied,person,ownerPerson,otherCenter,linkedPerson,teamManager,managerAssignment}=await teamFixture(scenario);
  const target=teamManager.personId;
  const command={person_id:target,expected_version:managerAssignment.version,reason:'Synthetic center manager role removal'};
  const previewArgs={role:'center_manager',assignment_id:managerAssignment.primary_id,expected_version:managerAssignment.version};
  const preview=()=>api('role_revoke_preview_v1',previewArgs);
  const approval=p=>({id:p.id,token:p.token});
  const role=async()=> (await db.query('select state,version from core.role_assignments where id=$1',[managerAssignment.primary_id])).rows[0];

  await api('role_assign_v1',{person_id:target,role:'staff',scope:{center_id:center}});
  const setPermission=async(person_id,permission,enabled)=>api('permission_set_v1',{person_id,permission,enabled,
   expected_version:Number((await db.query('select version from core.people where id=$1',[person_id])).rows[0].version)});
  await setPermission(target,'person.manage',true);
  await setPermission(target,'crm.daily',false);
  for(const permission of ['crm.read','product.read'])await setPermission(target,permission,false);
  const recipient=await linkedPerson('Synthetic handover staff');
  await api('role_assign_v1',{person_id:recipient.personId,role:'staff',scope:{center_id:center}});
  await setPermission(recipient.personId,'crm.daily',true);

  const lead=await api('lead_save_v1',{person_id:await person('Synthetic managed lead'),source:'phone',interest:'Synthetic followup',assigned_to:target});
  const followup=()=>api('crm_activity_save_v1',{lead_id:lead.primary_id,kind:'followup',due_at:new Date().toISOString()});
  const activity=await followup();
  const currentLead=async()=> (await db.query('select assigned_person_id,version from core.leads where id=$1',[lead.primary_id])).rows[0];
  const beforeLead=await currentLead();
  const beforeRole=await role();
  await denied('role_revoke_preview_v1',previewArgs,'FORBIDDEN',key(),teamManager.user);
  await denied('center_manager_revoke_v1',command,'FORBIDDEN',key(),teamManager.user);
  await denied('role_revoke_preview_v1',{...previewArgs,center_id:otherCenter},'NOT_FOUND');
  await denied('role_revoke_preview_v1',{...previewArgs,expected_version:managerAssignment.version+1},'VERSION_CONFLICT');

  const original=await preview(),impact=original.center_manager_impact;
  assert.equal(impact.handover_required,true);
  assert(impact.lost_permissions.includes('schedule.manage'));
  assert(impact.lost_permissions.includes('crm.daily'));
  // Lead and catalog reads are listed too; this person's staff role no longer keeps them.
  for(const permission of ['crm.read','product.read'])assert(impact.lost_permissions.includes(permission),permission);
  assert(!impact.lost_permissions.includes('person.manage'));
  assert.deepEqual(impact.open_leads.map(row=>row.lead_id),[lead.primary_id]);
  assert.deepEqual(impact.open_leads[0].followups.map(row=>row.activity_id),[activity.primary_id]);
  assert.deepEqual(impact.recipients.map(row=>row.person_id).sort(),[ownerPerson,recipient.personId].sort());
  await denied('center_manager_revoke_v1',command,'PREVIEW_STALE');
  await denied('center_manager_revoke_v1',{...command,impact_approval:approval(original)},'OPEN_OPERATIONS_EXIST');
  await denied('center_manager_revoke_v1',{...command,impact_approval:approval(original),handover_person_id:target},'FORBIDDEN');

  await followup();
  await denied('center_manager_revoke_v1',{...command,impact_approval:approval(original),handover_person_id:ownerPerson},'PREVIEW_STALE');
  const beforeRecipientLoss=await preview();
  await setPermission(recipient.personId,'crm.daily',false);
  await denied('center_manager_revoke_v1',{...command,impact_approval:approval(beforeRecipientLoss),handover_person_id:recipient.personId},'PREVIEW_STALE');

  await setPermission(target,'crm.daily',true);
  const retainsCrm=(await preview()).center_manager_impact;
  assert.equal(retainsCrm.handover_required,false);
  assert(!retainsCrm.lost_permissions.includes('crm.daily'));
  assert(!retainsCrm.lost_permissions.includes('crm.read'));
  assert.deepEqual(retainsCrm.open_leads,[]);
  await setPermission(target,'crm.daily',false);
  const fresh=await preview();
  const apply={...command,impact_approval:approval(fresh),handover_person_id:ownerPerson};
  const fault='xreq085_'+key().replaceAll('-','');
  const operationKey=key();
  await db.query(`create function private.${fault}() returns trigger language plpgsql as $$begin raise exception 'INTEGRITY_VIOLATION';end$$`);
  try{
   await db.query(`create trigger ${fault} before insert on core.audit_events for each row
    when (new.org_id='${org}'::uuid and new.action='center_manager_revoke_v1') execute function private.${fault}()`);
   await denied('center_manager_revoke_v1',apply,'INTEGRITY_VIOLATION',operationKey);
   assert.deepEqual(await currentLead(),beforeLead);
   assert.deepEqual(await role(),beforeRole);
  }finally{
   await db.query(`drop trigger if exists ${fault} on core.audit_events`);
   await db.query(`drop function private.${fault}()`);
  }
  assert.equal((await api('center_manager_revoke_v1',apply,operationKey)).primary_id,managerAssignment.primary_id);
  assert((await api('center_manager_revoke_v1',apply,operationKey)).replayed);
  assert.equal((await role()).state,'inactive');
  assert.deepEqual(await currentLead(),{assigned_person_id:ownerPerson,version:String(Number(beforeLead.version)+1)});
  await denied('crm_activity_save_v1',{lead_id:lead.primary_id,kind:'followup',due_at:new Date().toISOString()},'FORBIDDEN',key(),teamManager.user);
  await api('person_create_v1',{display_name:'Retained staff permission',contacts:[]},undefined,teamManager.user);

  // The owner retains the existing revoke authority without a center-manager role.
  const ownerOther=(await api('roles_list_v1',{center_id:otherCenter,person_id:ownerPerson,role:'center_manager',state:'active',page:{}})).items[0];
  await api('center_manager_revoke_v1',{...command,center_id:otherCenter,person_id:ownerPerson,expected_version:ownerOther.version});
  const otherManager=await api('center_manager_assign_v1',{center_id:otherCenter,person_id:recipient.personId});
  const otherPreview=await api('role_revoke_preview_v1',{center_id:otherCenter,role:'center_manager',
   assignment_id:otherManager.primary_id,expected_version:otherManager.version});
  assert.equal(otherPreview.center_manager_impact.handover_required,false);
  await api('center_manager_revoke_v1',{...command,center_id:otherCenter,person_id:recipient.personId,
   expected_version:otherManager.version,impact_approval:approval(otherPreview)});
 });
});
