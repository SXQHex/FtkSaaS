import test from 'node:test';
import assert from 'node:assert/strict';
import {lifecycleFixture} from './crm-lifecycle-fixture.mjs';
import {authUser,call,must} from './api-client.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';

test('P11 CRM contact outcomes keep stale-version and live staff-grant checks',{timeout:300000},async t=>{
 const {db,org,center,api,denied,managed,person}=await lifecycleFixture(t);
 const target=await person('Synthetic lifecycle candidate'),staff=await authUser('crm-lifecycle-staff'),staffPerson=await person('Synthetic CRM operator');
 const account=await must(staff,'account_get_v1');
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,account.id,staffPerson]);
 await api('role_assign_v1',{person_id:staffPerson,role:'staff',scope:{center_id:center}});
 const grant=async (enabled,permission='crm.daily')=>api('permission_set_v1',{person_id:staffPerson,permission,enabled,expected_version:Number((await db.query('select version from core.people where id=$1',[staffPerson])).rows[0].version)});
 await grant(true);
 const lead=(await api('lead_save_v1',{person_id:target,source:'phone',interest:'Synthetic lesson',assigned_to:staffPerson})).primary_id;
 const followup={lead_id:lead,kind:'followup',due_at:new Date().toISOString(),note:'Synthetic callback'},followKey=key();
 const activity=await api('crm_activity_save_v1',followup,followKey,staff);assert.equal((await api('crm_activity_save_v1',followup,followKey,staff)).replayed,true);
 const management={
  operation:'crm_activity_save_v1',
  selector:{operation:'crm_activity_save_v1',key:{lead_id:lead,activity_id:activity.primary_id}},
  page:{},
 };
 const staffView=await api('management_state_get_v1',management,key(),staff);
 assert.equal(staffView.items[0].entity.id,activity.primary_id);
 await grant(false);
 await denied('crm_activity_save_v1',followup,'FORBIDDEN',followKey,staff);
 assert.equal((await api('management_state_get_v1',management,key(),staff)).items[0].entity.id,activity.primary_id);
 await grant(false,'crm.read');
 await denied('management_state_get_v1',management,'FORBIDDEN',key(),staff);
 await grant(true);
 const view=(await managed('crm_activity_save_v1',{lead_id:lead,activity_id:activity.primary_id})).items[0];
 const outcome={lead_id:lead,activity_id:activity.primary_id,expected_version:view.versions[0].version,kind:'outcome',outcome:'interested',note:'Synthetic completed callback'};
 await api('crm_activity_save_v1',outcome,key(),staff);await denied('crm_activity_save_v1',outcome,'VERSION_CONFLICT',key(),staff);
 // Correcting the note of a completed contact is not a new contact; completing a reopened follow-up is.
 const kept=async()=>(await db.query("select a.completed_at='2026-01-02T10:00:00Z' completed,l.last_meaningful_contact_at='2026-01-02T10:00:00Z' contact from core.crm_activities a join core.leads l on l.id=a.lead_id where a.id=$1",[activity.primary_id])).rows[0];
 await db.query("update core.crm_activities set completed_at='2026-01-02T10:00:00Z' where id=$1",[activity.primary_id]);await db.query("update core.leads set last_meaningful_contact_at='2026-01-02T10:00:00Z' where id=$1",[lead]);
 const save=async body=>api('crm_activity_save_v1',{lead_id:lead,activity_id:activity.primary_id,expected_version:(await managed('crm_activity_save_v1',{lead_id:lead,activity_id:activity.primary_id})).items[0].versions[0].version,...body},key(),staff);
 await save({kind:'outcome',outcome:'interested',note:'Synthetic corrected note'});assert.deepEqual(await kept(),{completed:true,contact:true});
 await save({kind:'followup',due_at:new Date().toISOString()});await save({kind:'outcome',outcome:'interested'});assert.deepEqual(await kept(),{completed:false,contact:false});
 await grant(false,'person.activate');
 await denied('lead_convert_v1',{lead_id:lead},'FORBIDDEN',key(),staff);
});

