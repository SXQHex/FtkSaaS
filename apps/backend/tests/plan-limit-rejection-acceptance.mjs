import test from 'node:test';
import assert from 'node:assert/strict';
import {preparationFixture} from './starter-preparation-fixture.mjs';
import {authUser,call,must} from './api-client.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';
import {failure_envelope} from '../supabase/functions/backend-v1/validators.js';

test('XREQ-086 exposes only the scope-authorized limit that stopped the request',{timeout:300000},async t=>{
 const f=await preparationFixture({schedule:true});
 const {db,org,center,plan,owner,api,scoped}=f;
 t.after(()=>db.end());

 async function limited(user,operation,body){
  const request=['center_create_v1','discipline_save_v1'].includes(operation)?{org_id:org,...body}:scoped(body);
  const {result}=await call(user,operation,request,key());
  assert(failure_envelope(result),JSON.stringify(result));
  assert.equal(result.error.code,'PLAN_LIMIT_REACHED');
  assert.equal(result.error.retryable,false);
  return result.error.plan_limit;
 }

 const manager=await authUser('plan-limit-manager'),member=await authUser('plan-limit-member');
 const managerPerson=(await api('person_create_v1',{display_name:'Limit manager',contacts:[]})).primary_id;
 const memberPerson=(await api('person_create_v1',{display_name:'Limit member',contacts:[]})).primary_id;
 for(const [user,personId] of [[manager,managerPerson],[member,memberPerson]]){
  const account=await must(user,'account_get_v1');
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",
   [key(),org,account.id,personId]);
 }
 await api('center_manager_assign_v1',{person_id:managerPerson});
 const students=Array.from({length:101},key);
 await db.query("insert into core.people(id,org_id,display_name,state) select p,$1,'Limit fixture student','active' from unnest($2::uuid[]) p",[org,students]);
 await db.query(`insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at)
  select a.id,$1,$2,a.person_id,'student','active',now() from unnest($3::uuid[],$4::uuid[]) a(person_id,id)`,
  [org,center,students.slice(0,100),students.slice(0,100).map(key)]);

 const student={person_id:students.at(-1)};
 assert.deepEqual(await limited(owner,'student_activate_v1',student),
  {key:'active_students',unit:'count',usage:100,threshold:100});
 assert.deepEqual(await limited(owner,'center_create_v1',{name:'Second center',timezone:'UTC'}),
  {key:'centers',unit:'count',usage:1,threshold:1});
 assert.deepEqual(await limited(owner,'room_save_v1',{name:'Second room',capacity:10}),
  {key:'rooms',unit:'count',usage:1,threshold:1});
 assert.deepEqual(await limited(owner,'discipline_save_v1',{name:'Second discipline',state:'active'}),
  {key:'disciplines',unit:'count',usage:1,threshold:1});
 assert.deepEqual(await limited(owner,'role_assign_v1',{person_id:managerPerson,role:'instructor',scope:{center_id:center}}),
  {key:'instructors',unit:'count',usage:1,threshold:1});
 assert.deepEqual(await limited(manager,'student_activate_v1',student),{key:'active_students',unit:'count'});
 const denied=(await call(member,'student_activate_v1',scoped(student),key())).result;
 assert.equal(denied.error.code,'FORBIDDEN');
 assert.equal(denied.error.plan_limit,undefined);

 await db.query("update core.saas_plan_versions set name='business' where id=$1",[plan]);
 await api('room_save_v1',{name:'Second room while on Business',capacity:10});
 await db.query("update core.saas_plan_versions set name='starter' where id=$1",[plan]);
 const nextRoom={name:'Room blocked by missing selection',capacity:10};
 assert.deepEqual(await limited(owner,'room_save_v1',nextRoom),{key:'retained_resources'});
 assert.deepEqual(await limited(manager,'room_save_v1',nextRoom),{key:'retained_resources'});
 assert.equal(await limited(member,'room_save_v1',nextRoom),undefined);

 await db.query("update core.saas_plan_versions set name='business' where id=$1",[plan]);
 const product=(await api('product_publish_v1',{terms:{
  name:'Synthetic freeze allowance',kind:'credits',booking_mode:'flexible',credits:8,price_minor:'800',currency:'TRY',
  freeze:{enabled:true,extends_validity:false,max_days:10},refund:{method:'none'},
  scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]
 }})).primary_id;
 const token=preview=>({id:preview.id,token:preview.token});
 const quote=await api('sale_preview_v1',{person_id:students[0],product_version_id:product,start_date:f.day(1),end_date:f.day(30)});
 const sale=(await api('sale_apply_v1',{preview:token(quote)})).primary_id;
 const freeze=(start,end)=>({sale_id:sale,dates:{start_date:f.day(start),end_date:f.day(end)},reason:'Synthetic freeze'});
 const first=await api('freeze_preview_v1',freeze(3,6));
 await api('freeze_apply_v1',{preview:token(first)});
 assert.deepEqual(await limited(manager,'freeze_preview_v1',freeze(8,16)),
  {key:'freeze_days',unit:'days',usage:11,threshold:10});

 const decode=async(detail,includeValues=true)=>(await db.query(
  'select private.plan_limit_rejection($1,$2) as value',[detail,includeValues])).rows[0].value;
 assert.equal(await decode('unstructured database error'),null);
 assert.equal(await decode('ftk_plan_limit:{'),null);
 assert.equal(await decode('ftk_plan_limit:{"key":"unrecognized"}'),null);
 assert.deepEqual(await decode('ftk_plan_limit:{"key":"centers","usage":9007199254740992,"threshold":4.5,"extra":"internal"}'),
  {key:'centers',unit:'count'});
 const forged={ok:false,error:{code:'FORBIDDEN',retryable:false,trace_id:key(),plan_limit:{key:'centers'}}};
 assert.equal(failure_envelope(forged),false);
});
