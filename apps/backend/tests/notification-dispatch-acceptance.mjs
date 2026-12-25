import test from 'node:test';import assert from 'node:assert/strict';
import {authUser,call,context,must} from './api-client.mjs';import {newUuidV7 as key} from '../scripts/uuid.mjs';
import {preparationFixture} from './starter-preparation-fixture.mjs';import {timedFetch} from './request-diagnostics.mjs';

test('XREQ-104 one row per cancelled or changed lesson and event tells who was reached and sends again only what did not arrive',async t=>{
 const f=await preparationFixture({schedule:true}),{db,rows,org,center,room,discipline,person,api,owner}=f;t.after(()=>db.end());const {env}=context();
 await db.query("update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F26','F27','F28','F33','F06','F19','F16','F17','F24','F25']) x) where id=$1",[f.plan]);
 const secret=(await rows("select vault.create_secret('synthetic-dispatch-provider-key') id"))[0].id;
 await db.query('insert into private.invitation_sender_config(org_id,enabled,transactional_enabled,from_email,app_origin,resend_secret_id) values($1,true,true,$2,$3,$4)',[org,'sender@ftksaas.invalid','https://dispatch.ftksaas.invalid',secret]);
 const worker=async(request,aux)=>{
  const response=await timedFetch('dispatch.worker',env.API_URL+'/rest/v1/rpc/outbox_deliver_v1',{method:'POST',headers:{authorization:'Bearer '+env.SERVICE_ROLE_KEY,apikey:env.SERVICE_ROLE_KEY,'content-type':'application/json','Content-Profile':'api_v1'},body:JSON.stringify({p_request:request,p_actor_auth_id:null,p_session_id:null,p_ids:[],p_aux:aux})});
  const body=await response.json();assert.equal(response.ok,true,JSON.stringify(body));return body;
 };
 const claim=async()=>(await worker({request_id:key()},{invitation_phase:'claim'}))._internal_email;
 const policy=(name,rule)=>api('policy_publish_v1',{center_id:null,key:name,value:rule,effective_at:new Date(Date.now()-1000).toISOString(),mandatory:false});
 await policy('reservation_window',{kind:'window',opens_minutes_before:20000,closes_minutes_before:0,manager_exception:false});
 await policy('student_cancel_group',{kind:'cancellation',terms:{cutoff_minutes:0,before_cutoff:'release',after_cutoff:'release',no_show:'release'}});
 await policy('negative_upper',{kind:'integer',value:10});
 await api('instructor_agreement_publish_v1',{person_id:person,format:'group',discipline_id:discipline,valid:{starts_at:'2020-01-01T00:00:00Z',ends_at:'2030-01-01T00:00:00Z'},terms:{model:'session_fixed',currency:'TRY',room_fee:{kind:'free',order:'before_instructor_share'},components:[{kind:'session_fixed',amount_minor:'9000'}]},reason:'Synthetic agreement'});
 const product=(await api('product_publish_v1',{terms:{name:'Synthetic lessons',kind:'credits',booking_mode:'flexible',credits:8,price_minor:'800',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'credit_ratio'},quota:null,scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:discipline,usage_targets:['lesson']}]}})).primary_id;
 const names=['delivered','rejected','temporary','suppressed','complained','quiet','unlinked'];
 const members=Object.fromEntries(await Promise.all(names.map(async name=>{
  const person_id=(await api('person_create_v1',{display_name:'Synthetic '+name,contacts:[]})).primary_id,member={person_id};await api('student_activate_v1',{person_id});
  if(name!=='unlinked'){
   const user=await authUser('dispatch-'+name),{id}=await must(user,'account_get_v1');Object.assign(member,user,{account:id});
   await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,id,person_id]);
   if(name!=='quiet'){const {email_preference}=await must(user,'notifications_list_v1',{org_id:org,page:{},unread_only:false});await must(user,'notification_preferences_set_v1',{org_id:org,channel:'email',purpose:'transactional',enabled:true,expected_version:email_preference.version},key());}
  }
  const sale=await api('sale_preview_v1',{person_id,product_version_id:product,start_date:f.day(0),end_date:f.day(60)});member.sale=(await api('sale_apply_v1',{preview:{id:sale.id,token:sale.token}})).primary_id;
  await api('collection_record_v1',{person_id,amount_minor:'800',currency:'TRY',occurred_at:new Date().toISOString(),payment:{method:'cash'}});
  return [name,member];
 })));
 const everyone=Object.values(members),manager=await authUser('dispatch-manager'),reader=await authUser('dispatch-reception');
 for(const [user,assign] of [[manager,p=>api('center_manager_assign_v1',{person_id:p})],[reader,p=>api('role_assign_v1',{person_id:p,role:'staff',scope:{center_id:center}})]]){
  const {id}=await must(user,'account_get_v1'),person_id=(await api('person_create_v1',{display_name:'Synthetic staff',contacts:[]})).primary_id;
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,id,person_id]);await assign(person_id);
 }
 const lesson=async(day,hour)=>(await api('session_create_v1',{discipline_id:discipline,format:'group',interval:{starts_at:f.day(day)+`T${hour}:00:00Z`,ends_at:f.day(day)+`T${hour}:45:00Z`},resources:[{kind:'room',id:room}],assignments:[{person_id:person,duty:'instructor'}],capacity:{total:10}})).primary_id;
 const book=(session_id,people)=>Promise.all(people.map(x=>api('reservation_create_v1',{person_id:x.person_id,session_id,source_sale_id:x.sale,mode:'flexible'})));
 const directory=async(extra={},user=manager)=>api('tracking_directory_get_v1',{kind:'notification_dispatch',...extra,page:{limit:50}},user);
 const row=async(id,user)=>{const found=(await directory({},user)).items.filter(x=>x.subject?.id===id);assert.equal(found.length,1,'one row per lesson or event');return found[0];};
 const apply=async(op,p)=>{const x=p.preview??p;return api(op,{preview:{id:x.id,token:x.token}});};

 const cancelled=await lesson(4,'09');await book(cancelled,everyone);
 // Mail about sales, payments and bookings is not part of this test.
 await db.query("update core.outbox_jobs o set state='cancelled' from private.transactional_email_jobs j where j.job_id=o.id and o.org_id=$1 and o.state in ('pending','retry_wait')",[org]);
 const removal=await apply('session_cancel_apply_v1',await api('session_cancel_preview_v1',{session_id:cancelled,reason:'Synthetic cancellation reason'}));
 const counts=x=>{const {state,recipient_count:recipients,in_app_count:in_app,email_delivered_count:delivered,email_pending_count:pending,email_failed_count:failed,email_off_count:off,email_unavailable_count:unavailable,retryable_count:retryable}=x;return {state,recipients,in_app,delivered,pending,failed,off,unavailable,retryable};};
 let item=await row(cancelled);
 assert.equal(item.kind,'notification_dispatch');assert.equal(item.operation,'session_cancel_apply_v1');assert.equal(item.reason,'Synthetic cancellation reason');
 assert.deepEqual(counts(item.notification_dispatch),{state:'running',recipients:7,in_app:7,delivered:0,pending:5,failed:0,off:2,unavailable:0,retryable:0});
 assert.deepEqual([item.state,item.progress_count,item.total_count,item.can_retry],['running',2,7,false]);

 // The provider's answers decide who was reached and why somebody was not.
 const byPerson=async subject=>Object.fromEntries((await rows('select n.recipient_person_id person,j.job_id id from core.notifications n join core.outbox_jobs o on o.notification_id=n.id join private.transactional_email_jobs j on j.job_id=o.id where n.org_id=$1 and n.subject_id=$2 order by o.created_at',[org,subject])).map(x=>[x.person,x.id]));
 const provider=async(outcomes)=>{
  const jobs=await byPerson(cancelled),mail={};for(let c;(c=await claim());){if(!Object.values(jobs).includes(c.job_id)){await worker(c,{email_phase:'finish',retryable:false});continue;}mail[c.job_id]=c;}
  for(const [name,event] of Object.entries(outcomes)){
   const c=mail[jobs[members[name].person_id]];assert(c,name+' has a message to send');assert.equal((await worker(c,{email_phase:'authorize'})).authorized,true);assert.match(c.payload.subject,/Ders iptali/);
   const provider_reference=key();await worker(c,{email_phase:'finish',provider_reference});
   if(event)await worker({event_id:'msg_'+key().replaceAll('-',''),provider_reference,occurred_at:new Date().toISOString(),payload_hash:'b'.repeat(64),...event},{email_event:true});
  }
  return Object.keys(mail).length;
 };
 assert.equal(await provider({delivered:{kind:'delivered'},rejected:{kind:'bounced',cause:'permanent'},temporary:{kind:'bounced',cause:'transient'},suppressed:{kind:'failed',cause:'suppressed'},complained:{kind:'complained'}}),5);
 item=await row(cancelled);assert.deepEqual(counts(item.notification_dispatch),{state:'partial',recipients:7,in_app:7,delivered:1,pending:0,failed:4,off:2,unavailable:0,retryable:3});
 const failures=x=>x.notification_dispatch.failed_recipients.map(y=>[y.display_name,y.reason,y.retryable]).sort();
 assert.deepEqual(failures(item),[['dispatch-complained','EMAIL_COMPLAINED',false],['dispatch-rejected','EMAIL_ADDRESS_REJECTED',true],['dispatch-suppressed','EMAIL_ADDRESS_SUPPRESSED',true],['dispatch-temporary','EMAIL_TEMPORARILY_REJECTED',true]]);
 assert.equal(item.can_retry,true);assert(!JSON.stringify(item).includes('@'));
 const listed=await directory();assert.equal(listed.summary.needs_attention.notification_dispatches,1);assert.equal(listed.summary.cards.attention,1);
 assert.deepEqual((await api('tracking_directory_get_v1',{kind:'tracked',card:'attention',page:{}},manager)).items.map(x=>x.id),[item.id]);

 // The audit row of the cancellation tells the same.
 const record=async(action,extra={})=>(await api('audit_list_v1',{page:{limit:200},...extra},manager)).items.filter(x=>x.action===action);
 const [audited]=await record('session_cancel_apply_v1');assert.equal(audited.operation_id,removal.operation_id);assert.equal(audited.id,item.audit_event_id);
 assert.deepEqual(audited.tracking_items,[{kind:'notification_dispatch',id:item.id}]);assert.deepEqual(audited.notification_dispatch,item.notification_dispatch);
 // Only a command that told someone builds a summary, and row details reuse their plans.
 await db.query('begin');
 try{
  await db.query("set local track_functions='all'");
  const links=await rows("select e.operation_id,private.audit_tracking_link($1,$2,e.id,e.action,null,true,true)->'notification_dispatch' sent from core.audit_events e where e.org_id=$1",[org,center]);
  const told=links.filter(x=>x.sent);assert(links.length>10);assert.deepEqual(told.map(x=>x.operation_id),[audited.operation_id]);
  assert.equal((await rows("select calls::int from pg_stat_xact_user_functions where schemaname='private' and funcname='notification_dispatch_total'"))[0].calls,told.length);
 }finally{await db.query('rollback');}
 const settings=await rows("select p.proname,l.lanname,'plan_cache_mode=auto'=any(p.proconfig) reused from pg_proc p join pg_language l on l.oid=p.prolang where p.pronamespace='private'::regnamespace and p.proname=any($1) order by 1",[['audit_command_reason','audit_detail_changes','audit_listed_details','audit_recorded_reason','audit_request_reason','audit_subject_context','audit_subject_label','audit_subject_scope','audit_tracking_link']]);
 assert.equal(settings.length,9);assert.deepEqual(settings.filter(x=>x.lanname!=='plpgsql'),[]);
 assert.deepEqual(settings.filter(x=>!x.reused).map(x=>x.proname),['audit_command_reason','audit_request_reason'],'these two run inside audit_recorded_reason');

 const notices=async()=>(await rows('select count(*)::int n from core.notifications where org_id=$1 and subject_id=$2',[org,cancelled]))[0].n,before=await notices();
 // Only a center manager sends again, and only to those who were not reached.
 const retry=(user,dispatch_id=item.id,k=key())=>call(user,'notification_dispatch_retry_v1',{org_id:org,center_id:center,dispatch_id},k);
 assert.equal((await retry(reader)).result.error.code,'FORBIDDEN');assert.equal((await retry(members.rejected)).result.error.code,'FORBIDDEN');assert.equal((await retry(manager,key())).result.error.code,'NOT_FOUND');
 const once=key(),sent=await retry(manager,item.id,once);assert.equal(sent.result.ok,true,JSON.stringify(sent.result));assert.deepEqual([sent.result.data.dispatch_id,sent.result.data.queued_count],[item.id,3]);
 const replay=await retry(manager,item.id,once);assert.equal(replay.result.data.operation_id,sent.result.data.operation_id);
 const twice=await retry(manager);assert.equal(twice.result.data.queued_count,0);
 item=await row(cancelled);assert.deepEqual(counts(item.notification_dispatch),{state:'running',recipients:7,in_app:7,delivered:1,pending:3,failed:1,off:2,unavailable:0,retryable:0});assert.equal(item.can_retry,false);
 assert.equal(await notices(),before,'nobody receives a second in-app notification');
 assert.equal(await provider({rejected:{kind:'delivered'},temporary:{kind:'delivered'},suppressed:{kind:'delivered'}}),3);
 item=await row(cancelled);assert.deepEqual(counts(item.notification_dispatch),{state:'partial',recipients:7,in_app:7,delivered:4,pending:0,failed:1,off:2,unavailable:0,retryable:0});
 const again=await record('notification_dispatch_retry_v1');assert.equal(again.length,2);assert.deepEqual(again[0].tracking_items,[{kind:'notification_dispatch',id:item.id}]);assert.deepEqual(again[0].notification_dispatch,item.notification_dispatch);
 assert.deepEqual(again.map(x=>x.diff.changes.find(c=>c.field==='emails_queued').new_value),[3,0]);

 // A changed lesson and a cancelled event are one row each; members of the event are told now.
 const moved=await lesson(5,'09');await book(moved,[members.delivered,members.quiet]);
 const change=await api('session_change_preview_v1',{session_id:moved,scope:'single',patch:{interval:{starts_at:f.day(5)+'T11:00:00Z',ends_at:f.day(5)+'T11:45:00Z'}},reason:'Synthetic move reason'});await apply('session_change_apply_v1',change);
 let other=await row(moved);assert.deepEqual([other.operation,other.reason,other.notification_dispatch.kind],['session_change_apply_v1','Synthetic move reason','session_changed']);assert.deepEqual(counts(other.notification_dispatch),{state:'running',recipients:2,in_app:2,delivered:0,pending:1,failed:0,off:1,unavailable:0,retryable:0});
 const at=Date.now()+6*86400000,event=(await api('event_save_v1',{name:'Synthetic workshop',interval:{starts_at:new Date(at).toISOString(),ends_at:new Date(at+3600000).toISOString()},timezone:'UTC',venue:{kind:'external',name:'Synthetic venue',address:'Synthetic',timezone:'UTC'},capacity:{nominal:10,maximum:10},
  terms:{fee_minor:'0',currency:'TRY',full_payment_required:false,allowed_product_version_ids:[],cancellation:{before_cutoff:'release',after_cutoff:'consume',no_show:'consume'},refund:{method:'none'}},discipline_ids:[],assignments:[{person_id:person,duty:'instructor',fee_minor:'0',currency:'TRY'}]})).primary_id;
 await api('event_publish_v1',{event_id:event,published:true});
 for(const x of [members.delivered,members.quiet,members.unlinked,members.temporary])await api('event_register_v1',{event_id:event,person_id:x.person_id});
 const left=(await rows('select id,version from core.event_registrations where org_id=$1 and event_id=$2 and person_id=$3',[org,event,members.temporary.person_id]))[0];await api('event_registration_cancel_v1',{registration_id:left.id,expected_version:Number(left.version),reason:'Synthetic withdrawal'});
 await apply('event_cancel_apply_v1',await api('event_cancel_preview_v1',{event_id:event,reason:'Synthetic event reason'}));
 other=await row(event);assert.deepEqual([other.operation,other.reason,other.subject.type,other.subject_title,other.notification_dispatch.kind],['event_cancel_apply_v1','Synthetic event reason','events','Synthetic workshop','event_cancelled']);
 assert.deepEqual(counts(other.notification_dispatch),{state:'running',recipients:3,in_app:3,delivered:0,pending:1,failed:0,off:2,unavailable:0,retryable:0});
 const [closed]=await record('event_cancel_apply_v1');assert.equal(closed.reason,'Synthetic event reason');assert.deepEqual(closed.notification_dispatch,other.notification_dispatch);assert.equal(closed.effects.members_notified,3);
 const inbox=await must(members.delivered,'notifications_list_v1',{org_id:org,page:{limit:50},unread_only:false}),told=inbox.items.find(x=>x.payload.subject.id===event);assert.equal(told?.kind,'event_cancelled_by_center','the participant is told in the application');
 const message=await claim(),jobs=[message];for(let c;(c=await claim());)jobs.push(c);
 const eventJob=(await byPerson(event))[members.delivered.person_id],letter=jobs.find(x=>x.job_id===eventJob);assert.match(letter.payload.subject,/Etkinlik iptali/);
 for(const c of jobs)await worker(c,{email_phase:'finish',retryable:false});
 other=await row(event);assert.deepEqual(failures(other),[['dispatch-delivered','EMAIL_REJECTED',true]]);assert.equal(other.notification_dispatch.state,'failed','no message arrived');

 // Search, period and paging count the same rows; a single recipient's notice is never one.
 const all=await directory();assert.equal(all.total_count,3);assert.equal(all.summary.total,3);assert.deepEqual((await directory({query:'Synthetic workshop'})).items.map(x=>x.id),[other.id]);
 assert.deepEqual((await directory({interval:{starts_at:'2020-01-01T00:00:00Z',ends_at:'2020-01-02T00:00:00Z'}})).items,[]);
 const first=await api('tracking_directory_get_v1',{kind:'notification_dispatch',page:{limit:2}},manager),second=await api('tracking_directory_get_v1',{kind:'notification_dispatch',page:{limit:2,cursor:first.next_cursor}},manager);
 assert.deepEqual([...first.items,...second.items].map(x=>x.id),all.items.map(x=>x.id));assert.equal(second.next_cursor,null);
 assert.deepEqual((await directory({},reader)).items,[],'staff who do not manage the center get no member names');
});
