import test from 'node:test';
import assert from 'node:assert/strict';
import {authUser,fixturePlatform,must,call} from './api-client.mjs';
import {connect} from '../scripts/db.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';
const token=p=>({id:p.id,token:p.token});
const date=days=>{const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Istanbul'}).format(new Date());return new Date(Date.parse(today+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);};
async function fixture(planName){
 const db=await connect();
 try{
  const {platform,plan}=await fixturePlatform(),owner=await authUser('event-'+planName),account=await must(owner,'account_get_v1');
  await db.query('update core.saas_plan_versions set name=$1 where id=$2',[planName,plan]);
  const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Synthetic event '+planName,initial_plan_id:plan},key())).primary_id;
  const center=(await must(owner,'center_create_v1',{org_id:org,name:'Event center',timezone:'Europe/Istanbul'},key())).primary_id;
  const scope=b=>({org_id:org,center_id:center,...b}),api=(op,b={},k=key())=>must(owner,op,scope(b),k);
  const person=(await db.query('select owner_person_id from core.organizations where id=$1',[org])).rows[0].owner_person_id;
  await api('center_manager_assign_v1',{person_id:person});
  const pay=await api('saas_payment_submit_v1',{amount_minor:'1000',currency:'TRY',reference:'Synthetic event',occurred_at:new Date().toISOString()});
  await must(platform,'saas_payment_verify_v1',scope({payment_id:pay.primary_id,accepted:true}),key());
  const student=async()=>{const p=(await api('person_create_v1',{display_name:'Synthetic event student',contacts:[]})).primary_id;await api('student_activate_v1',{person_id:p});return p;};
  const fail=async(op,b,code)=>{const response=await call(owner,op,scope(b),key());assert.equal(response.result.ok,false,JSON.stringify(response.result));assert.equal(response.result.error.code,code,JSON.stringify(response.result));};
  const terms={fee_minor:'0',currency:'TRY',full_payment_required:false,allowed_product_version_ids:[],cancellation:{before_cutoff:'release',after_cutoff:'release',no_show:'release'},refund:{method:'none'}};
  let slot=0;
  const input=(extra={})=>{const at=Date.now()+86400000+(slot++)*7200000;return {name:'Synthetic event',interval:{starts_at:new Date(at).toISOString(),ends_at:new Date(at+3600000).toISOString()},timezone:'Europe/Istanbul',venue:{kind:'external',name:'Synthetic venue',address:'Synthetic',timezone:'Europe/Istanbul'},capacity:{nominal:2,maximum:2},terms,discipline_ids:[],assignments:[{person_id:person,duty:'instructor',fee_minor:'0',currency:'TRY'}],...extra};};
  const event=async extra=>{const b=input(extra),id=(await api('event_save_v1',b)).primary_id;await api('event_publish_v1',{event_id:id,published:true});return id;};
  const read=id=>api('event_get_v1',{event_id:id});
  const edit=async(id,patch)=>{const v=await read(id);return {event_id:id,expected_version:v.version,name:v.name,interval:v.interval,timezone:v.timezone,venue:v.venue,capacity:v.capacity,terms:v.terms,discipline_ids:v.discipline_ids,assignments:v.assignment_terms,...patch};};
  return {db,plan,org,center,owner,scope,api,student,fail,terms,input,event,read,edit};
 }catch(error){await db.end();throw error;}
}
for(const planName of ['pro','business']){
 test('P12 '+planName+' explicit capacity preserves registrations and room ceilings',async()=>{
  const f=await fixture(planName),{db,org,api,student,fail,event,input,read,edit}=f;
  try{
   const room=(await api('room_save_v1',{name:'Synthetic room',capacity:2})).primary_id;
   await fail('event_save_v1',input({venue:{kind:'internal',room_id:room,timezone:'Europe/Istanbul'},capacity:{kind:'unlimited'}}),'VALIDATION_FAILED');
   await fail('event_save_v1',input({venue:{kind:'internal',room_id:room,timezone:'Europe/Istanbul'},capacity:{nominal:2,maximum:3}}),'CAPACITY_FULL');
   const e=await event({capacity:{kind:'unlimited'}}),a=await student(),b=await student();
   const register=p=>api('event_register_v1',{event_id:e,person_id:p});
   const one=await register(a),two=await register(b);assert.equal(one.outcome,'registered');assert.equal(two.outcome,'registered');
   assert.deepEqual((await read(e)).capacity,{kind:'unlimited'});
   const registrations=(await read(e)).registrations.map(r=>r.id).sort();
   await fail('event_save_v1',await edit(e,{venue:{kind:'internal',room_id:room,timezone:'Europe/Istanbul'},capacity:{nominal:1,maximum:1}}),'CAPACITY_FULL');
   assert.deepEqual((await read(e)).capacity,{kind:'unlimited'});
   await api('event_save_v1',await edit(e,{venue:{kind:'internal',room_id:room,timezone:'Europe/Istanbul'},capacity:{nominal:2,maximum:2}}));
   assert.deepEqual((await read(e)).registrations.map(r=>r.id).sort(),registrations);
   const rm=(await db.query('select version from core.rooms where org_id=$1 and id=$2',[org,room])).rows[0];
   await fail('room_save_v1',{room_id:room,expected_version:Number(rm.version),name:'Synthetic room',capacity:1},'CAPACITY_FULL');
   const finite=await event({capacity:{nominal:1,maximum:1}}),c=await student(),d=await student();
   const race=await Promise.all([c,d].map(person_id=>call(f.owner,'event_register_v1',f.scope({event_id:finite,person_id}),key())));
   assert.equal(race.filter(x=>x.result.ok).length,1);assert.equal(race.find(x=>!x.result.ok).result.error.code,'CAPACITY_FULL');
   const stale=await api('event_registration_preview_v1',{event_id:e,person_id:c});
   await api('event_save_v1',await edit(e,{venue:{kind:'external',name:'Synthetic',address:'Synthetic',timezone:'Europe/Istanbul'},capacity:{kind:'unlimited'}}));
   await fail('event_register_v1',{event_id:e,person_id:c,preview:token(stale)},'PREVIEW_STALE');
   const outsider=await authUser('event-outsider');await must(outsider,'account_get_v1');
   const denied=await call(outsider,'event_get_v1',f.scope({event_id:e}),key());assert.equal(denied.result.ok,false);
   const cancelled=await api('event_cancel_preview_v1',{event_id:e,reason:'Synthetic cancellation'});await api('event_cancel_apply_v1',{preview:token(cancelled)});
   assert.equal((await read(e)).state,'cancelled');
  }finally{await db.end();}
 });
 test('P13 '+planName+' package eligibility is live while attendance and credits stay distinct',async()=>{
  const f=await fixture(planName),{db,org,api,student,fail,event,read}=f;
  try{
   // The renewed sale intentionally remains unpaid; test package use independently.
   await api('policy_publish_v1',{center_id:null,key:'debt_booking',value:{kind:'boolean',value:false},effective_at:new Date().toISOString(),mandatory:false});
   const p=await student();
   const discipline=(await must(f.owner,'discipline_save_v1',{org_id:org,name:'Synthetic event discipline',state:'active'},key())).primary_id;
   await api('center_discipline_set_v1',{discipline_id:discipline,state:'active'});
   for(const name of ['student_cancel_group','student_cancel_private'])await api('policy_publish_v1',{center_id:null,key:name,value:{kind:'cancellation',terms:{cutoff_minutes:0,before_cutoff:'release',after_cutoff:'release',no_show:'release'}},effective_at:new Date(Date.now()-1000).toISOString(),mandatory:false});
   await api('policy_publish_v1',{center_id:null,key:'reservation_window',value:{kind:'window',opens_minutes_before:10080,closes_minutes_before:0,manager_exception:false},effective_at:new Date(Date.now()-1000).toISOString(),mandatory:false});
   const creditTerms={name:'Synthetic lesson and event credit',kind:'credits',booking_mode:'flexible',credits:1,price_minor:'100',currency:'TRY',freeze:{enabled:true,extends_validity:true,max_days:10},refund:{method:'none'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson','event']}]};
   const product=(await api('product_publish_v1',{terms:creditTerms})).primary_id;
   const sell=async(person_id=p)=>{const v=await api('sale_preview_v1',{person_id,product_version_id:product,start_date:date(0),end_date:date(10)});assert.deepEqual(v.blockers,[]);return(await api('sale_apply_v1',{preview:token(v)})).primary_id;};
   const sale=await sell(),at=Date.parse(date(2)+'T10:00:00Z');
   const strict=await event({terms:{...f.terms,full_payment_required:true,package_usage:'eligibility_only',allowed_product_version_ids:[product]}});
   assert.equal((await api('event_registration_preview_v1',{event_id:strict,person_id:p,sale_id:sale})).blockers[0].code,'ENTITLEMENT_UNAVAILABLE');
   const debt=(await db.query('select id from core.debts where org_id=$1 and sale_id=$2',[org,sale])).rows[0].id;
   await api('collection_record_v1',{person_id:p,debt_ids:[debt],amount_minor:'100',currency:'TRY',occurred_at:new Date().toISOString(),payment:{method:'cash'}});
   assert.deepEqual((await api('event_registration_preview_v1',{event_id:strict,person_id:p,sale_id:sale})).blockers,[]);
   const e=await event({interval:{starts_at:new Date(at).toISOString(),ends_at:new Date(at+3600000).toISOString()},capacity:{kind:'unlimited'},terms:{...f.terms,package_usage:'eligibility_only',allowed_product_version_ids:[product]}});
   const accounts=async()=>(await db.query('select to_jsonb(a) account,private.credit_available($1,a.sale_id)::text available from core.entitlement_accounts a where org_id=$1 and person_id=$2 order by sale_id',[org,p])).rows;
   const baseline=await accounts(),k=key(),reg=await api('event_register_v1',{event_id:e,person_id:p,sale_id:sale},k);
   assert.equal((await api('event_register_v1',{event_id:e,person_id:p,sale_id:sale},k)).replayed,true);
   assert.deepEqual(await accounts(),baseline);
   for(const result of ['no_show','blocked','cancel']){
    const other=await student();await sell(other);
    const extra=await api('event_register_v1',{event_id:e,person_id:other});
    const entry=(await read(e)).registrations.find(x=>x.id===extra.primary_id);
    if(result==='cancel')await api('event_registration_cancel_v1',{registration_id:entry.id,expected_version:entry.version,reason:'Synthetic participant cancellation'});
    else await api('event_attendance_mark_v1',{registration_id:entry.id,expected_version:entry.version,result});
   }
   await fail('event_payment_prepare_v1',{event_id:e,person_id:p},'VALIDATION_FAILED');
   const row=async()=>(await read(e)).registrations.find(r=>r.id===reg.primary_id);
   assert.equal((await row()).package_eligible,true);
   const labelledRow=async(event_id=e, registrationId=reg.primary_id)=>(await api('event_get_v1',{
    event_id,include_management_labels:true
   })).registrations.find(item=>item.id===registrationId);
   assert.equal((await labelledRow()).package_name,creditTerms.name);
   assert.equal((await row()).package_name,undefined);
   const frozen=await api('freeze_preview_v1',{sale_id:sale,dates:{start_date:date(1),end_date:date(4)},reason:'Synthetic freeze'});assert.deepEqual(frozen.blockers,[]);const appliedFreeze=await api('freeze_apply_v1',{preview:token(frozen)});
   // Isolated fixture clock: the scheduled freeze and event have now started.
   await db.query("update core.freezes set starts_at=clock_timestamp()-interval '2 minutes',state='active' where org_id=$1 and id=$2",[org,appliedFreeze.primary_id]);
   await db.query("update core.events set starts_at=clock_timestamp()-interval '1 minute',ends_at=clock_timestamp()+interval '59 minutes' where org_id=$1 and id=$2",[org,e]);
   assert.equal((await row()).state,'active');assert.equal((await row()).package_eligible,false);
   const mark=async(extra={})=>({registration_id:reg.primary_id,expected_version:(await row()).version,result:'attended',...extra});
   await fail('event_attendance_mark_v1',await mark(),'ENTITLEMENT_UNAVAILABLE');
   await api('event_attendance_mark_v1',await mark({record_ineligible_attendance:true,reason:'Observed physical attendance, no free eligibility granted'}));
   assert.equal((await row()).attendance_result,'attended');assert.equal((await row()).package_eligible_at_attendance,false);
   const ended=await api('sale_terminate_preview_v1',{sale_id:sale,reason:'Synthetic termination'});await api('sale_terminate_apply_v1',{preview:token(ended)});
   await sell();assert.equal((await row()).package_eligible,true);assert.equal((await row()).package_eligible_at_attendance,false);
   assert.equal((await labelledRow()).package_name,creditTerms.name);
   const beforeClose=await accounts();await api('event_attendance_close_v1',{event_id:e,expected_version:(await read(e)).version});
   assert.deepEqual(await accounts(),beforeClose);
   await api('event_attendance_correct_v1',{registration_id:reg.primary_id,expected_version:(await row()).version,result:'attended',reason:'Explicit new eligibility review'});
   assert.equal((await row()).package_eligible_at_attendance,true);assert.deepEqual(await accounts(),beforeClose);
   assert.equal((await db.query('select count(*)::int n from core.entitlement_allocations a join core.event_registrations r on r.org_id=a.org_id and r.id=a.event_registration_id where r.org_id=$1 and r.event_id=$2',[org,e])).rows[0].n,0);
   assert.equal((await db.query('select count(*)::int n from core.entitlement_movements m join core.event_registrations r on r.org_id=m.org_id and r.id=m.event_registration_id where r.org_id=$1 and r.event_id=$2',[org,e])).rows[0].n,0);
   const raceEvent=await event({terms:{...f.terms,package_usage:'eligibility_only',allowed_product_version_ids:[product]}});
   const lesson=(await api('session_create_v1',{discipline_id:discipline,format:'group',interval:{starts_at:date(2)+'T10:00:00Z',ends_at:date(2)+'T11:00:00Z'},resources:[],assignments:[],capacity:{total:1}})).primary_id;
   const results=await Promise.all([call(f.owner,'event_register_v1',f.scope({event_id:raceEvent,person_id:p}),key()),call(f.owner,'reservation_create_v1',f.scope({session_id:lesson,person_id:p,mode:'flexible'}),key())]);
   assert.equal(results[1].result.ok,true,JSON.stringify(results[1].result));
   assert.equal(results[0].result.ok,true,JSON.stringify(results[0].result));
   const held=(await read(raceEvent)).registrations.find(r=>r.person_id===p);
   assert.equal(held.state,'active');assert.equal(held.package_eligible,true);
   assert.equal((await accounts()).reduce((n,a)=>n+Number(a.available),0),0);
   const alsoFree=await event({terms:{...f.terms,package_usage:'eligibility_only',allowed_product_version_ids:[product]}});
   assert.equal((await api('event_register_v1',{event_id:alsoFree,person_id:p})).outcome,'registered');
   const noPackage=await student();
   await fail('event_register_v1',{event_id:alsoFree,person_id:noPackage,sale_id:sale},'ENTITLEMENT_UNAVAILABLE');
   const secondTerms={...creditTerms,name:'Synthetic alternate package'};
   const secondProduct=(await api('product_publish_v1',{terms:secondTerms})).primary_id;
   const sellSecond=async person_id=>{
    const preview=await api('sale_preview_v1',{person_id,product_version_id:secondProduct,start_date:date(0),end_date:date(10)});
    assert.deepEqual(preview.blockers,[]);
    return (await api('sale_apply_v1',{preview:token(preview)})).primary_id;
   };
   const chooser=await student();
   await sell(chooser);
   const chosenSale=await sellSecond(chooser);
   const nextTerms={...f.terms,package_usage:'eligibility_only',allowed_product_version_ids:[product,secondProduct]};
   const practiceFor=hours=>{
    const starts=Date.now()+3*86400000+hours*3600000;
    return event({terms:nextTerms,interval:{starts_at:new Date(starts).toISOString(),ends_at:new Date(starts+3600000).toISOString()}});
   };
   const chosenEvent=await practiceFor(0);
   const chosen=await api('event_register_v1',{event_id:chosenEvent,person_id:chooser,sale_id:chosenSale});
   assert.equal((await labelledRow(chosenEvent,chosen.primary_id)).package_name,secondTerms.name);
   const autoEvent=await practiceFor(2);
   const ambiguous=await api('event_register_v1',{event_id:autoEvent,person_id:chooser});
   assert.equal((await labelledRow(autoEvent,ambiguous.primary_id)).package_name,undefined);
   const single=await student();
   await sellSecond(single);
   const automatic=await api('event_register_v1',{event_id:autoEvent,person_id:single});
   assert.equal((await labelledRow(autoEvent,automatic.primary_id)).package_name,secondTerms.name);
   // A paid practice is free for current allowed-package holders and charges others its fee.
   // Fixed later slots keep the instructor clear of the date(2) 10:00Z event whatever the run time.
   const fixedSlot=h=>({starts_at:date(6)+'T'+h+':00:00Z',ends_at:date(6)+'T'+String(Number(h)+1).padStart(2,'0')+':00:00Z'});
   const paidPractice=await event({interval:fixedSlot('08'),capacity:{nominal:5,maximum:5},terms:{...f.terms,fee_minor:'200',package_usage:'eligibility_only',allowed_product_version_ids:[product]}});
   const holder=await student(),holderSale=await sell(holder),walkIn=await student(),prepared=await student();
   const holderCredit=async()=>(await db.query('select private.credit_available($1,$2)::text n',[org,holderSale])).rows[0].n;
   const creditBefore=await holderCredit();
   const free=await api('event_register_v1',{event_id:paidPractice,person_id:holder});
   const charged=await api('event_register_v1',{event_id:paidPractice,person_id:walkIn});
   assert.equal(free.outcome,'registered');assert.equal(charged.outcome,'registered');
   const paidRows=(await db.query("select person_id,amount_minor::text amount,terms_snapshot->>'package_usage' usage,package_sale_id from core.event_registrations where org_id=$1 and event_id=$2",[org,paidPractice])).rows;
   const holderRow=paidRows.find(x=>x.person_id===holder),walkInRow=paidRows.find(x=>x.person_id===walkIn);
   assert.equal(holderRow.amount,'0');assert.equal(holderRow.usage,'eligibility_only');assert.equal(holderRow.package_sale_id,holderSale);
   assert.equal(walkInRow.amount,'200');assert.equal(walkInRow.usage,null);assert.equal(walkInRow.package_sale_id,null);
   const eventDebts=(await db.query('select d.person_id,d.amount_minor::text amount from core.debts d join core.event_registrations r on r.org_id=d.org_id and r.id=d.event_registration_id where r.org_id=$1 and r.event_id=$2',[org,paidPractice])).rows;
   assert.deepEqual(eventDebts,[{person_id:walkIn,amount:'200'}]);
   assert.equal(await holderCredit(),creditBefore);
   assert.equal((await read(paidPractice)).registrations.find(x=>x.person_id===holder).package_eligible,true);
   await fail('event_register_v1',{event_id:paidPractice,person_id:prepared,sale_id:holderSale},'ENTITLEMENT_UNAVAILABLE');
   // With full payment required, a person without an allowed package prepares the fee payment.
   const fullPaid=await event({interval:fixedSlot('10'),capacity:{nominal:5,maximum:5},terms:{...f.terms,fee_minor:'200',full_payment_required:true,package_usage:'eligibility_only',allowed_product_version_ids:[product]}});
   const preparation=await api('event_payment_prepare_v1',{event_id:fullPaid,person_id:prepared});
   assert.ok(preparation.id??preparation.primary_id);
   const zeroFee=await event({interval:fixedSlot('12'),terms:{...f.terms,package_usage:'eligibility_only',allowed_product_version_ids:[product]}});
   await fail('event_payment_prepare_v1',{event_id:zeroFee,person_id:prepared},'VALIDATION_FAILED');
   await fail('event_register_v1',{event_id:zeroFee,person_id:prepared},'ENTITLEMENT_UNAVAILABLE');
   await db.query("update core.saas_plan_versions set name='starter' where id=$1",[f.plan]);
   await fail('event_save_v1',f.input(),'PLAN_FEATURE_UNAVAILABLE');
  }finally{await db.end();}
 });
}

test('W1-BE-38 member discovers and accepts documents before a manager registers them',async t=>{
 const f=await fixture('pro');
 t.after(()=>f.db.end());
 const {db,org,center,api,event,scope,fail}=f;
 const linkStudent=async label=>{
  const user=await authUser(label),person=await f.student(),account=await must(user,'account_get_v1');
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,account.id,person]);
  return {user,person};
 };
 const member=await linkStudent('event-document-member'),other=await linkStudent('event-document-unrelated');
 const self=(op,body={},who=member)=>must(who.user,op,scope(body),key());
 const read=async who=>(await self('member_document_contexts_get_v1',{page:{}},who)).items;
 const product=(await api('product_publish_v1',{terms:{
  name:'Synthetic event document package',kind:'credits',booking_mode:'flexible',credits:3,price_minor:'0',currency:'TRY',
  freeze:{enabled:false,extends_validity:false},refund:{method:'none'},
  scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson','event']}]
 }})).primary_id;
 const sale=(await api('sale_apply_v1',{preview:token(await api('sale_preview_v1',{
  person_id:member.person,product_version_id:product,start_date:date(0),end_date:date(10)
 }))})).primary_id;
 const eventId=await event({terms:{...f.terms,package_usage:'eligibility_only',allowed_product_version_ids:[product]}});
 const freeEvent=await event();
 const draft=(await api('event_save_v1',f.input())).primary_id;
 const publish=async(label,requirements)=>(await api('document_version_publish_v1',{
  digital_content:{name:label,language:'tr',template_id:label,template_version:'1',text:'Synthetic event document acceptance.'},
  version_label:'v1',scope:{kind:'center',center_id:center},requirements
 })).primary_id;
 const scopedRequirement=scope=>({gate:'event_registration',scope:{center_ids:[center],...scope},renewed_acceptance:true});
 const version=await publish('event-package-doc',[scopedRequirement({event_ids:[eventId],product_version_ids:[product]})]);
 await publish('event-no-package-doc',[scopedRequirement({event_ids:[freeEvent,draft]})]);
 const request={event_id:eventId,person_id:member.person,sale_id:sale};
 assert.deepEqual(await read(member),[]);
 const preview=await api('event_registration_preview_v1',request);
 assert.deepEqual(preview.blockers,[]);
 await fail('event_register_v1',{...request,preview:token(preview)},'DOCUMENT_REQUIRED');
 const noPackage=await api('event_registration_preview_v1',{event_id:freeEvent,person_id:member.person});
 const draftAttempt=await call(f.owner,'event_registration_preview_v1',scope({event_id:draft,person_id:member.person}),key());
 if(draftAttempt.result.ok)assert(draftAttempt.result.data.blockers.length>0);
 const expired=await api('event_registration_preview_v1',request);
 await db.query("update private.preview_payloads set expires_at=now()-interval '1 second' where preview_id=$1",[expired.id]);
 const items=await read(member);
 const row=items.find(x=>x.context.event_registration_preview_id===preview.id);
 const context={gate:'event_registration',subject:{type:'events',id:eventId},product_version_id:product,event_registration_preview_id:preview.id};
 assert.deepEqual(row?.context,context);
 assert.equal(row.requirements.find(x=>x.version_id===version)?.accepted,false);
 assert.deepEqual(items.find(x=>x.context.event_registration_preview_id===noPackage.id)?.context,{
  gate:'event_registration',subject:{type:'events',id:freeEvent},event_registration_preview_id:noPackage.id
 });
 assert(!items.some(x=>x.context.subject.id===draft||x.context.event_registration_preview_id===expired.id));
 assert(!JSON.stringify(items).includes(preview.token));
 assert.deepEqual(await read(other),[]);
 const denyRead=async(ctx,who=member)=>{
  const {result}=await call(who.user,'document_requirements_get_v1',scope({context:ctx}),key());
  assert.equal(result.error?.code,'NOT_FOUND');
 };
 await denyRead(context,other);
 const bareEvent=id=>({gate:'event_registration',subject:{type:'events',id}});
 await denyRead(bareEvent(draft));
 await denyRead({...bareEvent(eventId),product_version_id:product});
 assert((await self('document_requirements_get_v1',{context:bareEvent(freeEvent)})).length>0);
 await fail('event_register_v1',{event_id:freeEvent,person_id:member.person,preview:token(noPackage)},'DOCUMENT_REQUIRED');
 await denyRead({...context,product_version_id:key()});
 await denyRead({...context,event_registration_preview_id:expired.id});
 const file=row.requirements.find(x=>x.version_id===version).file.id;
 const details=await self('document_requirements_get_v1',{context,content_file_id:file});
 const accept={context,rendered_document_id:details.find(x=>x.version_id===version).rendered_document.id};
 await fail('document_accept_v1',{...accept,context:{...context,on_behalf_of_person_id:member.person}},'FORBIDDEN');
 await self('document_accept_v1',accept);
 assert((await self('document_requirements_get_v1',{context})).find(x=>x.version_id===version).accepted);
 const registration=await api('event_register_v1',{...request,preview:token(preview)});
 assert.equal(registration.outcome,'registered');
 const memberView=await self('event_get_v1',{event_id:eventId,include_management_labels:true});
 const ownRow=memberView.registrations.find(item=>item.id===registration.primary_id);
 assert.equal(ownRow.package_name,undefined);
 assert(!(await read(member)).some(x=>x.context.event_registration_preview_id===preview.id));
 await denyRead(context);
 await denyRead({gate:'event_registration',subject:{type:'event_registrations',id:registration.primary_id},product_version_id:product});
});
test('Event duties respect active leave, and a new leave lists the events it touches',async()=>{
 const f=await fixture('pro'),{db,center,api,fail,input,read,edit}=f;
 try{
  const operation='availability_exception_save_v1',teacher=(await api('person_create_v1',{display_name:'Synthetic teacher',contacts:[]})).primary_id;
  await api('student_activate_v1',{person_id:teacher});
  const resource={kind:'person',id:teacher},assignments=[{person_id:teacher,duty:'instructor',fee_minor:'0',currency:'TRY'}];
  const impact=async(interval,target=resource)=>(await api('management_state_get_v1',{operation,selector:{operation,key:{resource:target,impact_interval:interval}}})).availability_impact;
  const close=async(interval,target=resource,extra={})=>api(operation,{resource:target,interval,reason:'Synthetic leave',expected_version:(await impact(interval,target)).center_version,...extra});
  // Leave first: neither duty may be given to the person until the leave is lifted.
  const early=input({assignments}),leave=await close(early.interval);
  await fail('event_save_v1',early,'RESOURCE_CONFLICT');
  await fail('event_save_v1',{...early,assignments:[{...assignments[0],duty:'assistant'}]},'RESOURCE_CONFLICT');
  await api(operation,{resource,action:'cancel',expected_version:leave.version,reason:'Synthetic return',exception_id:leave.primary_id});
  await api('event_save_v1',early);
  // Event first: the preview names it, a stale preview is refused and the leave keeps the event.
  const late=input({assignments,name:'Synthetic workshop'}),empty=await impact(late.interval);
  assert.deepEqual(empty.events,[]);assert.equal(empty.events_total,0);
  const id=(await api('event_save_v1',late)).primary_id,seen=await impact(late.interval),view=await read(id);
  assert.equal(seen.total,0);assert.equal(seen.events_total,1);
  assert.equal(seen.events.length,1);
  const [row]=seen.events;
  assert.deepEqual({...row,starts_at:Date.parse(row.starts_at),ends_at:Date.parse(row.ends_at)},{event_id:id,name:'Synthetic workshop',state:'draft',version:view.version,starts_at:Date.parse(late.interval.starts_at),ends_at:Date.parse(late.interval.ends_at)});
  await fail(operation,{resource,interval:late.interval,reason:'Synthetic leave',expected_version:empty.center_version,impact_proof:empty.proof},'PREVIEW_STALE');
  await close(late.interval,resource,{impact_proof:seen.proof});
  assert.equal((await read(id)).state,'draft');
  // An untouched duty and time stay editable; moving the event inside the leave does not.
  await api('event_save_v1',await edit(id,{name:'Synthetic workshop renamed'}));
  const from=Date.parse(late.interval.starts_at);
  await fail('event_save_v1',await edit(id,{interval:{starts_at:new Date(from+60000).toISOString(),ends_at:late.interval.ends_at}}),'RESOURCE_CONFLICT');
  // A closed room takes no new event; one already there stays editable until its time or room changes.
  const closed=(await api('room_save_v1',{name:'Synthetic closed room',capacity:2})).primary_id,room={kind:'room',id:closed};
  const venue={kind:'internal',room_id:closed,timezone:'Europe/Istanbul'},held=input({venue}),heldId=(await api('event_save_v1',held)).primary_id;
  await close(held.interval,room);
  await api('event_save_v1',await edit(heldId,{name:'Synthetic room event renamed'}));
  const heldFrom=Date.parse(held.interval.starts_at);
  await fail('event_save_v1',await edit(heldId,{interval:{starts_at:new Date(heldFrom+60000).toISOString(),ends_at:held.interval.ends_at}}),'RESOURCE_CONFLICT');
  const blocked=input({venue}),closure=await close(blocked.interval,room);
  await fail('event_save_v1',blocked,'RESOURCE_CONFLICT');
  const {venue:outside}=input(),moved=(await api('event_save_v1',{...blocked,venue:outside})).primary_id;
  await fail('event_save_v1',await edit(moved,{venue}),'RESOURCE_CONFLICT');
  await api(operation,{resource:room,action:'cancel',expected_version:closure.version,reason:'Synthetic reopening',exception_id:closure.primary_id});
  await api('event_save_v1',await edit(moved,{venue}));
  // A center holiday closes lessons only.
  const holiday=input({assignments}),centre={kind:'center',id:center};
  await close(holiday.interval,centre);
  await api('event_save_v1',holiday);
  assert.equal((await impact(holiday.interval,centre)).events_total,0);
 }finally{await db.end();}
});
