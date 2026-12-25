import {requireRecord,responseJson} from './edge-json.ts';
import {openWorkerTick,reply,uuid,type Env} from './worker-tick.ts';
// Deletes the one native Auth principal that a live database lease prepared.
// The provider transaction checks the lease and holds, and writes the proof.
// This response is only an operational signal and never completes a request.
export async function accountErasureTick(req:Request,env:Env,send:typeof fetch=fetch,now=Date.now()){
 try{
  const tick=await openWorkerTick(req,env,now,'account_erasure.');
  if(tick instanceof Response)return tick;
  const {base,serviceKey,request}=tick,origin=new URL(base).origin;
  const headers={authorization:'Bearer '+serviceKey,apikey:serviceKey,'content-type':'application/json'};
  const claim=await send(base+'/rest/v1/rpc/outbox_deliver_v1',{method:'POST',headers:{...headers,'Content-Profile':'api_v1'},
   body:JSON.stringify({p_request:request,p_actor_auth_id:null,p_session_id:null,p_ids:[],p_aux:{account_erasure_origin:origin}}),signal:AbortSignal.timeout(10000)});
  if(!claim.ok){await claim.body?.cancel();return reply(503,{error:'TEMPORARY_FAILURE'});}
  const {auth_user_id:principal}=requireRecord(await responseJson(claim));
  if(principal===null)return reply(200,{claimed:0});
  if(typeof principal!=='string'||!uuid.test(principal))return reply(503,{error:'TEMPORARY_FAILURE'});
  const endpoint=origin+'/auth/v1/admin/users/'+principal;
  const deleted=await send(endpoint,{method:'DELETE',headers,redirect:'error',body:JSON.stringify({should_soft_delete:false}),signal:AbortSignal.timeout(15000)});
  await deleted.body?.cancel();
  if(!deleted.ok)return reply(503,{error:'TEMPORARY_FAILURE'});
  const readback=await send(endpoint,{method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(5000)});
  await readback.body?.cancel();
  return readback.status===404?reply(200,{claimed:1,deleted:true}):reply(503,{error:'TEMPORARY_FAILURE'});
 }catch{return reply(503,{error:'TEMPORARY_FAILURE'});}
}
