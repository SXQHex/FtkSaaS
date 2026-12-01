import assert from 'node:assert/strict';
import {connect} from '../scripts/db.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';
import {competingTransactions} from './competing-transactions.mjs';

export async function attendanceLockAcceptance(t,fixture) {
 const {db,org,center,owner,platform,mut,student,instructor,outsider,linked,discipline,publish,makeSession,fixturePastSession,get,token}=fixture;
 const a=await connect(),b=await connect();
 t.after(async()=>{await a.end();await b.end();});
 for(const client of [a,b]){
  await client.query('set role service_role');
  await client.query("set request.jwt.claim.role='service_role'");
 }
 const overlap=competingTransactions.bind(null,db,a,b);
 const request=body=>({client_api_version:1,request_id:key(),operation_key:key(),org_id:org,center_id:center,...body});
 const read=sid=>({client_api_version:1,request_id:key(),org_id:org,center_id:center,session_id:sid});
 const rpc=async(client,op,r,actor=owner,ids=Array.from({length:400},key))=>(await client.query(
  `select api_v1.${op}($1,$2,$3,$4,$5) result`,[r,actor.id,actor.session_id,ids,{verified_aal:'aal1'}])).rows[0].result;
 const ok=r=>{assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
 const one=async(sql,args)=>(await db.query(sql,args)).rows[0];
 const peer=await linked('attendance-lock-peer');
 await publish('negative_default',{kind:'integer',value:1});
 await publish('negative_upper',{kind:'integer',value:1});
 async function sale(p,credits,price='0'){
  const product=await mut('product_publish_v1',{terms:{name:'Starter lesson · attendance',kind:'credits',booking_mode:'flexible',credits,price_minor:price,
   currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},
   scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:discipline,usage_targets:['lesson']}]}});
  const preview=await mut('sale_preview_v1',{person_id:p,product_version_id:product.primary_id,start_date:new Date(Date.now()-30*86400000).toISOString().slice(0,10),
   end_date:new Date(Date.now()+60*86400000).toISOString().slice(0,10)});
  return (await mut('sale_apply_v1',{preview:token(preview)})).primary_id;
 }
 const firstSale=await sale(student.p,24),secondSale=await sale(peer.p,24);
 const first=[student.p,firstSale],second=[peer.p,secondSale];
 const booking=(sid,[pid,saleId])=>({session_id:sid,mode:'flexible',person_id:pid,...(saleId?{source_sale_id:saleId}:{})});
 async function lesson(roster,{draft,past=false}={}){
  const sid=(await makeSession()).primary_id;
  for(const target of roster)await mut('reservation_create_v1',booking(sid,target));
  if(past)await fixturePastSession(sid);
  let view=await get(sid);
  if(draft){
   const entries=view.entries.map(e=>mark(e,draft));
   await mut('attendance_mark_v1',{session_id:sid,expected_version:view.session_version,entries});
   view=await get(sid);
  }
  return view;
 }
 const mark=(row,result='attended')=>({reservation_id:row.reservation_id,expected_version:row.version,result});
 const close=view=>request({session_id:view.session_id,expected_version:view.session_version});
 const start=view=>request({session_id:view.session_id,expected_version:view.session_version,actual_started_at:new Date(Date.now()-1000).toISOString(),reason:'Synthetic lesson start'});
 const batch=view=>request({session_id:view.session_id,expected_version:view.session_version,entries:view.entries.map(e=>mark(e)).reverse()});

 await t.test('session, reservation and policy reads share organization readers and retain live access fences',async()=>{
  const view=await lesson([first]);
  const scope={client_api_version:1,request_id:key(),org_id:org,center_id:center};
  const reads=[
   ['session_get_v1',read(view.session_id)],
   ['reservation_list_v1',{...read(view.session_id),page:{limit:1}}],
   ['policies_get_v1',{...scope,keys:['negative_default']}],
  ];
  for(const [op,body] of reads){
   const pair=await overlap(c=>rpc(c,'people_list_v1',{...scope,page:{limit:1}}),c=>rpc(c,op,body));
   pair.forEach(ok);
   assert.equal((await rpc(b,op,body,outsider)).error?.code,'NOT_FOUND');
  }
  const manager=await linked('session-read-revocation');
  await mut('center_manager_assign_v1',{person_id:manager.p});
  const link=await one('select id,version from core.account_links where org_id=$1 and account_id=$2',[org,manager.a.id]);
  ok(await rpc(a,'session_get_v1',read(view.session_id),manager.u));
  const [revoked,denied]=await overlap(c=>rpc(c,'account_link_remove_v1',request({
   link_id:link.id,expected_version:Number(link.version),reason:'Synthetic read fence',
  })),c=>rpc(c,'session_get_v1',read(view.session_id),manager.u),{wait:true});
  ok(revoked);
  assert.equal(denied.error?.code,'NOT_FOUND');
 });

 await t.test('two attendance reads share a session and other lessons can start, draft, or close independently',async()=>{
  const x=await lesson([first,second]),y=await lesson([first]);
  const c=await lesson([first],{past:true,draft:'attended'}),d=await lesson([second],{past:true,draft:'attended'});
  const actual=[];
  for(const [op1,r1,op2,r2] of [
   ['attendance_get_v1',read(x.session_id),'attendance_get_v1',read(x.session_id)],
   ['attendance_start_v1',start(x),'attendance_start_v1',start(y)],
   ['attendance_mark_v1',batch(x),'attendance_mark_v1',request(mark(y.entries[0]))],
   ['attendance_mark_v1',batch(x),'attendance_get_v1',read(y.session_id)],
   ['attendance_close_v1',close(c),'attendance_close_v1',close(d)],
  ]){
   const results=await overlap(client=>rpc(client,op1,r1),client=>rpc(client,op2,r2));
   ok(results[0]);actual.push(results[1].ok || op2+' '+results[1].error.code);
  }
  assert.deepEqual(actual,[true,true,true,true,true]);
 });

 await t.test('batch size does not multiply Starter session checks, and direct multi-session updates still validate every session',async()=>{
  const view=await lesson([first,second]),other=await lesson([first]);
  const calls=async()=>Number((await one(`select coalesce(sum(calls),0) n from pg_stat_xact_user_functions
   where schemaname='private' and funcname='starter_session_allowed'`)).n);
  const counts=[];
  for(const size of [1,2]){
   await db.query('begin');
   try{
    await db.query("set local track_functions='all'");
    await db.query("set local request.jwt.claim.role='service_role'");
    const initial=await calls(),r=batch(view);
    ok(await rpc(db,'attendance_mark_v1',{...r,entries:r.entries.slice(0,size)}));
    counts.push(await calls()-initial);
   }finally{await db.query('rollback');}
  }
  assert(counts[0]>0);
  assert.equal(counts[1],counts[0]);
  await db.query('begin');
  try{
   await db.query("delete from core.resource_bookings where org_id=$1 and session_id=$2 and resource_kind='room'",[org,other.session_id]);
   await assert.rejects(db.query('update core.reservations set version=version+1 where org_id=$1 and session_id=any($2::uuid[])',
    [org,[view.session_id,other.session_id]]),{code:'P0001',message:'PLAN_FEATURE_UNAVAILABLE'});
  }finally{await db.query('rollback');}
 });

 await t.test('historical student IDs share only their own center and discipline credit deficits',async()=>{
  const alias=await linked('credit-alias'),root=await linked('credit-root'),other=await linked('credit-neighbor');
  await lesson([[alias.p,null],[root.p,null],[other.p,null]]);
  const total=async(organization,branch,studentId,subject)=>(await one(
   "select (private.lesson_limits($1,$2,$3,$4)->>'reserved_deficit')::int n",[organization,branch,studentId,subject])).n;
  await db.query('begin');
  try{
   await db.query("update core.people set state='merged',merged_into_id=$1,version=version+1 where org_id=$2 and id=$3",[root.p,org,alias.p]);
   assert.equal(await total(org,center,root.p,discipline),2);
   assert.equal(await total(org,center,alias.p,discipline),2);
   assert.equal(await total(org,center,other.p,discipline),1);
   assert.equal(await total(key(),center,alias.p,discipline),0);
   assert.equal(await total(org,key(),alias.p,discipline),0);
   assert.equal(await total(org,center,alias.p,key()),0);
  }finally{await db.query('rollback');}
 });

 await t.test('same-session batch retries once and retains row ordering, versions, and one audit',async()=>{
  const view=await lesson([second,first]),r=batch(view);
  const [firstWrite,replay]=await overlap(c=>rpc(c,'attendance_mark_v1',r,instructor.u),
   c=>rpc(c,'attendance_mark_v1',{...r,request_id:key()},instructor.u),{wait:true});
  const ack=ok(firstWrite);
  assert.deepEqual(ok(replay),{...ack,replayed:true});
  assert.equal(ack.version,view.session_version+2);
  assert.deepEqual(ack.related.map(x=>x.id),r.entries.map(x=>x.reservation_id).sort());
  const after=await get(view.session_id);
  assert.equal(after.session_version,ack.version);
  assert.deepEqual(after.entries.map(e=>[e.result,e.version]),view.entries.map(e=>['attended',e.version+1]));
  const stale=await rpc(b,'attendance_mark_v1',{...r,operation_key:key()});
  assert.equal(stale.error?.code,'VERSION_CONFLICT');
  const counts=await one(`select (select count(*)::int from core.audit_events where operation_id=$1) audits,
   (select count(*)::int from core.outbox_jobs where org_id=$2 and dedupe_key=$1::uuid::text) deliveries`,[ack.operation_id,org]);
  assert.deepEqual(counts,{audits:1,deliveries:1});
 });

 await t.test('a reader waiting on an uncommitted attendance mark receives the new row and session version',async()=>{
  const view=await lesson([first]);
  const [written,visible]=await overlap(c=>rpc(c,'attendance_mark_v1',request(mark(view.entries[0]))),
   c=>rpc(c,'attendance_get_v1',read(view.session_id)),{wait:true});
  assert.equal(ok(visible).entries[0].version,ok(written).version);
  assert.equal(visible.data.session_version,view.session_version+1);
  assert.equal(visible.data.entries[0].result,'attended');
  assert.equal((await rpc(b,'attendance_get_v1',read(view.session_id),outsider)).error?.code,'NOT_FOUND');
 });

 await t.test('a closure locks purchased packages in booking order even when roster reservation IDs are reversed',async()=>{
  const view=await lesson([second,first],{past:true,draft:'attended'});
  const target=await one(`select array_agg(v.source_sale_id order by v.id) packages from core.reservations v where session_id=$1`,[view.session_id]);
  assert.deepEqual(target.packages,[secondSale,firstSale]);
  const [,done]=await overlap(c=>c.query('select sale_id from core.entitlement_accounts where org_id=$1 and sale_id=$2 for update',[org,firstSale]),
   c=>rpc(c,'attendance_close_v1',close(view)),{wait:true,afterBlock:async()=>{
    // A closer waiting on the first package must leave the second available.
    await db.query('begin');
    try{await db.query('select sale_id from core.entitlement_accounts where org_id=$1 and sale_id=$2 for update nowait',[org,secondSale]);}
    finally{await db.query('rollback');}
   }});
  ok(done);
  assert.equal((await one("select count(*)::int n from core.entitlement_movements where reservation_id=any($1::uuid[]) and kind='consume'",[view.entries.map(e=>e.reservation_id)])).n,2);
 });

 await t.test('closing a no-show wakes a booking that needs the same last negative right',async()=>{
  const p=await linked('attendance-lock-deficit'),view=await lesson([[p.p,null]],{past:true,draft:'no_show'});
  const other=(await makeSession()).primary_id;
  const [closed,booked]=await overlap(c=>rpc(c,'attendance_close_v1',close(view)),c=>rpc(c,'reservation_create_v1',request(booking(other,[p.p,null]))),{wait:true});
  ok(closed);ok(booked);
  const amounts=await one(`select count(*) filter(where state='reserved')::int held,count(*) filter(where state='released')::int released
   from core.credit_deficits where org_id=$1 and person_id=$2`,[org,p.p]);
  assert.deepEqual(amounts,{held:1,released:1});
 });

 await t.test('a draft reads the negative balance after another session releases it',async()=>{
  const p=await linked('attendance-lock-eligibility');
  const single=await sale(p.p,1),draft=await lesson([[p.p,single]]);
  const debt=await lesson([[p.p,null]],{past:true,draft:'no_show'});
  const [closed,marked]=await overlap(c=>rpc(c,'attendance_close_v1',close(debt)),
   c=>rpc(c,'attendance_mark_v1',request(mark(draft.entries[0]))),{wait:true});
  ok(closed);ok(marked);
  const facts=await one("select eligibility_snapshot from core.reservations where id=$1",[draft.entries[0].reservation_id]);
  assert.equal(facts.eligibility_snapshot.reserved_deficit,0);
  assert.equal(facts.eligibility_snapshot.consumed_deficit,0);
 });

 await t.test('single and mixed blocked drafts use the same live permission and stored credit policy',async()=>{
  await publish('debt_participation',{kind:'boolean',value:true});
  try{
   const debtor=await linked('attendance-lock-blocked'),unpaid=await sale(debtor.p,2,'1000');
   const view=await lesson([first,[debtor.p,unpaid]]),disjoint=await lesson([second]);
   const row=view.entries.find(e=>e.person_id===debtor.p);
   const block=request({reservation_id:row.reservation_id,expected_version:row.version,reason:'debt_policy'});
   const denied=await rpc(b,'attendance_block_v1',block,instructor.u);assert.equal(denied.error?.code,'FORBIDDEN');
   const pair=await overlap(c=>rpc(c,'attendance_mark_v1',request(mark(disjoint.entries[0]))),c=>rpc(c,'attendance_block_v1',block));
   pair.forEach(ok);
   const cmd=batch(view);cmd.entries=cmd.entries.map(e=>e.reservation_id===row.reservation_id?{...e,result:'blocked',reason:'debt_policy'}:e);
   assert.equal((await rpc(b,'attendance_mark_v1',cmd,instructor.u)).error?.code,'FORBIDDEN');
   const done=ok(await rpc(b,'attendance_mark_v1',cmd));assert.equal(done.version,view.session_version+2);
   const state=await one("select result,blocked_reason,consumes_on_close from core.attendance_entries where reservation_id=$1",[row.reservation_id]);
   assert.deepEqual(state,{result:'blocked',blocked_reason:'debt_policy',consumes_on_close:false});
  }finally{await publish('debt_participation',{kind:'boolean',value:false});}
 });

 await t.test('an instructor can request a correction after a concurrent closure commits',async()=>{
  const view=await lesson([second],{past:true,draft:'no_show'});
  const r=request({session_id:view.session_id,closure_revision:1,reason:'Review recorded no-show'});
  const [closed,saved]=await overlap(c=>rpc(c,'attendance_close_v1',close(view)),c=>rpc(c,'attendance_correction_request_v1',r,instructor.u),{wait:true});
  ok(closed);const ack=ok(saved);
  assert.deepEqual(ok(await rpc(b,'attendance_correction_request_v1',{...r,request_id:key()},instructor.u)),{...ack,replayed:true});
  const record=await one('select state,closure_revision::int from private.attendance_correction_requests where org_id=$1 and id=$2',[org,ack.primary_id]);
  assert.deepEqual(record,{state:'pending',closure_revision:1});
 });

 await t.test('a late audit failure rolls the entire draft back before its same-key retry',async()=>{
  const before=await lesson([first,second]),r=batch(before),bank=Array.from({length:400},key);
  bank[3]=(await one('select id from core.audit_events where org_id=$1 limit 1',[org])).id;
  const failed=await rpc(a,'attendance_mark_v1',r,owner,bank);
  assert.equal(failed.error?.code,'INTEGRITY_VIOLATION',JSON.stringify(failed));
  assert.deepEqual((await get(before.session_id)).entries,before.entries);
  assert.equal((await get(before.session_id)).session_version,before.session_version);
  assert.equal((await one('select count(*)::int n from core.operation_receipts where id=$1',[bank[2]])).n,0);
  const done=ok(await rpc(b,'attendance_mark_v1',{...r,request_id:key()}));
  assert.equal(done.replayed,false);
 });

 await t.test('tenant suspension waits on attendance and a subsequent receipt replay checks live access',async()=>{
  const view=await lesson([second]),r=request(mark(view.entries[0]));
  const state=await one('select version::int from core.organizations where id=$1',[org]);
  const pause=request({center_id:undefined,expected_version:state.version,suspended:true,reason:'Synthetic attendance suspension'});
  const [written,paused]=await overlap(c=>rpc(c,'attendance_mark_v1',r),c=>rpc(c,'platform_organization_suspension_set_v1',pause,platform),{wait:true});
  ok(written);const changed=ok(paused);
  try{
   const replay=await rpc(a,'attendance_mark_v1',{...r,request_id:key()});
   assert.equal(replay.error?.code,'SERVICE_UNAVAILABLE',JSON.stringify(replay));
  }finally{
   ok(await rpc(a,'platform_organization_suspension_set_v1',{...pause,request_id:key(),operation_key:key(),expected_version:changed.version,suspended:false},platform));
  }
 });
}
