import {isRecord,parseJson} from './edge-json.ts';
export type Env=(name:string)=>string|undefined;
const enc=new TextEncoder();
const hex=(bytes:ArrayBuffer)=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
export const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const reply=(status:number,value:unknown)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
async function signature(key:string,value:string){
 const hmac=await crypto.subtle.importKey('raw',enc.encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(await crypto.subtle.sign('HMAC',hmac,enc.encode(value)));
}
function equal(a:string,b:string){if(a.length!==b.length)return false;let difference=0;for(let i=0;i<a.length;i++)difference|=a.charCodeAt(i)^b.charCodeAt(i);return difference===0;}
// Checks a tick signed by the database. The purpose prefix keeps a signature
// made for one operation from being accepted by another.
export async function openWorkerTick(req:Request,env:Env,now:number,purpose=''){
 const serviceKey=env('SUPABASE_SERVICE_ROLE_KEY'),base=env('SUPABASE_URL'),signingKey=env('FTK_INVITATION_TICK_SECRET');
 if(!serviceKey||!base||!signingKey||!/^[a-f0-9]{64}$/.test(signingKey))return reply(503,{error:'SERVICE_UNAVAILABLE'});
 const raw=await req.text();if(raw.length>256)return reply(400,{error:'VALIDATION_FAILED'});
 let request:unknown;try{request=parseJson(raw);}catch{return reply(400,{error:'VALIDATION_FAILED'});}
 if(!isRecord(request)||Object.keys(request).length!==1||typeof request.request_id!=='string'||!uuid.test(request.request_id))return reply(400,{error:'VALIDATION_FAILED'});
 const at=req.headers.get('x-ftk-worker-time')??'',provided=req.headers.get('x-ftk-worker-signature')??'';
 if(!/^\d{10}$/.test(at)||Math.abs(now/1000-Number(at))>30||!/^[a-f0-9]{64}$/.test(provided))return reply(403,{error:'FORBIDDEN'});
 if(!equal(provided,await signature(signingKey,purpose+at+'.'+request.request_id)))return reply(403,{error:'FORBIDDEN'});
 return {serviceKey,base,request:{request_id:request.request_id}};
}
