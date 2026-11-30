import assert from 'node:assert/strict';
import {connect} from '../scripts/db.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';
import {competingTransactions} from './competing-transactions.mjs';

export async function collectionAllocationAcceptance(t,{db,org,center,owner,person,event,prepare}) {
 await t.test('independent collections proceed while aliases share one FIFO balance and surplus',async()=>{
  const payer=await person(),alias=await person(),other=await person();
  const first=await prepare(await event(),alias),next=await prepare(await event(),payer);
  const independent=await prepare(await event(),other);
  await db.query('update core.people set merged_into_id=$1 where org_id=$2 and id=$3',[payer,org,alias]);
  const a=await connect(),b=await connect();
  try {
   for(const client of [a,b]){
    await client.query('set role service_role');
    await client.query("set request.jwt.claim.role='service_role'");
   }
   const request=(pid,amount,debts)=>({
    client_api_version:1,request_id:key(),operation_key:key(),org_id:org,center_id:center,
    person_id:pid,amount_minor:String(amount),currency:'TRY',occurred_at:new Date().toISOString(),
    ...(debts ? {debt_ids:debts} : {})
   });
   const record=async(client,r)=>{
    const {rows}=await client.query('select api_v1.collection_record_v1($1,$2,$3,$4,$5) result',
     [r,owner.id,owner.session_id,Array.from({length:48},key),{verified_aal:'aal1'}]);
    assert.equal(rows[0].result.ok,true,JSON.stringify(rows[0].result));
    return rows[0].result.data;
   };
   await competingTransactions(db,a,b,client=>record(client,request(alias,500,[first.debt_id])),
    client=>record(client,request(other,50,[independent.debt_id])));
   const auto=request(payer,1200);
   const [selected,automatic]=await competingTransactions(db,a,b,client=>record(client,request(alias,900,[first.debt_id])),
    client=>record(client,auto),{wait:true});
   const allocations=await db.query('select debt_id,cash_movement_id,amount_minor::int amount from core.debt_allocations where org_id=$1 and debt_id=any($2) order by debt_id,cash_movement_id',[org,[first.debt_id,next.debt_id]]);
   assert.deepEqual(allocations.rows.map(r=>[r.debt_id,r.cash_movement_id,r.amount]).sort(),[
    [first.debt_id,selected.primary_id,900],[first.debt_id,automatic.primary_id,100],[next.debt_id,automatic.primary_id,1000]
   ].sort());
   assert.deepEqual((await db.query('select amount_minor::int amount,person_id from core.student_credit_movements where source_cash_id=$1',[automatic.primary_id])).rows,[{amount:100,person_id:payer}]);
   assert.equal((await record(a,auto)).replayed,true);
   assert.equal((await db.query('select count(*)::int n from core.cash_movements where org_id=$1 and person_id=any($2)',[org,[payer,alias]])).rows[0].n,2);
  } finally {await a.end();await b.end();}
 });
}
