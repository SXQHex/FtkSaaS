import test from 'node:test';
import assert from 'node:assert/strict';
import {preparationFixture} from './starter-preparation-fixture.mjs';
import {authUser,must,call,asOrganizationManager} from './api-client.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';

test('XREQ027 owner discovers real downgrade versions and schedules only an explicit selected target',{timeout:300000},async t=>{
 const f=await preparationFixture(),{db,org,center,owner,plan}=f;t.after(()=>db.end());
 await db.query("update core.saas_plan_versions set name='business' where id=$1",[plan]);
 const api=(op,b={},u=owner,k=key())=>must(u,op,{org_id:org,...b},k);
 const denied=async(code,op,b,u=owner)=>{const r=await call(u,op,{org_id:org,...b},key());assert.equal(r.result.ok,false);assert.equal(r.result.error.code,code);assert.equal(r.result.data,undefined);};
 const planVersion=async(name,{period='monthly',currency='TRY',amount=500,future=false}={})=>{
  const id=key();await db.query("insert into core.saas_plan_versions(id,name,effective_at,price_minor,currency,period,limits,features) select $1,$2,now()+case when $3 then interval '1 day' else interval '-1 day' end,$4,$5,$6,limits,features from core.saas_plan_versions where id=$7",[id,name,future,amount,currency,period,plan]);return id;
 };
 const pro=await planVersion('pro'),starter=await planVersion('starter',{amount:250}),future=await planVersion('pro',{future:true}),wrongPeriod=await planVersion('pro',{period:'yearly'}),wrongCurrency=await planVersion('pro',{currency:'USD'}),same=await planVersion('business'),zero=await planVersion('pro',{amount:0});
 const read=()=>api('subscription_get_v1');
 const effects=async()=>{
  const result={};for(const table of ['saas_change_requests','saas_quotes','operation_receipts','audit_events'])result[table]=Number((await db.query('select count(*)::int n from core.'+table+' where org_id=$1',[org])).rows[0].n);return result;
 };
 const before=await effects(),snapshot=await read(),options=snapshot.billing.downgrade_options;
 const chosen=options.find(o=>o.target.id===pro);assert(chosen);assert.equal(chosen.plan,'pro');assert.equal(chosen.target.amount_minor,'500');assert.equal(chosen.target.period,'monthly');assert.equal(chosen.target.currency,'TRY');assert.equal(chosen.kept_center_required,true);assert.equal(Date.parse(chosen.effective_at),Date.parse(snapshot.period_end));assert(options.some(o=>o.target.id===starter));
 for(const id of [future,wrongPeriod,wrongCurrency,same,zero,plan])assert(!options.some(o=>o.target.id===id));
 assert.deepEqual(await effects(),before);
 const manager=await authUser('plan-target-org-manager'),account=await must(manager,'account_get_v1');
 const person=(await api('person_create_v1',{center_id:center,display_name:'Synthetic plan catalog manager',contacts:[]})).primary_id;
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,account.id,person]);
 await api('org_manager_assign_v1',{person_id:person});
 await denied('FORBIDDEN','subscription_get_v1',{},manager);
 assert.deepEqual((await db.query('select private.subscription_downgrade_options($1,$2) options',[org,person])).rows[0].options,[]);
 await denied('FORBIDDEN','subscription_downgrade_request_v1',{target_plan_id:pro,kept_center_id:center},manager);
 const outsider=await authUser('plan-target-outsider');await must(outsider,'account_get_v1');await denied('NOT_FOUND','subscription_get_v1',{},outsider);
 // Center operations stay closed to an organization manager; the Owner keeps the subscription-scoped discovery path without an assignment.
 const room=(await api('room_save_v1',{center_id:center,name:'Retained room',capacity:10})).primary_id;
 const discipline=(await api('discipline_save_v1',{name:'Retained discipline',state:'active'})).primary_id;
 await api('center_discipline_set_v1',{center_id:center,discipline_id:discipline,state:'active'});
 const students=[];for(let i=0;i<3;i++){const id=(await api('person_create_v1',{center_id:center,display_name:'Synthetic retained '+i,contacts:[]})).primary_id;await api('student_activate_v1',{center_id:center,person_id:id});students.push(id);}
 await api('role_assign_v1',{center_id:center,person_id:f.person,role:'instructor',scope:{center_id:center}});
 await db.query("update core.role_assignments set state='inactive',version=version+1 where org_id=$1 and person_id=$2 and role='center_manager' and state='active'",[org,f.person]);
 await asOrganizationManager(db,org,f.person,async()=>{
  await denied('FORBIDDEN','management_state_get_v1',{center_id:center,operation:'room_save_v1',selector:{operation:'room_save_v1',key:{}}});
  assert((await api('centers_list_v1',{page:{limit:200,sort:'created_at_asc'}})).items.some(x=>x.id===center));
  await denied('FORBIDDEN','room_save_v1',{center_id:center,name:'Organization manager cannot create this room',capacity:10});
 });
 const catalog=(resources,extra={})=>({operation:'subscription_downgrade_request_v1',selector:{operation:'subscription_downgrade_request_v1',key:{target_plan_id:starter,kept_center_id:center,expected_version:snapshot.subscription_version},resources,...extra}});
 const discoveryEffects=await effects();
 for(const [family,id] of [['rooms',room],['disciplines',discipline],['instructors',f.person]]){const page=await api('management_state_get_v1',catalog(family));assert.deepEqual(page.items.map(x=>x.retained_resource.id),[id]);assert.equal(page.items[0].versions[0].version,snapshot.subscription_version);assert.equal(page.items[0].current.values.resources,undefined);}
 assert.equal((await api('management_state_get_v1',catalog('rooms'))).suggested_resource_id,room);
 const request=catalog('students'),first=await api('management_state_get_v1',{...request,page:{limit:1}});assert(first.next_cursor);
 const second=await api('management_state_get_v1',{...request,page:{limit:1,cursor:first.next_cursor}});assert.equal(second.items.length,1);assert.notEqual(first.items[0].retained_resource.id,second.items[0].retained_resource.id);
 const number=first.items[0].retained_resource.subscriber_number;assert(number);
 assert.deepEqual((await api('management_state_get_v1',catalog('students',{subscriber_number:number}))).items.map(x=>x.retained_resource.id),[first.items[0].retained_resource.id]);
 assert.deepEqual((await api('management_state_get_v1',catalog('students',{subscriber_number:'999999999'}))).items,[]);
 for(const item of first.items)assert.deepEqual(Object.keys(item.retained_resource).sort(),['display_name','id','kind','subscriber_number']);
 await denied('VALIDATION_FAILED','management_state_get_v1',{...catalog('rooms'),page:{limit:1,cursor:first.next_cursor}});
 await denied('VALIDATION_FAILED','management_state_get_v1',{...catalog('students',{subscriber_number:number}),page:{limit:1,cursor:first.next_cursor}});
 await denied('FORBIDDEN','management_state_get_v1',request,manager);
 await denied('NOT_FOUND','management_state_get_v1',request,outsider);
 await denied('NOT_FOUND','management_state_get_v1',{...request,selector:{...request.selector,key:{...request.selector.key,kept_center_id:key()}}});
 await denied('NOT_FOUND','management_state_get_v1',{...request,selector:{...request.selector,key:{...request.selector.key,target_plan_id:pro}}});
 assert.deepEqual(await effects(),discoveryEffects);
 const extraRoom=key();
 await db.query("insert into core.rooms(id,org_id,center_id,name,capacity,state) values($1,$2,$3,'Second eligible room',10,'active')",[extraRoom,org,center]);
 const rooms=await api('management_state_get_v1',{...catalog('rooms'),page:{limit:1}});
 assert.equal(rooms.items.length,1);assert(rooms.next_cursor);assert.equal(rooms.suggested_resource_id,undefined);

 await db.query("update core.center_relationships set state='inactive',version=version+1 where org_id=$1 and person_id=$2 and kind='student'",[org,students[2]]);
 await denied('VERSION_CONFLICT','management_state_get_v1',{...request,page:{limit:1,cursor:first.next_cursor}});
 const remaining=(await api('management_state_get_v1',request)).items;assert.equal(remaining.length,2);assert(!remaining.some(x=>x.retained_resource.id===students[2]));
 await denied('VERSION_CONFLICT','management_state_get_v1',{...request,selector:{...request.selector,key:{...request.selector.key,expected_version:snapshot.subscription_version+1}}});
 const selected=await api('management_state_get_v1',{operation:'subscription_downgrade_request_v1',selector:{operation:'subscription_downgrade_request_v1',key:{target_plan_id:chosen.target.id}}});
 assert.equal(selected.items[0].current.values.target_plan_id,pro);assert.equal(selected.items[0].versions[0].version,snapshot.subscription_version);
 const command={target_plan_id:chosen.target.id,kept_center_id:center,expected_version:selected.items[0].versions[0].version};
 await db.query("update core.saas_plan_versions set effective_at=now()+interval '1 day' where id=$1",[pro]);
 const staleBefore=await effects();await denied('NOT_FOUND','subscription_downgrade_request_v1',command);assert.deepEqual(await effects(),staleBefore);assert(!(await read()).billing.downgrade_options.some(o=>o.target.id===pro));
 await db.query("update core.saas_plan_versions set effective_at=now()-interval '1 day' where id=$1",[pro]);
 const operationKey=key(),scheduled=await api('subscription_downgrade_request_v1',command,owner,operationKey);assert.equal((await api('subscription_downgrade_request_v1',command,owner,operationKey)).replayed,true);
 const actual=(await db.query('select target_plan_id,effective_at,state from core.saas_change_requests where org_id=$1 and id=$2',[org,scheduled.primary_id])).rows[0];assert.equal(actual.target_plan_id,pro);assert.equal(actual.state,'scheduled');assert.equal(+actual.effective_at,Date.parse(chosen.effective_at));assert.equal((await read()).billing.current.id,plan);
 await api('subscription_change_cancel_v1',{change_id:scheduled.primary_id,expected_version:scheduled.version});
 const scope={room_id:room,discipline_id:discipline,instructor_id:f.person,student_person_ids:remaining.map(x=>x.retained_resource.id)};
 const starterContext=await read(),starterCommand={target_plan_id:starter,kept_center_id:center,kept_scope:scope,expected_version:starterContext.subscription_version};
 const starterScheduled=await api('subscription_downgrade_request_v1',starterCommand);
 assert.deepEqual((await read()).pending_starter_scope,{center_id:center,scope});
 await api('subscription_change_cancel_v1',{change_id:starterScheduled.primary_id,expected_version:starterScheduled.version});
 const yearly=await planVersion('business',{period:'yearly',amount:12000}),current=await read();
 const period=await api('subscription_period_change_request_v1',{target_plan_id:yearly,expected_version:current.subscription_version,amount_minor:'12000',currency:'TRY',effective_at:current.period_end});
 assert.deepEqual((await read()).billing.downgrade_options,[]);
 await api('subscription_change_cancel_v1',{change_id:period.primary_id,expected_version:period.version});
 assert((await read()).billing.downgrade_options.some(o=>o.target.id===pro));
 await db.query("update core.saas_subscriptions set starts_at=(now()-interval '1 second')-interval '1 month',period_end=now()-interval '1 second' where org_id=$1",[org]);
 assert.equal((await db.query('update private.p07_subscription_scope x set period_start=s.starts_at from core.saas_subscriptions s where s.org_id=$1 and x.subscription_id=s.id',[org])).rowCount,1);
 const expired=await read();assert.deepEqual(expired.billing.downgrade_options,[]);assert(Date.parse(expired.period_start)<Date.parse(expired.period_end));
 await denied('SUBSCRIPTION_NOT_STARTED','subscription_downgrade_request_v1',{...command,expected_version:expired.subscription_version});
});


