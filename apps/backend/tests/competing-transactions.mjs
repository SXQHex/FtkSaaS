import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

export async function competingTransactions(observer,a,b,first,second,{wait=false,afterBlock,workerTick=false}={}) {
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
    blocked=(await observer.query('select $1::int=any(pg_blocking_pids($2::int)) as blocked',[a.processID,b.processID])).rows[0].blocked;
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
