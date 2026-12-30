import {v7} from 'uuid';
import {deliverTransactionalEmail,type Delivery} from './transactional-email.ts';
import {sendEmail} from './email-provider.ts';
import {isRecord,parseJson,requireRecord,responseJson} from './edge-json.ts';
import {openWorkerTick,reply,uuid,type Env} from './worker-tick.ts';
type Fetch=typeof fetch;
type Claim={job_id:string;org_id:string;invitation_id:string;lease_token:string;recipient:string;sealed_token:string;from_email:string;app_origin:string;api_key:string;catalog:{id:string;language:string;version:number;content:{title:string;text:string}}};
const enc=new TextEncoder();
async function unseal(value:string,serviceKey:string){
 const sealed=requireRecord(parseJson(value));
 if(typeof sealed.iv!=='string'||typeof sealed.cipher!=='string')throw Error('INVALID_SEALED_TOKEN');
 const decode=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 const key=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',enc.encode(serviceKey)),'AES-GCM',false,['decrypt']);
 const token=new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(sealed.iv)},key,decode(sealed.cipher)));
 if(!/^[a-f0-9]{64}$/.test(token))throw Error('INVALID_SEALED_TOKEN');return token;
}
function validClaim(x:unknown):x is Claim{
 if(!isRecord(x))return false;
 const catalog=isRecord(x.catalog)?x.catalog:null;
 const content=catalog&&isRecord(catalog.content)?catalog.content:null;
 return ['job_id','org_id','invitation_id'].every(k=>typeof x[k]==='string'&&uuid.test(x[k]))
  &&['lease_token','recipient','sealed_token','from_email','app_origin','api_key'].every(k=>typeof x[k]==='string'&&x[k].length>0)
  &&catalog!==null&&typeof catalog.id==='string'&&uuid.test(catalog.id)&&typeof catalog.language==='string'&&Number.isInteger(catalog.version)
  &&content!==null&&typeof content.title==='string'&&typeof content.text==='string'&&!/[\r\n]/.test(content.title)
  &&typeof x.recipient==='string'&&typeof x.from_email==='string'&&!/[\r\n]/.test(x.recipient+x.from_email)
  &&typeof x.app_origin==='string'&&/^https:\/\/[a-zA-Z0-9.-]+(?::[0-9]+)?$/.test(x.app_origin);
}
// Cron calls every 10 seconds: stop taking new work before the next call starts.
const tickBudgetMs=8000,maxTurns=100;
// Claims and sends one queued email. `more` says that another one is already due.
async function deliverOne(request_id:string,rpc:(body:unknown,aux:unknown)=>Promise<unknown>,serviceKey:string,send:Fetch):Promise<Delivery&{more:boolean}>{
 const claimed=requireRecord(await rpc({request_id},{invitation_phase:'claim'})),item=claimed._internal_invitation;
 const more=claimed.more===true;
 if(claimed._internal_email)return {...await deliverTransactionalEmail(claimed._internal_email,request_id,rpc,send),more};
 if(item===null)return {claimed:0,more};
 if(!validClaim(item))throw Error('INVALID_INVITATION_CLAIM');
 const command={request_id,job_id:item.job_id,org_id:item.org_id,lease_token:item.lease_token};
 let provider_reference:string|undefined,retryable=true,providerDown=false;
 try{
  const token=await unseal(item.sealed_token,serviceKey);
  const link=new URL('/invite',item.app_origin);link.hash=new URLSearchParams({token}).toString();
  // Immutable invitation + frozen sender/origin give byte-identical retry bodies.
  const payload={from:item.from_email,to:[item.recipient],subject:item.catalog.content.title,
   text:item.catalog.content.text.split('{{link}}').join(link.href)};
  const authorized=requireRecord(await rpc(command,{invitation_phase:'authorize'}));
  if(typeof authorized.authorized!=='boolean')throw Error('INVALID_INVITATION_AUTHORIZATION');
  if(authorized.authorized!==true){await rpc(command,{invitation_phase:'finish',retryable:false});return {claimed:1,more};}
  const outcome=await sendEmail({apiKey:item.api_key,idempotencyKey:'ftksaas-invitation/'+item.job_id,payload},send);
  if(outcome.state==='accepted')provider_reference=outcome.provider_reference;
  else{retryable=outcome.state!=='rejected';providerDown=retryable&&outcome.state!=='unauthorized';}
 }catch{ retryable=true;providerDown=true; /* Unknown provider outcome is retried only within the persisted 23h window. */ }
 await rpc(command,{invitation_phase:'finish',provider_reference,retryable});
 return {claimed:1,accepted:provider_reference!==undefined,providerDown,more};
}
// Native Cron's private operational transport. This does not establish a human
// Auth session or expose a new frontend operation. Request contains no job/PII.
export async function invitationTick(req:Request,env:Env,send:Fetch=fetch,now=Date.now()){
 try{
  const tick=await openWorkerTick(req,env,now);
  if(tick instanceof Response)return tick;
  const {serviceKey,base,request}=tick;
  const rpc=async(body:unknown,aux:unknown)=>{
   const res=await send(base+'/rest/v1/rpc/outbox_deliver_v1',{method:'POST',headers:{authorization:'Bearer '+serviceKey,apikey:serviceKey,'content-type':'application/json','Content-Profile':'api_v1'},
    body:JSON.stringify({p_request:body,p_actor_auth_id:null,p_session_id:null,p_ids:[],p_aux:aux}),signal:AbortSignal.timeout(10000)});
   if(!res.ok){await res.arrayBuffer();throw Error('DELIVERY_RPC_UNAVAILABLE');}return responseJson(res);
  };
  const total:Delivery={claimed:0},until=Date.now()+tickBudgetMs;
  // The first claim consumes the signed request id; each further claim brings its own to the replay fence.
  for(let request_id=request.request_id,turn=0;;request_id=v7()){
   const one=await deliverOne(request_id,rpc,serviceKey,send);
   total.claimed+=one.claimed;
   if(one.accepted!==undefined)total.accepted=one.accepted&&total.accepted!==false;
   if(!one.more||one.providerDown||++turn>=maxTurns||Date.now()>=until)return reply(200,total);
  }
 }catch{return reply(503,{error:'TEMPORARY_FAILURE'});}
}
