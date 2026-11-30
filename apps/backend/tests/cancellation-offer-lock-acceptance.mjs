import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
import {connect} from '../scripts/db.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';
import {tick} from '../scripts/p01-worker.mjs';

export async function cancellationAndOffers(t,{db,org,center,owner,worker,workerUrl,session,person,join,view,drain,mut}) {
 const left=await connect(),right=await connect();
 const secondWorker=new pg.Client({connectionString:workerUrl.toString()});
 try {
  await secondWorker.connect();
  for (const c of [left,right]) {
   await c.query('set role service_role');
   await c.query("set request.jwt.claim.role='service_role'");
  }
  const ids=(n=192)=>Array.from({length:n},key);
  const request=body=>({client_api_version:1,request_id:key(),operation_key:key(),org_id:org,center_id:center,...body});
  const rpc=async(c,op,r,actor=owner,bank=ids())=>(await c.query(
   `select api_v1.${op}($1,$2,$3,$4,$5) as result`,[r,actor.id,actor.session_id,bank,{verified_aal:'aal1'}])).rows[0].result;
  const freshSession=()=>session({at:new Date(Date.now()+86400000)});
  const book=(session_id,person_id,source_sale_id)=>request({session_id,person_id,mode:'flexible',...(source_sale_id&&{source_sale_id})});
  const cancel=res=>request({reservation_id:res.primary_id,expected_version:res.version,reason:'Synthetic seat release'});
  const action=offer=>request({offer_id:offer.id,expected_version:offer.version});
  const claim=async(c,limit)=>(await c.query('select api_v1.p01_jobs_claim($1,$2,$3) as jobs',[org,ids(4096),limit])).rows[0].jobs;
  const execute=async(c,job)=>(await c.query('select private.p01_worker_execute($1,$2,$3) as result',[job.operation,job.request,ids()])).rows[0].result;
  const row=async(sql,args)=>(await db.query(sql,args)).rows[0];
  async function sell(learner,credits) {
   const version=await mut('product_publish_v1',{terms:{name:'Concurrency credits',kind:'credits',booking_mode:'flexible',credits,
    price_minor:'0',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},
    scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]}});
   const preview=await mut('sale_preview_v1',{person_id:learner.p,product_version_id:version.primary_id,
    start_date:new Date(Date.now()-86400000).toISOString().slice(0,10),end_date:new Date(Date.now()+30*86400000).toISOString().slice(0,10)});
   return (await mut('sale_apply_v1',{preview:{id:preview.id,token:preview.token}})).primary_id;
  }
  async function parallel(a,b,first,second,{wait=false,afterBlock,workerTick=false}={}) {
   let pending;
   try {
    await a.query('begin');await a.query("set local statement_timeout='15s'");
    // The worker loop commits its claim before executing the domain command.
    if (!workerTick) {
     await b.query('begin');await b.query("set local statement_timeout='15s'");
     if (!wait) await b.query("set local lock_timeout='700ms'");
    }
    const initial=await first(a);
    let finished=false;
    pending=second(b).then(value=>({value}),error=>({error})).finally(()=>{finished=true;});
    if (wait) {
     let blocked=false;
     const deadline=Date.now()+7000;
     while (!blocked && !finished && Date.now()<deadline) {
      blocked=(await row('select $1::int=any(pg_blocking_pids($2::int)) as blocked',[a.processID,b.processID])).blocked;
      if (!blocked && !finished) await delay(20);
     }
     assert(blocked,'The second connection must wait for the contested resource');
     if (afterBlock) await afterBlock();
     await a.query('commit');
    }
    const {value,error}=await pending;
    if (error) throw error;
    if (wait && !workerTick) await b.query('commit');
    return [initial,value];
   } finally {
    await a.query('rollback');
    if (pending) await pending;
    if (!workerTick) await b.query('rollback');
   }
  }
  const success=r=>{assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
  const learner=await person('cancel-learner'),peer=await person('offer-learner');
  const supply=await sell(learner,12),peerSupply=await sell(peer,12);
  const occupied=async(sid,p=learner,source=supply)=>success(await rpc(left,'reservation_create_v1',book(sid,p.p,source)));
  async function offerFor(sid,p) {await join(sid,p);await drain();return (await view(sid,p))[0].offers[0];}
  async function jobsFor(targets) {
   const jobs=await claim(worker,50);
   const found=new Map();
   for(const job of jobs){
    const ctx=await row('select target_id from private.p01_jobs where org_id=$1 and job_id=$2',[org,job.request.job_id]);
    if(targets.includes(ctx.target_id)) found.set(ctx.target_id,job);
    else success(await execute(worker,job));
   }
   for(const id of targets) assert(found.has(id),'Missing claimed job for '+id);
   return found;
  }

  await t.test('independent cancellation, queue changes and offer decisions can finish together',async()=>{
   const first=cancel(await occupied(await freshSession()));
   const other=cancel(await occupied(await freshSession(),peer,peerSupply));
   const sid=await freshSession(),o=await offerFor(sid,peer);
   const waiting=await join(sid,learner);
   const newJoin=request({session_id:await freshSession(),person_id:peer.p});
   const results=[];
   for(const [op,r] of [
    ['reservation_cancel_v1',other],['waitlist_join_v1',newJoin],
    ['waitlist_leave_v1',request({entry_id:waiting.primary_id,expected_version:waiting.version})],
    ['seat_offer_reject_v1',action(o)],['seat_offer_accept_v1',action(o)],
   ]) {
    const [a,b]=await parallel(left,right,c=>rpc(c,'reservation_cancel_v1',first),c=>rpc(c,op,r));
    success(a);results.push(b.ok || op+' '+b.error.code);
   }
   assert.deepEqual(results,[true,true,true,true,true]);
  });

  await t.test('one cancellation releases one seat and one package unit across retries and competing versions',async()=>{
   const sid=await freshSession(),original=await occupied(sid);
   const r=cancel(original);
   const [first,replay]=await parallel(left,right,c=>rpc(c,'reservation_cancel_v1',r),c=>rpc(c,'reservation_cancel_v1',{...r,request_id:key()}),{wait:true});
   assert.deepEqual(success(replay),{...success(first),replayed:true});
   const stale=await rpc(right,'reservation_cancel_v1',{...r,operation_key:key()});
   assert.equal(stale.error?.code,'VERSION_CONFLICT');
   const counts=await row(`select
    (select count(*)::int from core.entitlement_movements where reservation_id=$1 and kind='release') releases,
    (select count(*)::int from core.audit_events where operation_id=$2) audits,
    (select count(*)::int from core.outbox_jobs where org_id=$3 and dedupe_key=$2::uuid::text) deliveries`,
    [original.primary_id,first.data.operation_id,org]);
   assert.deepEqual(counts,{releases:1,audits:1,deliveries:1});
   const occupiedAgain=await occupied(sid,peer,peerSupply);
   assert(occupiedAgain.primary_id);
  });

  await t.test('a released last purchased right can be rebooked in another session after the cancellation commits',async()=>{
   const only=await sell(learner,1);
   const r=cancel(await occupied(await freshSession(),learner,only));
   const contender=book(await freshSession(),learner.p,only);
   const [a,b]=await parallel(left,right,c=>rpc(c,'reservation_cancel_v1',r),c=>rpc(c,'reservation_create_v1',contender),{wait:true});
   success(a);success(b);
   const totals=await row("select count(*) filter(where state='reserved')::int held,count(*) filter(where state='released')::int released from core.entitlement_allocations where sale_id=$1",[only]);
   assert.deepEqual(totals,{held:1,released:1});
  });

  await t.test('separate sessions can issue jobs concurrently and an open cancellation permits discovery',async()=>{
   const a=await freshSession(),b=await freshSession();
   await join(a,learner);await join(b,peer);
   const r=cancel(await occupied(await freshSession()));
   const [held,claimed]=await parallel(left,worker,c=>rpc(c,'reservation_cancel_v1',r),c=>claim(c,50));
   success(held);assert(claimed.length>=2);
   const jobs=await jobsFor([a,b]);
   const pair=await parallel(worker,secondWorker,c=>execute(c,jobs.get(a)),c=>execute(c,jobs.get(b)));
   pair.forEach(success);
   for(const job of jobs.values()) success(await execute(worker,job));
   for(const sid of [a,b]) assert.equal((await row("select count(*)::int n from core.seat_offers where session_id=$1 and state='active'",[sid])).n,1);
  });

  await t.test('concurrent claimers lease distinct committed jobs and skip work already locked',async()=>{
   const a=await freshSession(),b=await freshSession();
   await join(a,learner);await join(b,peer);
   const original=await jobsFor([a,b]);
   const jobIds=[...original.values()].map(j=>j.request.job_id);
   await db.query("update core.outbox_jobs set lease_until=clock_timestamp()-interval '1 second' where id=any($1::uuid[])",[jobIds]);
   const [one,two]=await parallel(worker,secondWorker,c=>claim(c,1),c=>claim(c,1));
   assert.equal(one.length,1);assert.equal(two.length,1);
   assert.deepEqual([one[0].request.job_id,two[0].request.job_id].sort(),jobIds.sort());
   for(const job of await claim(worker,50)) success(await execute(worker,job));
  });

  await t.test('expiry of independent offers can overlap while a decision on the same offer waits',async()=>{
   const sid=await freshSession(),other=await freshSession();
   const a=await offerFor(sid,learner),b=await offerFor(other,peer);
   await db.query("update core.seat_offers set expires_at=clock_timestamp()-interval '1 second' where id=any($1::uuid[])",[[a.id,b.id]]);
   const jobs=await jobsFor([a.id,b.id]);
   const both=await parallel(worker,secondWorker,c=>execute(c,jobs.get(a.id)),c=>execute(c,jobs.get(b.id)));
   both.forEach(success);
   const [ended,denied]=await parallel(worker,right,c=>execute(c,jobs.get(a.id)),
    c=>rpc(c,'seat_offer_accept_v1',action(a),learner.u),{wait:true});
   success(ended);assert.equal(denied.error?.code,'VERSION_CONFLICT');
   assert.deepEqual(await execute(worker,jobs.get(a.id)),ended);
   success(await execute(worker,jobs.get(b.id)));
   for(const id of [a.id,b.id]){
    const counts=await row(`select so.state,w.state as entry,
     (select count(*)::int from core.notifications where subject_id=so.id and kind='p01_expired') notices
     from core.seat_offers so join core.waitlist_entries w on w.id=so.entry_id where so.id=$1`,[id]);
    assert.deepEqual(counts,{state:'expired',entry:'closed',notices:1});
   }
  });

  await t.test('a real offer and a direct booking contend for the same last seat',async()=>{
   const sid=await freshSession();
   await join(sid,peer);
   const jobs=await jobsFor([sid]);
   const [issued,denied]=await parallel(worker,left,c=>execute(c,jobs.get(sid)),c=>rpc(c,'reservation_create_v1',book(sid,learner.p,supply)),{wait:true});
   success(issued);assert.equal(denied.error?.code,'CAPACITY_FULL');
   const o=(await view(sid,peer))[0].offers[0];
   const [accepted,rejected]=await parallel(left,right,c=>rpc(c,'seat_offer_accept_v1',action(o),peer.u),
    c=>rpc(c,'seat_offer_reject_v1',action(o),peer.u),{wait:true});
   assert.equal(success(accepted).related.length,1);assert.equal(rejected.error?.code,'VERSION_CONFLICT');
   const result=await row(`select (select count(*)::int from core.seat_offers where session_id=$1 and state='active') holds,
    (select count(*)::int from core.reservations where session_id=$1 and state='active') seats`,[sid]);
   assert.deepEqual(result,{holds:0,seats:1});
  });

  await t.test('a claimed worker offers the seat released by an in-flight cancellation exactly once',async()=>{
   const sid=await freshSession();
   const waiting=await join(sid,peer);
   const job=(await jobsFor([sid])).get(sid);
   const booking=await occupied(sid);
   const [released,issued]=await parallel(left,worker,c=>rpc(c,'reservation_cancel_v1',cancel(booking)),
    c=>execute(c,job),{wait:true});
   success(released);success(issued);
   assert.deepEqual(await execute(worker,job),issued);
   const totals=await row(`select
    (select count(*)::int from core.reservations where session_id=$1 and state='active') seats,
    (select count(*)::int from core.seat_offers where session_id=$1 and entry_id=$2 and state='active') offers,
    (select count(*)::int from core.entitlement_movements where reservation_id=$3 and kind='release') releases,
    (select count(*)::int from core.notifications where kind='seat_offer' and subject_id in
     (select id from core.seat_offers where session_id=$1 and entry_id=$2)) notices`,[sid,waiting.primary_id,booking.primary_id]);
   assert.deepEqual(totals,{seats:0,offers:1,releases:1,notices:1});
  });

  await t.test('an expired lease cannot issue after waiting for the target session and can be reclaimed',async()=>{
   const sid=await freshSession();
   await join(sid,learner);
   let jobId;
   // Only shorten the lease of this fixture after the real claim has committed.
   const shortLeaseWorker={async query(sql,args){
    const result=await worker.query(sql,args);
    if (sql.includes('api_v1.p01_jobs_claim')) {
     const claimed=result.rows[0].jobs.map(j=>j.request.job_id);
     const lease=await row(`update core.outbox_jobs j set lease_until=clock_timestamp()+interval '2 seconds'
      from private.p01_jobs c where c.job_id=j.id and c.org_id=$1 and c.target_id=$2 and j.id=any($3::uuid[]) returning j.id`,[org,sid,claimed]);
     assert(lease);jobId=lease.id;
    }
    return result;
   }};
   const [,results]=await parallel(left,worker,c=>c.query('select id from core.sessions where id=$1 for update',[sid]),
    ()=>tick(shortLeaseWorker,org,{limit:50}),{wait:true,workerTick:true,afterBlock:()=>db.query(
     'select pg_sleep(greatest(0,extract(epoch from lease_until-clock_timestamp()))::double precision+0.05) from core.outbox_jobs where id=$1',[jobId])});
   assert.deepEqual(results.filter(r=>!r.ok),[{ok:false,error:{code:'OPERATION_IN_PROGRESS',retryable:true}}]);
   const checks=await row(`select j.state,j.attempts::int,(select count(*)::int from core.seat_offers where session_id=$2) holds,
    (select count(*)::int from core.operation_receipts o where o.org_id=c.org_id and o.operation=c.operation
     and o.key_hash=encode(extensions.digest(c.operation_key::text,'sha256'),'hex')) receipts
    from core.outbox_jobs j join private.p01_jobs c on c.job_id=j.id where j.id=$1`,[jobId,sid]);
   assert.deepEqual(checks,{state:'running',attempts:1,holds:0,receipts:0});
   const recovered=await tick(worker,org,{limit:50});
   assert(recovered.some(x=>x.ok && x.data.job_id===jobId));
   assert.equal((await row("select count(*)::int n from core.seat_offers where session_id=$1 and state='active'",[sid])).n,1);
  });

  await t.test('the staff cancellation receipt follows the current permission',async()=>{
   await mut('role_assign_v1',{person_id:learner.p,role:'staff',scope:{center_id:center}});
   const {version}=await row('select version::int from core.people where org_id=$1 and id=$2',[org,learner.p]);
   const grant={person_id:learner.p,permission:'reservation.write'};
   const enabled=await mut('permission_set_v1',{...grant,expected_version:version,enabled:true});
   const r=cancel(await occupied(await freshSession(),peer,peerSupply));
   const [done,revoked]=await parallel(left,right,c=>rpc(c,'reservation_cancel_v1',r,learner.u),
    c=>rpc(c,'permission_set_v1',request({...grant,expected_version:enabled.version,enabled:false})),{wait:true});
   success(done);success(revoked);
   const replay=await rpc(left,'reservation_cancel_v1',{...r,request_id:key()},learner.u);
   assert.equal(replay.error?.code,'FORBIDDEN',JSON.stringify(replay));
  });

  await t.test('late cancellation failure preserves the seat and right for a same-key retry',async()=>{
   const res=await occupied(await freshSession()),r=cancel(res),bank=ids();
   bank[5]=(await row('select id from core.outbox_jobs where org_id=$1 limit 1',[org])).id;
   const failed=await rpc(left,'reservation_cancel_v1',r,owner,bank);
   assert.equal(failed.error?.code,'INTEGRITY_VIOLATION');
   const state=await row(`select v.state,v.version::int,a.state as allocation,
    (select count(*)::int from core.entitlement_movements where reservation_id=v.id and kind='release') releases,
    (select count(*)::int from core.operation_receipts where id=$2) receipts,
    (select count(*)::int from core.audit_events where operation_id=$2) audits
    from core.reservations v join core.entitlement_allocations a on a.reservation_id=v.id where v.id=$1`,[res.primary_id,bank[2]]);
   assert.deepEqual(state,{state:'active',version:res.version,allocation:'reserved',releases:0,receipts:0,audits:0});
   assert.equal(success(await rpc(left,'reservation_cancel_v1',{...r,request_id:key()})).replayed,false);
  });

  await t.test('releasing the sole negative allowance wakes a booking for another session',async()=>{
   const debtor=await person('cancel-deficit');
   for(const policy of ['negative_default','negative_upper'])
    await mut('policy_publish_v1',{center_id:null,key:policy,value:{kind:'integer',value:1},effective_at:new Date().toISOString(),mandatory:policy==='negative_upper'});
   const initial=success(await rpc(left,'reservation_create_v1',book(await freshSession(),debtor.p)));
   const other=book(await freshSession(),debtor.p);
   const [a,b]=await parallel(left,right,c=>rpc(c,'reservation_cancel_v1',cancel(initial)),c=>rpc(c,'reservation_create_v1',other),{wait:true});
   success(a);success(b);
   assert.deepEqual(await row(`select count(*) filter(where state='reserved')::int held,count(*) filter(where state='released')::int released
    from core.credit_deficits where org_id=$1 and person_id=$2`,[org,debtor.p]),{held:1,released:1});
  });

  await t.test('late cancellation consumes the purchased right using the terms captured at booking',async()=>{
   const publish=after=>mut('policy_publish_v1',{center_id:null,key:'student_cancel_group',mandatory:true,
    effective_at:new Date().toISOString(),value:{kind:'cancellation',terms:{cutoff_minutes:2880,before_cutoff:'release',after_cutoff:after,no_show:'consume'}}});
   const policy=await publish('consume');
   const res=await occupied(await freshSession());
   await publish('release');
   const req=cancel(res);
   success(await rpc(left,'reservation_cancel_v1',req,learner.u));
   assert.equal(success(await rpc(right,'reservation_cancel_v1',{...req,request_id:key()},learner.u)).replayed,true);
   assert.deepEqual(await row(`select r.policy_version_id,a.state,
    (select count(*)::int from core.entitlement_movements where reservation_id=r.id and kind='consume') as consumed,
    (select count(*)::int from core.entitlement_movements where reservation_id=r.id and kind='release') as released
    from core.reservations r join core.entitlement_allocations a on a.reservation_id=r.id where r.id=$1`,[res.primary_id]),
   {policy_version_id:policy.primary_id,state:'consumed',consumed:1,released:0});
  });
 } finally {
  await left.end();await right.end();await secondWorker.end();
 }
}
