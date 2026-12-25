import test from 'node:test';
import assert from 'node:assert/strict';
import {authUser,fixturePlatform,must,call} from './api-client.mjs';
import {preparationFixture} from './starter-preparation-fixture.mjs';
import * as validators from '../supabase/functions/backend-v1/validators.js';
import {newUuidV7 as key} from '../scripts/uuid.mjs';

test('the platform opens and closes each plan for sale without touching existing customers',{timeout:300000},async t=>{
 const f=await preparationFixture(),{db,org,center,owner,plan}=f;t.after(()=>db.end());
 const {platform}=await fixturePlatform(),applicant=await authUser('plan-sales-applicant'),applicantAccount=await must(applicant,'account_get_v1');
 await db.query("update core.saas_plan_versions set name='pro' where id=$1",[plan]);
 const version=async(name,amount,period='monthly')=>{
  const id=key();await db.query("insert into core.saas_plan_versions(id,name,effective_at,price_minor,currency,period,limits,features) select $1,$2,now()-interval '1 day',$3,currency,$4,limits,features from core.saas_plan_versions where id=$5",[id,name,amount,period,plan]);return id;
 };
 const business=await version('business',2000),starter=await version('starter',250),yearlyPro=await version('pro',12000,'yearly');
 await db.query("insert into private.p07_billing_config values(true,900) on conflict(singleton) do update set quote_ttl_seconds=excluded.quote_ttl_seconds");

 await t.test('only a platform operator reads and changes the sale state',async()=>{
  const listed=await must(platform,'platform_directory_get_v1',{view:'plan_sales',page:{}});
  assert.deepEqual(listed.items.map(x=>x.plan),['starter','pro','business']);assert.equal(listed.next_cursor,null);
  const command={plan:'business',on_sale:false,expected_version:listed.items[2].version,reason:'Synthetic refusal'};
  const refused=async(user,body)=>{const r=await call(user,'platform_plan_sale_set_v1',body,key());assert.equal(r.result.ok,false);return r.result.error.code;};
  assert.equal(await refused(owner,command),'FORBIDDEN');
  assert.equal((await call(owner,'platform_directory_get_v1',{view:'plan_sales',page:{}})).result.error.code,'FORBIDDEN');
  assert.equal(await refused(platform,{...command,expected_version:command.expected_version+1}),'VERSION_CONFLICT');
  assert.equal(await refused(platform,{...command,on_sale:true}),'INVALID_STATE_TRANSITION');
  assert.equal(await refused(platform,{...command,plan:'enterprise'}),'VALIDATION_FAILED');
  assert.equal(await refused(platform,{...command,reason:' '}),'VALIDATION_FAILED');
  assert.deepEqual((await must(platform,'platform_directory_get_v1',{view:'plan_sales',page:{}})).items,listed.items);
 });

 // Sale state is shared by every organization. The changes run through the same
 // runtime entry point inside one transaction, so parallel suites never see them.
 await t.test('closing a plan stops new sales and keeps current subscriptions',async()=>{
  await db.query('begin');
  try{
   await db.query("select set_config('request.jwt.claim.role','service_role',true)");
   const run=async(user,operation,body,operationKey=key())=>{
    const mutable=!/_(get|list)_v1$/.test(operation),request={client_api_version:1,request_id:key(),...body,...(mutable?{operation_key:operationKey}:{})};
    const ids=Array.from({length:512},()=>key());
    const result=(await db.query('select private.execute_operation($1,$2,$3,$4,$5,$6) r',[operation,request,user.id,user.session_id,ids,{token:'0'.repeat(64)}])).rows[0].r;
    if(result.ok){assert(validators['request_'+operation](request),operation);assert(validators['success_'+operation](result),operation+JSON.stringify(validators['success_'+operation].errors));}
    return result;
   };
   const ok=async(...args)=>{const r=await run(...args);assert.equal(r.ok,true,args[1]+JSON.stringify(r));return r.data;};
   const code=async(...args)=>{const r=await run(...args);assert.equal(r.ok,false,args[1]);return r.error.code;};
   const sales=async()=>Object.fromEntries((await ok(platform,'platform_directory_get_v1',{view:'plan_sales',page:{}})).items.map(x=>[x.plan,x]));
   const set=async(name,on_sale,operationKey)=>ok(platform,'platform_plan_sale_set_v1',{plan:name,on_sale,expected_version:(await sales())[name].version,reason:'Synthetic sale change'},operationKey);
   const billing=async()=>(await ok(owner,'subscription_get_v1',{org_id:org})).billing;
   const initial=async()=>{const names=new Set();let cursor;do{const page=await ok(platform,'platform_directory_get_v1',{view:'initial_plans',page:{limit:200,...(cursor?{cursor}:{})}});page.items.forEach(x=>names.add(x.name));cursor=page.next_cursor;}while(cursor);return names;};
   const create=id=>['organization_create_v1',{verified_account_id:applicantAccount.id,name:'Synthetic sale applicant',initial_plan_id:id}];
   const upgrade=['subscription_upgrade_quote_v1',{org_id:org,target_plan_id:business}];

   const quote=await ok(owner,...upgrade);assert((await billing()).upgrade_options.some(x=>x.target.id===business));assert((await initial()).has('business'));
   const operationKey=key(),before=(await sales()).business,closed=await set('business',false,operationKey);
   assert.equal(closed.on_sale,false);assert.equal(closed.version,before.version+1);
   assert.deepEqual(await ok(platform,'platform_plan_sale_set_v1',{plan:'business',on_sale:false,expected_version:before.version,reason:'Synthetic sale change'},operationKey),closed);
   assert.equal((await sales()).pro.on_sale,true);
   const event=(await db.query("select detail from private.p07_lifecycle_events where operation_id=$1",[closed.operation_id])).rows[0].detail;
   assert.deepEqual(event,{plan:'business',on_sale:false,version:closed.version,reason:'Synthetic sale change'});

   assert(!(await initial()).has('business'));assert.equal(await code(platform,...create(business)),'INVALID_STATE_TRANSITION');
   assert(!(await billing()).upgrade_options.some(x=>x.plan==='business'));assert.equal(await code(owner,...upgrade),'NOT_FOUND');
   // A price the Owner already received stays payable.
   const payment=await ok(owner,'saas_payment_submit_v1',{org_id:org,quote_id:quote.id,amount_minor:quote.amount_minor,currency:'TRY',reference:'Synthetic accepted quote',occurred_at:new Date().toISOString()});assert(payment.primary_id);

   // Closing the plan in use changes nothing for its customers, including the billing period.
   await set('pro',false);const current=await ok(owner,'subscription_get_v1',{org_id:org});assert.equal(current.plan,'pro');
   await ok(owner,'subscription_period_change_request_v1',{org_id:org,target_plan_id:yearlyPro,expected_version:current.subscription_version,amount_minor:'12000',currency:'TRY',effective_at:current.period_end});
   const pending=(await ok(owner,'subscription_get_v1',{org_id:org})).billing.pending_period_change;assert.equal(pending.target.id,yearlyPro);
   await ok(owner,'subscription_change_cancel_v1',{org_id:org,change_id:pending.id,expected_version:pending.version});

   assert((await billing()).downgrade_options.some(x=>x.target.id===starter));await set('starter',false);
   assert.deepEqual((await billing()).downgrade_options,[]);assert.deepEqual([...(await initial())].filter(x=>['starter','pro','business'].includes(x)),[]);
   assert.equal(await code(owner,'subscription_downgrade_request_v1',{org_id:org,target_plan_id:starter,kept_center_id:center,expected_version:current.subscription_version}),'NOT_FOUND');

   await set('business',true);assert((await billing()).upgrade_options.some(x=>x.target.id===business));
   const created=await ok(platform,...create(business));assert(created.primary_id);
  }finally{await db.query('rollback');}
 });
});