test('XREQ034 Owner discovers upgrade targets without creating quotes or exposing management authority',{timeout:300000},async t=>{
 const {db,org,owner,person,plan}=await preparationFixture();t.after(()=>db.end());
 await db.query("update core.saas_plan_versions set name='pro' where id=$1",[plan]);
 const api=(op,b={})=>must(owner,op,{org_id:org,...b},key());
 const version=async(name,period,currency,amount,future=false)=>{
  const id=key();await db.query("insert into core.saas_plan_versions(id,name,effective_at,price_minor,currency,period,limits,features) select $1,$2,now()+case when $3 then interval '1 day' else interval '-1 day' end,$4,$5,$6,limits,features from core.saas_plan_versions where id=$7",[id,name,future,amount,currency,period,plan]);return id;
 };
 const business=await version('business','monthly','TRY',2000),future=await version('business','monthly','TRY',2000,true),annual=await version('business','yearly','TRY',24000),foreign=await version('business','monthly','USD',2000),cheaper=await version('business','monthly','TRY',500),same=await version('pro','monthly','TRY',2000);
 const effects=async()=> (await db.query('select (select count(*) from core.saas_quotes where org_id=$1)::int quotes,(select count(*) from core.saas_change_requests where org_id=$1)::int changes,(select count(*) from core.operation_receipts where org_id=$1)::int receipts',[org])).rows[0];
 const before=await effects(),snapshot=await api('subscription_get_v1'),options=snapshot.billing.upgrade_options;
 assert.deepEqual(options.find(o=>o.target.id===business),{plan:'business',target:{id:business,period:'monthly',amount_minor:'2000',currency:'TRY'}});
 for(const id of [future,annual,foreign,cheaper,same,plan])assert(!options.some(o=>o.target.id===id));
 assert.deepEqual(await effects(),before);
 assert.deepEqual((await db.query('select private.subscription_upgrade_options($1,$2) options',[org,key()])).rows[0].options,[]);
 const outsider=await authUser('upgrade-outsider');await must(outsider,'account_get_v1');
 const denied=await call(outsider,'subscription_get_v1',{org_id:org});assert.equal(denied.result.ok,false);assert.equal(denied.result.error.code,'NOT_FOUND');
 await db.query("insert into private.p07_billing_config values(true,900) on conflict(singleton) do update set quote_ttl_seconds=excluded.quote_ttl_seconds");
 const quote=await api('subscription_upgrade_quote_v1',{target_plan_id:business});assert.equal(quote.to_plan,'business');assert.equal(quote.currency,'TRY');assert.equal((await api('subscription_get_v1')).plan,'pro');
 await db.query("update core.saas_plan_versions set effective_at=now()+interval '1 day' where id=$1",[business]);
 assert(!(await api('subscription_get_v1')).billing.upgrade_options.some(o=>o.target.id===business));
 const stale=await call(owner,'subscription_upgrade_quote_v1',{org_id:org,target_plan_id:business},key());assert.equal(stale.result.ok,false);assert.equal(stale.result.error.code,'NOT_FOUND');
 await db.query("update core.saas_subscriptions set state='ended' where org_id=$1",[org]);assert.deepEqual((await api('subscription_get_v1')).billing.upgrade_options,[]);
 assert.deepEqual((await db.query('select private.subscription_upgrade_options($1,$2) options',[org,person])).rows[0].options,[]);
});