test('Staff read every center lead, claim unassigned leads once and never write a colleague\'s lead',{timeout:300000},async t=>{
 const {db,plan,org,center,api,denied,person,owner}=await lifecycleFixture(t);
 await db.query("update core.saas_plan_versions set name='business' where id=$1",[plan]);
 const member=async label=>{
  const user=await authUser(label),id=await person('Synthetic '+label),account=await must(user,'account_get_v1');
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,account.id,id]);
  await api('role_assign_v1',{person_id:id,role:'staff',scope:{center_id:center}});return {user,id};
 };
 const [first,second]=[await member('crm-first'),await member('crm-second')];
 const people=[];for(const label of ['own','colleague','unassigned','contested'])people.push(await person('Synthetic '+label));
 const lead=async(target,assigned_to)=>({person_id:target,...await api('lead_save_v1',{person_id:target,source:'phone',interest:'Synthetic lesson',...(assigned_to?{assigned_to}:{})})});
 const own=await lead(people[0],first.id),colleague=await lead(people[1],second.id),open=await lead(people[2]),contested=await lead(people[3]);
 const row=async id=>(await db.query('select assigned_person_id owner,version::int from core.leads where id=$1',[id])).rows[0];
 const visible=async user=>(await api('leads_list_v1',{page:{}},key(),user)).items.map(x=>x.id).sort();
 const all=[own,colleague,open,contested].map(x=>x.primary_id).sort();
 assert.deepEqual(await visible(first.user),all);assert.deepEqual(await visible(second.user),all);
 const save=async(target,extra={})=>({person_id:target.person_id,lead_id:target.primary_id,expected_version:(await row(target.primary_id)).version,source:'phone',interest:'Synthetic update',...extra});
 const activity=target=>({lead_id:target.primary_id,kind:'followup',due_at:new Date().toISOString(),note:'Synthetic callback'});
 const read=(target,user)=>api('management_state_get_v1',{operation:'lead_save_v1',selector:{operation:'lead_save_v1',key:{person_id:target.person_id,lead_id:target.primary_id}},page:{}},key(),user);

 assert.equal((await read(colleague,first.user)).items[0].current.values.assigned_to,second.id);
 for(const [operation,body] of [['lead_save_v1',await save(colleague)],['crm_activity_save_v1',activity(colleague)],['lead_convert_v1',{lead_id:colleague.primary_id}]])
  await denied(operation,body,'FORBIDDEN',key(),first.user);
 assert.deepEqual(await row(colleague.primary_id),{owner:second.id,version:1});

 await api('crm_activity_save_v1',activity(own),key(),first.user);
 await api('crm_activity_save_v1',activity(open),key(),first.user);
 assert.equal((await row(open.primary_id)).owner,null);
 await denied('lead_save_v1',await save(open,{assigned_to:second.id}),'FORBIDDEN',key(),first.user);
 await api('lead_save_v1',await save(open),key(),first.user);
 assert.equal((await row(open.primary_id)).owner,first.id);
 await denied('crm_activity_save_v1',activity(open),'FORBIDDEN',key(),second.user);

 // Two staff claim the same lead at once: one owner, one version step.
 const claim=await save(contested);
 const claims=await Promise.all([first,second].map(x=>call(x.user,'lead_save_v1',{org_id:org,center_id:center,...claim,assigned_to:x.id},key())));
 const won=claims.filter(x=>x.result.ok);assert.equal(won.length,1);
 assert(['FORBIDDEN','VERSION_CONFLICT'].includes(claims.find(x=>!x.result.ok).result.error.code));
 assert.deepEqual(await row(contested.primary_id),{owner:claims[0].result.ok?first.id:second.id,version:claim.expected_version+1});

 // Another center's leads stay closed, even when unassigned.
 const remote=(await must(owner,'center_create_v1',{org_id:org,name:'Synthetic remote CRM',timezone:'UTC'},key())).primary_id;
 const elsewhere=key();await db.query("insert into core.leads(id,org_id,center_id,person_id,source,interest,state) values($1,$2,$3,$4,'phone','Synthetic remote','open')",[elsewhere,org,remote,people[0]]);
 assert.deepEqual(await visible(first.user),all);
 await denied('crm_activity_save_v1',{lead_id:elsewhere,kind:'followup',due_at:new Date().toISOString()},'NOT_FOUND',key(),first.user);
 await denied('leads_list_v1',{center_id:remote,page:{}},'FORBIDDEN',key(),first.user);

 // Reading without writing.
 const version=Number((await db.query('select version from core.people where id=$1',[first.id])).rows[0].version);
 await api('permission_set_v1',{person_id:first.id,permission:'crm.daily',enabled:false,expected_version:version});
 assert.deepEqual(await visible(first.user),all);
 await denied('crm_activity_save_v1',activity(own),'FORBIDDEN',key(),first.user);
 await denied('lead_save_v1',{person_id:await person('Synthetic new lead'),source:'phone',interest:'Synthetic'},'FORBIDDEN',key(),first.user);
});
