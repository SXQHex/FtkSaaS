import {newUuidV7} from '../scripts/uuid.mjs';
import {signPublicRequest} from '../scripts/p04-public-ingress.mjs';
export const sessionLocationPath='/functions/v1/backend-v1/account_session_location_record_v1';
const codes=new Set(['AUTH_REQUIRED','SESSION_REVOKED','FORBIDDEN','TEMPORARY_FAILURE','SERVICE_UNAVAILABLE','VALIDATION_FAILED','CLIENT_UPDATE_REQUIRED','INTEGRITY_VIOLATION']);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const json=(value,status)=>Response.json(value,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
const failure=(code,status)=>json({ok:false,error:{code,retryable:code==='TEMPORARY_FAILURE',trace_id:newUuidV7()}},status);
const text=(value,max)=>{
 if(typeof value!=='string')return null;
 const clean=value.replace(/[\u0000-\u001f\u007f]/g,' ').trim();
 return clean?clean.slice(0,max):null;
};
async function boundedText(body){
 const reader=body?.getReader();if(!reader)throw Error('EMPTY');const parts=[];let bytes=0;
 for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>65536){await reader.cancel();throw Error('SIZE');}parts.push(value);}
 return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts));
}
// Cloudflare sets request.cf at its edge. The browser cannot supply these
// values; the IP is only part of the ingress signature and is never stored.
export function cloudflareLocation(cf){
 const country=typeof cf?.country==='string'&&/^[A-Z]{2}$/.test(cf.country)&&!['XX','T1'].includes(cf.country)?cf.country:null;
 const asn=Number.isSafeInteger(cf?.asn)&&cf.asn>0&&cf.asn<=4294967295?cf.asn:null;
 return {country,city:text(cf?.city,100),asn,provider:text(cf?.asOrganization,200)};
}
export async function forwardSessionLocation(req,env,fetcher,clientIp,cf){
 if(req.method!=='POST')return failure('VALIDATION_FAILED',405);
 const secret=env.FTK_PUBLIC_INGRESS_SECRET,key=env.FTK_PUBLIC_ANON_KEY;
 if(!secret||!key)return failure('SERVICE_UNAVAILABLE',503);
 let backend;try{backend=new URL(env.FTK_PUBLIC_BACKEND_ORIGIN);if(backend.protocol!=='https:'||backend.origin!==env.FTK_PUBLIC_BACKEND_ORIGIN)throw Error();}catch{return failure('SERVICE_UNAVAILABLE',503);}
 const authorization=req.headers.get('authorization')??'';
 if(!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization)||authorization.length>8192)return failure('AUTH_REQUIRED',401);
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')??''))return failure('VALIDATION_FAILED',400);
 let body;try{
  const input=JSON.parse(await boundedText(req.body));
  if(!input||input.client_api_version!==1||!uuid(input.request_id)||Object.keys(input).some(k=>!['client_api_version','request_id'].includes(k)))throw Error('INPUT');
  body=JSON.stringify({client_api_version:1,request_id:input.request_id,location:cloudflareLocation(cf)});
 }catch{return failure('VALIDATION_FAILED',400);}
 try{
  const signed=signPublicRequest(body,clientIp,secret,sessionLocationPath);
  const res=await fetcher(backend.origin+sessionLocationPath,{method:'POST',headers:{...signed,apikey:key,authorization,'content-type':'application/json'},body,signal:AbortSignal.timeout(30000)});
  const out=JSON.parse(await boundedText(res.body));
  if(res.status===200&&out.ok===true&&uuid(out.trace_id)&&out.data&&typeof out.data.recorded_at==='string')return json({ok:true,data:out.data,trace_id:out.trace_id},200);
  if(out.ok===false&&codes.has(out.error?.code)&&uuid(out.error.trace_id))return json({ok:false,error:{code:out.error.code,retryable:out.error.code==='TEMPORARY_FAILURE',trace_id:out.error.trace_id}},res.status);
  throw Error('ENVELOPE');
 }catch{return failure('TEMPORARY_FAILURE',503);}
}
