import {runWorker} from './worker-run.mjs';
import {newUuidV7 as id} from './uuid.mjs';
import * as validators from '../supabase/functions/backend-v1/validators.js';
import {pathToFileURL} from 'node:url';

// Credentials belong to a dedicated LOGIN granted only ftk_p05_worker, with an
// explicit private.p05_worker_scopes binding. No service key or human JWT used.
export async function tick(client,org,{limit=1}={}){
 const ids=()=>Array.from({length:4096},id);
 const claimed=(await client.query('select private.p05_jobs_claim($1,$2,$3) jobs',[org,ids(),limit])).rows[0].jobs;
 const results=[];
 for(const {operation,request} of claimed){
  if(!['outbox_deliver_v1','reminder_schedule_v1','automation_run_v1'].includes(operation))throw Error('UNEXPECTED_WORKER_OPERATION');
  if(!validators['request_'+operation](request))throw Error('INVALID_WORKER_CLAIM');
  let result;
  try{result=(await client.query('select private.p05_worker_execute($1,$2,$3) result',[operation,request,ids()])).rows[0].result;}
  catch(error){
   // A center can close after claim. Keep that lease fenced for bounded reclaim,
   // and let the loop serve other live centers. Revoked worker identity still stops.
   if(error.code!=='P0001'||error.message!=='NOT_FOUND')throw error;
   result={ok:false,error:{code:'NOT_FOUND',retryable:false}};
  }
  if(result.ok&&!validators['success_'+operation](result))throw Error('INVALID_WORKER_RESULT');
  results.push(result);
 }
 return results;
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href)await runWorker('p05',tick);
