import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {build} from 'esbuild';
import {newUuidV7 as id} from '../scripts/uuid.mjs';

const compiled=await build({entryPoints:['supabase/functions/backend-v1/account-erasure.ts'],bundle:true,platform:'browser',format:'esm',write:false});
const {accountErasureTick}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const base='https://test.supabase.co',signing='a'.repeat(64),service='synthetic-service-key',now=Date.now(),at=String(Math.floor(now/1000)),principal='11111111-1111-4111-8111-111111111111';
const env=name=>({SUPABASE_URL:base,SUPABASE_SERVICE_ROLE_KEY:service,FTK_INVITATION_TICK_SECRET:signing})[name];
const request=(purpose='account_erasure.')=>{
 const request_id=id(),signature=createHmac('sha256',signing).update(purpose+at+'.'+request_id).digest('hex');
 return new Request(base+'/functions/v1/backend-v1/account_erasure_tick',{method:'POST',headers:{'x-ftk-worker-time':at,'x-ftk-worker-signature':signature},body:JSON.stringify({request_id})});
};
async function run({claimed=principal,deleted=new Response('',{status:200}),readback=new Response('',{status:404}),purpose}={}){
 const calls=[];
 const response=await accountErasureTick(request(purpose),env,async(url,options)=>{
  assert(options.signal,'every network call must have an abort signal');calls.push([options.method,url,options.body]);
  if(options.method==='POST')return Response.json({auth_user_id:claimed});
  const answer=options.method==='DELETE'?deleted:readback;if(answer instanceof Error)throw answer;return answer;
 },now);
 return {status:response.status,body:await response.json(),calls};
}
test('the tick hard deletes only the claimed principal and reads its absence back',async()=>{
 const {status,body,calls}=await run();
 assert.equal(status,200);assert.deepEqual(body,{claimed:1,deleted:true});
 assert.deepEqual(calls.map(([method,url])=>[method,url]),[['POST',base+'/rest/v1/rpc/outbox_deliver_v1'],['DELETE',base+'/auth/v1/admin/users/'+principal],['GET',base+'/auth/v1/admin/users/'+principal]]);
 assert.deepEqual(JSON.parse(calls[0][2]).p_aux,{account_erasure_origin:base});
 assert.deepEqual(JSON.parse(calls[1][2]),{should_soft_delete:false});
});
test('an invitation signature cannot start a deletion',async()=>{
 const {status,calls}=await run({purpose:''});assert.equal(status,403);assert.deepEqual(calls,[]);
});
test('an empty or malformed claim never reaches the provider',async()=>{
 const empty=await run({claimed:null});assert.deepEqual(empty.body,{claimed:0});assert.equal(empty.calls.length,1);
 const malformed=await run({claimed:'../settings'});assert.equal(malformed.status,503);assert.equal(malformed.calls.length,1);
});
test('a rejected, lost or unproven deletion is not reported as deleted',async()=>{
 for(const outcome of [{deleted:new Response('',{status:500})},{deleted:new Error('private upstream detail')},{readback:new Response('',{status:200})},{readback:new Error('private upstream detail')}]){
  const {status,body}=await run(outcome);assert.equal(status,503);assert.deepEqual(body,{error:'TEMPORARY_FAILURE'});
 }
});
