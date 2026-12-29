import {runWorker} from './worker-run.mjs';
import {newUuidV7 as id} from './uuid.mjs';
import * as validators from '../supabase/functions/backend-v1/validators.js';
import {pathToFileURL} from 'node:url';

// Credentials belong to a dedicated LOGIN granted only ftk_p01_worker, with an
// explicit private.p01_worker_scopes binding. No service key or human JWT used.
export async function tick(client,org,{limit=1}={}){
 const ids=()=>Array.from({length:4096},id);
 const claimed=(await client.query('select api_v1.p01_jobs_claim($1,$2,$3) jobs',[org,ids(),limit])).rows[0].jobs;
 const results=[];
 for(const {operation,request} of claimed){
  if(!['seat_offer_issue_v1','seat_offer_expire_v1','request_expire_v1'].includes(operation))throw Error('UNEXPECTED_WORKER_OPERATION');
  if(!validators['request_'+operation](request))throw Error('INVALID_WORKER_CLAIM');
  let result;
  try{result=(await client.query('select private.p01_worker_execute($1,$2,$3) result',[operation,request,ids()])).rows[0].result;}
  catch(error){
   // Another transaction can hold the target past the lease deadline.
   // The next claim rechecks the job and issues a fresh token.
   if(error.code!=='P0001'||!['OPERATION_IN_PROGRESS','NOT_FOUND'].includes(error.message))throw error;
   result={ok:false,error:{code:error.message,retryable:error.message==='OPERATION_IN_PROGRESS'}};
  }
  if(result.ok&&!validators['success_'+operation](result))throw Error('INVALID_WORKER_RESULT');
  results.push(result);
 }
 return results;
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href)await runWorker('p01',tick);
