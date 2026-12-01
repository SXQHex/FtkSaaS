import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {connect} from '../scripts/db.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';

export async function reservationLockTests(t, {db, org, c1, c2, d2, platform, owner, self, other, staff, session, sale, version, mut}) {
 const holder=await connect();
 const contender=await connect();
 try {
  for (const client of [holder,contender]) {
   await client.query('set role service_role');
   await client.query("set request.jwt.claim.role='service_role'");
  }
  const booking=(session_id, person_id, source_sale_id, center_id=c1)=>({
   client_api_version:1, request_id:key(), operation_key:key(), org_id:org,
   center_id, session_id, person_id, mode:'flexible', ...(source_sale_id && {source_sale_id}),
  });
  const create='reservation_create_v1';
  const override='reservation_capacity_override_v1';
  async function rpc(client, operation, request, actor=owner, ids=Array.from({length:32},key)) {
   const {rows:[{result}]}=await client.query(
    `select api_v1.${operation}($1,$2,$3,$4,$5) as result`,
    [request,actor.id,actor.session_id,ids,{verified_aal:'aal1'}],
   );
   return result;
  }
  async function begin(client) {
   await client.query('begin');
   await client.query("set local statement_timeout='12s'");
  }
  async function overlap(first, second, {wait=false, commit=false}={}) {
   let pending;
   try {
    await begin(holder);
    const result=await first(holder);
    assert.equal(result.ok,true,JSON.stringify(result));
    await begin(contender);
    if (!wait) await contender.query("set local lock_timeout='1s'");
    pending=second(contender);
    if (wait) {
     const deadline=Date.now()+7000;
     let blocked=false;
     do {
      const {rows}=await db.query('select $1::int = any(pg_blocking_pids($2::int)) as blocked',[holder.processID,contender.processID]);
      blocked=rows[0].blocked;
      if (!blocked) await delay(20);
     } while (!blocked && Date.now()<deadline);
     assert.equal(blocked,true,'Second transaction must wait for the first transaction');
     await holder.query('commit');
    }
    const next=await pending;
    if (commit) {
     if (!wait) await holder.query('commit');
     await contender.query('commit');
    }
    return [result,next];
   } finally {
    await holder.query('rollback');
    try {await pending;} finally {await contender.query('rollback');}
   }
  }
  async function expectSingleWrite(first, refused) {
   const {rows:[counts]}=await db.query(`select
    (select count(*)::int from core.reservations where id=$1) as reservations,
    (select count(*)::int from core.audit_events where operation_id=$2 and subject_id=$1) as audit,
    (select count(*)::int from core.notifications where subject_id=$1) as notices,
    (select count(*)::int from core.outbox_jobs where org_id=$3 and dedupe_key=$2::uuid::text) as deliveries,
    (select count(*)::int from core.operation_receipts where org_id=$3 and key_hash=encode(extensions.digest($4,'sha256'),'hex')) as refused_receipts`,
    [first.data.primary_id,first.data.operation_id,org,refused.operation_key]);
   assert.deepEqual(counts,{reservations:1,audit:1,notices:1,deliveries:1,refused_receipts:0});
  }

  const saleA=await sale(version,self.p),saleB=await sale(version,other.p);
  await t.test('a shared monthly quota serializes the last right and follows clipped windows across DST',async()=>{
   const terms={name:'Monthly quota race',kind:'timed',booking_mode:'flexible',credits:null,quota:{period:'month',limit:1},
    price_minor:'0',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},
    scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]};
   const product=(await mut('product_publish_v1',{center_id:c1,terms})).primary_id;
   const pool=await sale(product,self.p);
   const first=booking(await session(),self.p,pool),second=booking(await session(),self.p,pool);
   const [winner,loser]=await overlap(c=>rpc(c,create,first),c=>rpc(c,create,second),{wait:true,commit:true});
   assert.equal(loser.error?.code,'ENTITLEMENT_UNAVAILABLE',JSON.stringify(loser));
   await expectSingleWrite(winner,second);
   await db.query('begin');
   try{
    const march='2027-03-29 12:00:00+02',april='2027-04-01 00:00:00+02';
    const setDate=at=>db.query("update core.sessions set starts_at=$2,ends_at=$2::timestamptz+interval '1 hour' where id=$1",[first.session_id,at]);
    const ensure=at=>db.query('select private.ensure_quota($1,$2,$3,$4)',[org,pool,at,key()]);
    const available=async at=>Number((await db.query('select private.available_for($1,$2,$3) n',[org,pool,at])).rows[0].n);
    const reconcile=async()=>{
     const diff=await db.query(`select q.id from core.quota_buckets q
      cross join lateral private.quota_source_usage(q.org_id,q.sale_id,q.starts_at,q.ends_at) u
      where q.org_id=$1 and q.sale_id=$2 and (q.reserved_count,q.consumed_count)<>(u.reserved,u.consumed)`,[org,pool]);
     assert.deepEqual(diff.rows,[]);
    };
    await db.query("update core.sales set timezone='Europe/Berlin',start_date='2027-03-01',end_date='2027-04-05',valid_from='2027-03-01 00:00+01',valid_until='2027-04-05 00:00+02' where id=$1",[pool]);
    await setDate(march);await ensure(march);await reconcile();
    const {rows:[period]}=await db.query('select extract(epoch from ends_at-starts_at)/3600 hours from core.quota_buckets where sale_id=$1 and starts_at<=$2 and $2<ends_at',[pool,march]);
    assert.equal(Number(period.hours),743);
    await setDate(april);await ensure(april);await reconcile();
    assert.equal(await available(march),1);assert.equal(await available(april),0);
    await db.query("update core.sales set end_date='2027-04-20',valid_until='2027-04-20 00:00+02' where id=$1",[pool]);
    assert.equal(await available(april),0);
    await ensure(april);
    await db.query("update core.entitlement_allocations set state='consumed' where org_id=$1 and reservation_id=$2",[org,winner.data.primary_id]);
    await reconcile();
    await db.query("update core.entitlement_allocations set state='released' where org_id=$1 and reservation_id=$2",[org,winner.data.primary_id]);
    await db.query("update core.sales set end_date='2027-04-05',valid_until='2027-04-05 00:00+02' where id=$1",[pool]);
    await reconcile();assert.equal(await available(april),1);
   }finally{await db.query('rollback');}
  });

  await t.test('independent bookings and capacity overrides finish while another booking is uncommitted',async()=>{
   const outcomes=[];
   for (const [a,b] of [[create,create],[create,override],[override,create],[override,override]]) {
    const left=booking(await session(),self.p,saleA),right=booking(await session(),other.p,saleB);
    if (a===override) left.reason='Synthetic capacity override';
    if (b===override) right.reason='Synthetic capacity override';
    const [,result]=await overlap(c=>rpc(c,a,left),c=>rpc(c,b,right));
    outcomes.push(result.ok || a+' / '+b+': '+result.error.code);
   }
   assert.deepEqual(outcomes,[true,true,true,true]);
  });

  await t.test('the last seat is taken once and an authorized override records the locked count',async()=>{
   const sid=await session();
   await db.query('update core.sessions set nominal=1,maximum=1 where org_id=$1 and id=$2',[org,sid]);
   const first=booking(sid,self.p,saleA),second=booking(sid,other.p,saleB);
   const [winner,loser]=await overlap(c=>rpc(c,create,first),c=>rpc(c,create,second),{wait:true,commit:true});
   assert.equal(loser.error?.code,'CAPACITY_FULL',JSON.stringify(loser));
   await expectSingleWrite(winner,second);
   const over=await rpc(contender,override,{...second,operation_key:key(),reason:'Authorized second seat'});
   assert.equal(over.ok,true,JSON.stringify(over));
   const {rows:[{diff}]}=await db.query('select diff from core.audit_events where operation_id=$1',[over.data.operation_id]);
   assert.equal(diff.total_before,1);assert.equal(diff.total_excess,1);
  });

  await t.test('two centers sharing the last purchased right produce one allocation and one reserve movement',async()=>{
   await mut('student_activate_v1',{center_id:c2,person_id:other.p});
   const policy=(await db.query("select value from private.policy_at($1,$2,'student_cancel_group',clock_timestamp())",[org,c1])).rows[0];
   await mut('policy_publish_v1',{key:'student_cancel_group',value:policy.value,effective_at:new Date().toISOString(),mandatory:false});
   const shared=await sale(version,other.p);
   const first=booking(await session(),other.p,shared),second=booking(await session(c2),other.p,shared,c2);
   const [winner,loser]=await overlap(c=>rpc(c,create,first),c=>rpc(c,create,second),{wait:true,commit:true});
   assert.equal(loser.error?.code,'ENTITLEMENT_UNAVAILABLE',JSON.stringify(loser));
   await expectSingleWrite(winner,second);
   const {rows:[counts]}=await db.query(`select
    (select count(*)::int from core.entitlement_allocations where sale_id=$1 and state='reserved') as allocations,
    (select count(*)::int from core.entitlement_movements where sale_id=$1 and kind='reserve') as movements,
    (select count(*)::int from core.reservations where session_id=$2) as refused_reservations`,[shared,second.session_id]);
   assert.deepEqual(counts,{allocations:1,movements:1,refused_reservations:0});
  });

  await t.test('the same operation key waits and replays the original booking once',async()=>{
   const request=booking(await session(),self.p,await sale(version,self.p));
   const [first,replay]=await overlap(c=>rpc(c,create,request),c=>rpc(c,create,{...request,request_id:key()}),{wait:true,commit:true});
   assert.equal(replay.ok,true,JSON.stringify(replay));
   assert.deepEqual(replay.data,{...first.data,replayed:true});
   const {rows:[counts]}=await db.query(`select
    (select count(*)::int from core.reservations where session_id=$1) as seats,
    (select count(*)::int from core.entitlement_allocations where reservation_id=$2) as allocations,
    (select count(*)::int from core.audit_events where operation_id=$3) as audit`,[request.session_id,first.data.primary_id,first.data.operation_id]);
   assert.deepEqual(counts,{seats:1,allocations:1,audit:1});
  });

  await t.test('revoking override permission waits for the booking and prevents receipt replay',async()=>{
   const grant={center_id:c1,person_id:staff.p,permission:'reservation.capacity_override'};
   const {rows:[person]}=await db.query('select version from core.people where org_id=$1 and id=$2',[org,staff.p]);
   const enabled=await mut('permission_set_v1',{...grant,expected_version:Number(person.version),enabled:true});
   const request={...booking(await session(),self.p,await sale(version,self.p)),reason:'Authorized staff override'};
   const revoke={...grant,client_api_version:1,request_id:key(),org_id:org,operation_key:key(),expected_version:enabled.version,enabled:false};
   const [,revoked]=await overlap(c=>rpc(c,override,request,staff.u),c=>rpc(c,'permission_set_v1',revoke),{wait:true,commit:true});
   assert.equal(revoked.ok,true,JSON.stringify(revoked));
   const replay=await rpc(contender,override,{...request,request_id:key()},staff.u);
   assert.equal(replay.error?.code,'FORBIDDEN',JSON.stringify(replay));
  });

  await t.test('suspending the organization waits for a booking and fences subsequent replay',async()=>{
   const request=booking(await session(),self.p,await sale(version,self.p));
   const {rows:[state]}=await db.query('select version from core.organizations where id=$1',[org]);
   const suspend={client_api_version:1,request_id:key(),operation_key:key(),org_id:org,expected_version:Number(state.version),
    suspended:true,reason:'Synthetic booking suspension race'};
   const [,paused]=await overlap(c=>rpc(c,create,request),c=>rpc(c,'platform_organization_suspension_set_v1',suspend,platform),{wait:true,commit:true});
   assert.equal(paused.ok,true,JSON.stringify(paused));
   try {
    const replay=await rpc(contender,create,{...request,request_id:key()});
    assert.equal(replay.error?.code,'SERVICE_UNAVAILABLE',JSON.stringify(replay));
   } finally {
    await mut('platform_organization_suspension_set_v1',{expected_version:paused.data.version,suspended:false,reason:'Resume synthetic tenant'},platform);
   }
  });

  await t.test('a late delivery failure rolls back the seat, right, audit and receipt before a same-key retry',async()=>{
   const request=booking(await session(),self.p,await sale(version,self.p));
   const ids=Array.from({length:32},key);
   const {rows:[existing]}=await db.query('select id from core.outbox_jobs where org_id=$1 limit 1',[org]);
   ids[5]=existing.id;
   const failed=await rpc(contender,create,request,owner,ids);
   assert.equal(failed.error?.code,'INTEGRITY_VIOLATION',JSON.stringify(failed));
   const {rows:[counts]}=await db.query(`select
    (select count(*)::int from core.reservations where session_id=$1) as seats,
    (select count(*)::int from core.entitlement_allocations where sale_id=$2) as allocations,
    (select count(*)::int from core.entitlement_movements where sale_id=$2 and kind='reserve') as movements,
    (select count(*)::int from core.audit_events where operation_id=$3) as audit,
    (select count(*)::int from core.notifications where subject_id=$4) as notices,
    (select count(*)::int from core.operation_receipts where id=$3) as receipts`,[request.session_id,request.source_sale_id,ids[2],ids[1]]);
   assert.deepEqual(counts,{seats:0,allocations:0,movements:0,audit:0,notices:0,receipts:0});
   const retry=await rpc(contender,create,{...request,request_id:key()});
   assert.equal(retry.ok,true,JSON.stringify(retry));
   assert.equal(retry.data.replayed,false);
  });

  const student=(await mut('person_create_v1',{center_id:c1,display_name:'Synthetic deficit student',contacts:[]})).primary_id;
  await mut('student_activate_v1',{center_id:c1,person_id:student});
  for (const policy of ['negative_default','negative_upper']) {
   const effective_at=(await db.query('select clock_timestamp() as t')).rows[0].t.toISOString();
   await mut('policy_publish_v1',{key:policy,value:{kind:'integer',value:1},effective_at,mandatory:policy==='negative_upper'});
  }
  await t.test('two different disciplines have independent negative limits for the same student',async()=>{
   const first=booking(await session(),student),second=booking(await session(c1,d2),student);
   const [,result]=await overlap(c=>rpc(c,create,first),c=>rpc(c,create,second));
   assert.equal(result.ok,true,JSON.stringify(result));
  });

  await t.test('the first two reservations against an empty negative allowance can consume only one unit',async()=>{
   const first=booking(await session(),student),second=booking(await session(),student);
   const [winner,loser]=await overlap(c=>rpc(c,create,first),c=>rpc(c,create,second),{wait:true,commit:true});
   assert.equal(loser.error?.code,'CREDIT_LIMIT_EXCEEDED',JSON.stringify(loser));
   await expectSingleWrite(winner,second);
   const {rows:[counts]}=await db.query(`select
    (select coalesce(sum(quantity),0)::int from core.credit_deficits where org_id=$1 and person_id=$2 and state='reserved') as units,
    (select count(*)::int from core.reservations where session_id=$3) as refused_reservations`,[org,student,second.session_id]);
   assert.deepEqual(counts,{units:1,refused_reservations:0});
  });
 } finally {
  await holder.end();
  await contender.end();
 }
}
