import {runWorker} from './worker-run.mjs';
import {newUuidV7 as id} from './uuid.mjs';
import * as validators from '../supabase/functions/backend-v1/validators.js';
import {pathToFileURL} from 'node:url';

// Credentials belong to a dedicated LOGIN granted only ftk_p06_worker, with an
// explicit private.p06_worker_scopes binding. No service key or human JWT used.
export async function tick(client,org,{limit=1}={}){
 const ids=()=>Array.from({length:4096},id);
 const claimed=(await client.query('select private.p06_jobs_claim($1,$2,$3) jobs',[org,ids(),limit])).rows[0].jobs;
 const results=[];
 for(const {operation,request} of claimed){
  if(!['import_rows_process_v1','report_build_v1'].includes(operation))throw Error('UNEXPECTED_WORKER_OPERATION');
  if(!validators['request_'+operation](request))throw Error('INVALID_WORKER_CLAIM');
  let result;
  try{
   let count=4096;
   for(let attempt=0;attempt<4;attempt++){
    result=(await client.query('select private.p06_worker_execute($1,$2,$3) result',[operation,request,Array.from({length:count},id)])).rows[0].result;
    if(result._internal_retry!=='uuid_bank_exhausted')break;
    const required=result.required_uuid_count;if(!Number.isSafeInteger(required)||required<1||required>2*Math.ceil(2097152/36)+64)throw Error('INVALID_WORKER_UUID_BANK');count=Math.max(count*2,required);
   }
   if(result._internal_retry)throw Error('WORKER_UUID_BANK_EXHAUSTED');
  }
  catch(error){
   // A center can close after claim. Keep that lease fenced for bounded reclaim,
   // and let the loop serve other live centers. Revoked worker identity still stops.
   if(error.code!=='P0001'||error.message!=='NOT_FOUND')throw error;
   result={ok:false,error:{code:'NOT_FOUND',retryable:false}};
  }
  if(result.ok&&!validators['success_'+operation](result))throw Error('INVALID_WORKER_RESULT');
  results.push(result);
 }
 // Keep expiry outside the claim and execution transactions. An idle worker also makes progress.
 await client.query('select private.p06_maintenance($1)',[org]);
 return results;
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href)await runWorker('p06',tick);
