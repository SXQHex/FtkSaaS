import {acceptSessionOffer} from './api-client.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
import {preparationFixture} from './starter-preparation-fixture.mjs';import {authUser,must,call} from './api-client.mjs';import {newUuidV7 as key} from '../scripts/uuid.mjs';
import {occupyWaitlistSeat,releaseWaitlistSeat} from './waitlist-fixture.mjs';
test('W1-BE-20 native discovery preserves class access, self scope, policies and live membership',async t=>{
 const f=await preparationFixture({schedule:true,studentUser:true,studentMembership:true});t.after(()=>f.db.end());
 const {org,center,person,studentPerson,discipline,room,owner,student,api,db}=f;
 await db.query("update core.saas_plan_versions set name='business' where id=$1",[f.plan]);
 const publish=(name,value)=>api('policy_publish_v1',{center_id:null,key:name,value,effective_at:new Date().toISOString(),mandatory:false});
 const cancellation=cutoff=>({kind:'cancellation',terms:{cutoff_minutes:cutoff,before_cutoff:'release',after_cutoff:'consume',no_show:'consume'}});
 await publish('student_cancel_group',cancellation(60));await publish('student_cancel_private',cancellation(720));
 for(const name of ['debt_booking','debt_participation'])await publish(name,{kind:'boolean',value:false});
 const agreement={person_id:person,discipline_id:discipline,valid:{starts_at:'2020-01-01T00:00:00Z',ends_at:'2035-01-01T00:00:00Z'},terms:{model:'session_fixed',currency:'TRY',components:[{kind:'session_fixed',amount_minor:'100'}],room_fee:{kind:'free',order:'before_instructor_share'}},reason:'Synthetic discovery instructor terms'};
 for(const format of ['group','private'])await api('instructor_agreement_publish_v1',{...agreement,format});
 const openClass=(await api('class_save_v1',{name:'Member open class',discipline_id:discipline,external_open:true,waitlist_enabled:true})).primary_id;
 let slot=0;const start=new Date(Date.now()+3*86400000);start.setUTCHours(8,0,0,0);
 const session=async(extra={})=>{const at=start.getTime()+(slot++)*3600000;const id=(await api('session_create_v1',{discipline_id:discipline,format:'group',interval:{starts_at:new Date(at).toISOString(),ends_at:new Date(at+1800000).toISOString()},resources:[{kind:'room',id:room}],assignments:[{person_id:person,duty:'instructor'}],capacity:{total:2},...extra})).primary_id;await acceptSessionOffer(owner,org,center,person,id);return id;};
 const hidden=await session({class_id:f.classId}),open=await session({class_id:openClass}),privateSession=await session({format:'private'}),closed=await session({class_id:f.classId});
 const interval={starts_at:new Date(start.getTime()-3600000).toISOString(),ends_at:new Date(start.getTime()+12*3600000).toISOString()},query={member_discovery:true,interval,page:{limit:1}};
 assert.deepEqual((await api('calendar_get_v1',{interval,page:{}},student)).items,[]);
 await t.test('regular and student calendars project only returned sessions',async()=>{
  await db.query('begin');
  try{
   await db.query("set local track_functions='all'");
   await db.query("set local request.jwt.claim.role='service_role'");
   const calls=async name=>Number((await db.query(`select coalesce(sum(calls),0) n from pg_stat_xact_user_functions
    where schemaname='private' and funcname=$1`,[name])).rows[0].n);
   for(const [actor,options,projection,expectedId] of [
    [owner,{interval,page:{limit:1}},'capacity_view',hidden],
    [student,query,'member_lesson_item',open],
   ]){
    const before=await calls(projection);
    const request={client_api_version:1,request_id:key(),org_id:org,center_id:center,...options};
    const {rows:[{result}]}=await db.query('select api_v1.calendar_get_v1($1,$2,$3,$4,$5) result',
     [request,actor.id,actor.session_id,Array.from({length:64},key),{verified_aal:'aal1'}]);
    assert.equal(result.ok,true,JSON.stringify(result.error));
    assert.deepEqual(result.data.items.map(item=>item.id),[expectedId]);
    assert.ok(result.data.next_cursor);
    assert.equal(await calls(projection)-before,1,projection);
   }
  }finally{await db.query('rollback');}
 });
 const first=await api('calendar_get_v1',query,student),row=first.items[0],lesson=row.member_lesson;assert.equal(row.id,open);assert(first.next_cursor);
 assert.equal(row.capacity.total,2);assert.equal(row.capacity.remaining,2);assert.equal(lesson.own_reservation,null);assert.equal(lesson.own_waitlist,null);
 assert.deepEqual(lesson.room_labels,['Only room']);assert.deepEqual(lesson.instructor_labels,[(await db.query('select display_name from core.people where org_id=$1 and id=$2',[org,person])).rows[0].display_name]);
 assert.equal(lesson.booking_window.state,'open');assert.equal(lesson.cancellation.terms.cutoff_minutes,60);assert.equal(lesson.cancellation.source,'current_policy');assert(!JSON.stringify(row).includes(f.account.id));assert.equal(row.resources,undefined);assert.equal(row.assignments,undefined);
 const next=await api('calendar_get_v1',{...query,page:{limit:1,cursor:first.next_cursor}},student);assert.equal(next.items[0].id,privateSession);assert.equal(next.next_cursor,null);assert.equal(next.items[0].member_lesson.format,'private');assert.equal(next.items[0].member_lesson.cancellation.terms.cutoff_minutes,720);
 assert.deepEqual(await api('entitlements_get_v1',{person_id:studentPerson,session_id:open},student),[]);
 const terms={name:'Explicit self-discovery credits',kind:'credits',booking_mode:'flexible',credits:5,price_minor:'0',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]};
 const sell=async(terms)=>{const product=(await api('product_publish_v1',{terms})).primary_id,preview=await api('sale_preview_v1',{person_id:studentPerson,product_version_id:product,start_date:f.day(0),end_date:f.day(30),net_minor:'0'});return (await api('sale_apply_v1',{preview:{id:preview.id,token:preview.token}})).primary_id;};
 const sale=await sell(terms);assert(!(await api('calendar_get_v1',{...query,page:{}},student)).items.some(x=>x.id===hidden||x.id===closed));
 const blocker=(await api('person_create_v1',{display_name:'Synthetic capacity fixture',contacts:[]})).primary_id;
 const seats=[await occupyWaitlistSeat(db,open,person),await occupyWaitlistSeat(db,open,blocker)];
 const wait=await api('waitlist_join_v1',{person_id:studentPerson,session_id:open},student);assert.equal((await api('calendar_get_v1',{...query,page:{}},student)).items.find(x=>x.id===open).member_lesson.own_waitlist.id,wait.primary_id);await api('waitlist_leave_v1',{entry_id:wait.primary_id,expected_version:wait.version},student);
 for(const seat of seats)await releaseWaitlistSeat(db,seat);
 const booking=await api('reservation_create_v1',{person_id:studentPerson,session_id:open,source_sale_id:sale,mode:'flexible'},student);await publish('student_cancel_group',cancellation(5));
 const booked=(await api('calendar_get_v1',{...query,page:{}},student)).items.find(x=>x.id===open).member_lesson;
 assert.equal(booked.own_reservation.id,booking.primary_id);assert.equal(booked.own_reservation.cancellation.terms.cutoff_minutes,60);assert.equal(booked.own_reservation.cancellation.source,'reservation_policy');assert.equal(booked.cancellation.terms.cutoff_minutes,5);
 await sell({...terms,name:'Explicit closed-class credits',scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:discipline,class_id:f.classId,usage_targets:['lesson']}]});
 const allowed=await api('calendar_get_v1',{...query,page:{}},student);assert(allowed.items.some(x=>x.id===hidden));assert(allowed.items.some(x=>x.id===closed));assert.equal(allowed.items.find(x=>x.id===closed).member_lesson.waitlist_enabled,false);
 const extraDiscipline=(await must(owner,'discipline_save_v1',{org_id:org,name:'Unselected discovery discipline',state:'active'},key())).primary_id;await api('center_discipline_set_v1',{discipline_id:extraDiscipline,state:'active'});await api('instructor_agreement_publish_v1',{...agreement,discipline_id:extraDiscipline,format:'group'});const extraSession=await session({discipline_id:extraDiscipline});
 const subscription=(await db.query('select id from core.saas_subscriptions where org_id=$1 order by created_at desc,id desc limit 1',[org])).rows[0].id;
 const kept={room_id:room,discipline_id:discipline,instructor_id:person,student_person_ids:[studentPerson]};
 await db.query('insert into private.p07_subscription_scope(subscription_id,kept_center_id,starter_scope) values($1,$2,$3) on conflict(subscription_id) do update set kept_center_id=excluded.kept_center_id,starter_scope=excluded.starter_scope',[subscription,center,kept]);
 await db.query("update core.saas_plan_versions set name='starter' where id=$1",[f.plan]);
 const starter=await api('calendar_get_v1',{...query,page:{}},student);assert(starter.items.length>0);assert(starter.items.every(x=>x.member_lesson.waitlist_enabled===false));assert(!starter.items.some(x=>x.id===extraSession));
 await db.query('update private.p07_subscription_scope set starter_scope=$1 where subscription_id=$2',[{...kept,student_person_ids:[]},subscription]);assert.equal((await call(student,'calendar_get_v1',{org_id:org,center_id:center,...query})).result.ok,false);
 await db.query('update private.p07_subscription_scope set starter_scope=$1 where subscription_id=$2',[{...kept,discipline_id:extraDiscipline},subscription]);const reselected=await api('calendar_get_v1',{...query,page:{}},student);assert.deepEqual(reselected.items.map(x=>x.id),[extraSession]);
 await db.query("update core.saas_plan_versions set name='business' where id=$1",[f.plan]);
 const otherCenter=(await must(owner,'center_create_v1',{org_id:org,name:'Unlinked member center',timezone:'UTC'},key())).primary_id;
 for(const changed of [{center_id:otherCenter},{interval:{...interval,ends_at:new Date(start.getTime()+13*3600000).toISOString()}}]){const r=await call(student,'calendar_get_v1',{org_id:org,center_id:center,...query,...changed,page:{cursor:first.next_cursor}});assert.equal(r.result.ok,false);}
 const outsider=await authUser('member-discovery-outsider');assert.equal((await call(outsider,'calendar_get_v1',{org_id:org,center_id:center,...query})).result.ok,false);
 await db.query("update core.center_relationships set state='inactive',version=version+1 where org_id=$1 and center_id=$2 and person_id=$3 and kind='student'",[org,center,studentPerson]);assert.equal((await call(student,'calendar_get_v1',{org_id:org,center_id:center,...query})).result.error.code,'FORBIDDEN');
});
