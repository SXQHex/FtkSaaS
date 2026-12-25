import {isRecord,responseJson} from './edge-json.ts';
type Rpc=(request:{client_api_version:1;request_id:string;token:string})=>Promise<unknown>;
type Result={error:string}|{data:unknown};
const knownErrors=new Set(['INVITATION_UNAVAILABLE','INVALID_STATE_TRANSITION','TEMPORARY_FAILURE']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Neither operation accepts a password. Starting returns one short-lived native
// proof for the invited address; the client gives it and the password to Auth.
export async function accountInvitation(operation:string,request:{request_id:string;token:string},base:string,key:string,rpc:Rpc,send:typeof fetch=fetch):Promise<Result>{
 const response=await rpc({client_api_version:1,request_id:request.request_id,token:request.token});
 if(!isRecord(response))throw Error('INVALID_INVITATION_RPC');
 if(typeof response.error==='string'&&knownErrors.has(response.error))return {error:response.error};
 if(operation==='account_invitation_get_v1'&&isRecord(response.data))return {data:response.data};
 const native=response.native;
 if(operation!=='account_invitation_password_start_v1'||!isRecord(native)||typeof native.email!=='string'||typeof native.step!=='string')throw Error('INVALID_INVITATION_RPC');
 const admin=(path:string,method:string,body?:unknown)=>send(base+'/auth/v1/admin/'+path,{method,headers:{authorization:'Bearer '+key,apikey:key,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
 const link=async(type:'invite'|'recovery')=>{
  // Admin link generation sends no email.
  const res=await admin('generate_link','POST',{type,email:native.email});
  if(!res.ok){await res.body?.cancel();return null;}
  const out=await responseJson(res);
  return isRecord(out)&&typeof out.hashed_token==='string'&&out.hashed_token.length>0?out.hashed_token:null;
 };
 if(native.step==='replace'){
  if(typeof native.user_id!=='string'||!uuid.test(native.user_id))throw Error('INVALID_INVITATION_RPC');
  const removed=await admin('users/'+native.user_id,'DELETE');await removed.body?.cancel();
  if(!removed.ok&&removed.status!==404)return {error:'TEMPORARY_FAILURE'};
 }else if(native.step!=='create'&&native.step!=='verify')throw Error('INVALID_INVITATION_RPC');
 // An invited native user has no password. A concurrent attempt may already
 // have created it, so the recovery proof below decides the outcome.
 if(native.step!=='verify')await link('invite');
 const proof=await link('recovery');
 return proof?{data:{email:native.email,token_hash:proof,verification_type:'recovery'}}:{error:'TEMPORARY_FAILURE'};
}
