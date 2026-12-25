import {verifyRecordedReason} from './command-reasons.mjs';
import {measured,timedFetch} from './request-diagnostics.mjs';
import {invalidJsonResponseError} from '../scripts/native-runtime-diagnostics.mjs';
import {stackStatus,connect} from '../scripts/db.mjs';import {newUuidV7} from '../scripts/uuid.mjs';import {randomBytes} from 'node:crypto';import fs from 'node:fs';
async function responseJson(response,label){const body=await measured('http_body',label,()=>response.text());try{return JSON.parse(body);}catch{throw invalidJsonResponseError(response,label,Buffer.byteLength(body));}}
let cachedContext;export function context(){if(!cachedContext){const s=stackStatus();cachedContext={s,env:s.env};}return cachedContext;}
async function createAuthUser(label,email='dev+'+label+'-'+newUuidV7()+'@ftksaas.invalid'){const {env}=context();const password=randomBytes(30).toString('base64url');
 const a=await timedFetch('auth.create',env.API_URL+'/auth/v1/admin/users',{method:'POST',headers:{apikey:env.SERVICE_ROLE_KEY,authorization:'Bearer '+env.SERVICE_ROLE_KEY,'content-type':'application/json'},body:JSON.stringify({email,password,email_confirm:true,user_metadata:{display_name:label}})});
 if(!a.ok)throw new Error('Auth fixture creation failed: '+a.status);const user=await responseJson(a,'Auth fixture create');
 const t=await timedFetch('auth.password_login',env.API_URL+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:env.ANON_KEY,'content-type':'application/json'},body:JSON.stringify({email,password})});const session=await responseJson(t,'Auth fixture login');if(!t.ok)throw new Error('Auth login failed');
 return {id:user.id,email,password,jwt:session.access_token,session_id:JSON.parse(Buffer.from(session.access_token.split('.')[1],'base64url').toString()).session_id};
}
const contract=JSON.parse(fs.readFileSync('../../packages/api-contracts/schema/contract.json'));
async function apiCall(user,operation,body={},key){const {env}=context();const request={client_api_version:1,request_id:newUuidV7(),...body};if(key&&contract.$defs[contract['x-contract'].operations.find(o=>o.name===operation).request.$ref.split('/').at(-1)].properties.operation_key)request.operation_key=key;
 const res=await timedFetch(operation,env.API_URL+'/functions/v1/backend-v1/'+operation,{method:'POST',headers:{apikey:env.ANON_KEY,authorization:'Bearer '+user.jwt,'content-type':'application/json'},body:JSON.stringify(request),signal:AbortSignal.timeout(60000)});
 const result=await responseJson(res,operation);if(result.ok)await verifyRecordedReason(env.DB_URL,operation,request,result.data);return {result,request,status:res.status};
}
export async function must(user,operation,body={},key){const r=await call(user,operation,body,key);if(!r.result.ok)throw new Error(operation+': '+JSON.stringify(r.result));return r.result.data;}
async function createPlatformFixture(){const platform=await authUser('platform');const db=await connect();try{await db.query('insert into private.platform_operators(auth_user_id) values($1)',[platform.id]);const plan=newUuidV7();
 await db.query("insert into core.saas_plan_versions(id,name,effective_at,price_minor,currency,period,limits,features) values($1,'business',now(),1000,'TRY','monthly',$2,$3)",[plan,{entries:[{key:'active_students',value:500},{key:'centers',value:10},{key:'instructors',value:50}]},Array.from({length:33},(_,i)=>'F'+String(i+1).padStart(2,'0'))]);
 return {platform,plan};}finally{await db.end();}}

export const authUser=(label,email)=>measured('fixture','authUser',()=>createAuthUser(label,email));
export const call=(user,operation,body={},key)=>measured('api',operation,()=>apiCall(user,operation,body,key));
export const fixturePlatform=()=>measured('fixture','fixturePlatform',createPlatformFixture);

// Exercise real instructor credentials, including when a program spans many sessions.
export async function acceptSessionOffer(user,org_id,center_id,person_id,session_id){
 const scope={org_id,center_id,person_id};
 const list=await must(user,'instructor_offers_list_v1',{...scope,session_id,state:'pending',page:{}});
 if(list.total_count!==1)throw Error('Expected one pending offer for the selected lesson');
 const offer=list.items[0];
 return must(user,'instructor_offer_decide_v1',{...scope,offer_id:offer.id,expected_version:offer.version,decision:'accept'},newUuidV7());
}

// The Owner manages every center without an assignment. Checks that need the same
// organization reads without center authority run as an organization manager.
export async function becomeOrganizationManager(db,org,person){
 const successor=newUuidV7(),grant=newUuidV7();
 await db.query("insert into core.people(id,org_id,display_name,state) values($1,$2,'Synthetic interim owner','active')",[successor,org]);
 await db.query("insert into core.role_assignments(id,org_id,person_id,role,state,account_link_id) select $1,$2,$3,'org_manager','active',id from core.account_links where org_id=$2 and person_id=$3 and state='active'",[grant,org,person]);
 await db.query('update core.organizations set owner_person_id=$2 where id=$1 and owner_person_id=$3',[org,successor,person]);
 return async()=>{
  await db.query('update core.organizations set owner_person_id=$2 where id=$1 and owner_person_id=$3',[org,person,successor]);
  await db.query('delete from core.role_assignments where id=$1',[grant]);
  await db.query('delete from core.people where id=$1',[successor]);
 };
}
export async function asOrganizationManager(db,org,person,run){
 const restore=await becomeOrganizationManager(db,org,person);
 try{return await run();}finally{await restore();}
}
