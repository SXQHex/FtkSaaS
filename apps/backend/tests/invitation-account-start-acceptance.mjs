import test,{resources} from './p07-diagnostics.mjs';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {lifecycleFixture} from './crm-lifecycle-fixture.mjs';
import {authUser,must,call,context} from './api-client.mjs';
import {newUuidV7 as id} from '../scripts/uuid.mjs';
import {timedFetch} from './request-diagnostics.mjs';

test('Invited person without an account only sets a password',async t=>{
 const {env}=context(),guard=resources(t),db=await guard.connect(env.DB_URL);
 const {org,center,api}=await lifecycleFixture(t);
 const anonymous={jwt:env.ANON_KEY},address=label=>`${label}-${id()}@ftksaas.invalid`,password=()=>randomBytes(24).toString('base64url')+'aA1!';
 const invite=async(email,role)=>{
  const {primary_id:person}=await api('person_create_v1',{display_name:'Synthetic invited person',contacts:[{kind:'email',value:email}]});
  const {job_id}=await api('account_access_send_v1',{person_id:person});
  if(role)await api('center_manager_assign_v1',{person_id:person});
  // The raw token exists only inside the sealed email; give this row a known one.
  const token=randomBytes(32).toString('hex');
  const {invitation_id}=(await db.query('select invitation_id from private.invitation_deliveries where job_id=$1',[job_id])).rows[0];
  await db.query('update core.invitations set token_hash=$2 where id=$1',[invitation_id,createHash('sha256').update(token).digest('hex')]);
  return {person,token,invitation_id};
 };
 const open=async token=>(await call(anonymous,'account_invitation_get_v1',{token})).result;
 const start=async token=>(await call(anonymous,'account_invitation_password_start_v1',{token})).result;
 const auth=async(path,body,jwt,method='POST')=>{const res=await timedFetch('invite.native',env.API_URL+'/auth/v1/'+path,{method,headers:{apikey:env.ANON_KEY,'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{})},body:JSON.stringify(body)});return {status:res.status,body:await res.json()};};
 const verify=proof=>auth('verify',{type:proof.verification_type,token_hash:proof.token_hash});
 const login=(email,secret)=>auth('token?grant_type=password',{email,password:secret});
 const users=async email=>(await db.query('select id,email_confirmed_at,encrypted_password from auth.users where lower(email)=$1',[email])).rows;
 const mail=async email=>{const res=await timedFetch('invite.mailbox',env.MAILPIT_URL+'/api/v1/messages?limit=1000');return (await res.json()).messages.filter(m=>m.To.some(x=>x.Address.toLowerCase()===email)).map(m=>m.Subject);};
 const refused=(result,code)=>{assert.equal(result.ok,false);assert.equal(result.error.code,code);};
 const finish=async(email,token,secret)=>{
  const proof=await start(token);assert.equal(proof.ok,true,JSON.stringify(proof));assert.equal(proof.data.email,email);
  const session=await verify(proof.data);assert.equal(session.status,200);
  const jwt=session.body.access_token;
  const updated=await auth('user',{password:secret},jwt,'PUT');assert.equal(updated.status,200,JSON.stringify(updated.body));
  return {jwt,proof:proof.data};
 };

 await t.test('a new address opens, sets a password and receives its assigned role without a confirmation email',async()=>{
  const email=address('invited-new'),{person,token}=await invite(email,'center_manager');
  const seen=await open(token);
  assert.equal(seen.ok,true,JSON.stringify(seen));
  assert.deepEqual({email:seen.data.email,roles:seen.data.roles,state:seen.data.account_state},{email,roles:['center_manager'],state:'password_required'});
  assert(seen.data.organization_name&&seen.data.center_name);
  assert.equal((await users(email)).length,0,'opening creates nothing');
  const secret=password(),{jwt,proof}=await finish(email,token,secret);
  assert.notEqual((await verify(proof)).status,200,'the native proof is single use');
  await must({jwt},'account_access_accept_v1',{token},id());
  assert.equal((await users(email)).length,1);assert.equal((await login(email,secret)).status,200);
  assert.deepEqual((await db.query("select role from core.role_assignments where org_id=$1 and person_id=$2 and scope_center_id=$3 and state='active'",[org,person,center])).rows.map(x=>x.role),['center_manager']);
  assert.deepEqual(await mail(email),['Parolanız değiştirildi'],'only the existing native password notice is sent; no confirmation or recovery email');
  refused(await open(token),'INVITATION_UNAVAILABLE');refused(await start(token),'INVITATION_UNAVAILABLE');
 });

 await t.test('an interrupted start can be repeated and keeps one account',async()=>{
  const email=address('invited-retry'),{token}=await invite(email);
  assert.equal((await verify((await start(token)).data)).status,200);
  assert.equal((await open(token)).data.account_state,'password_required');
  await Promise.all([start(token),start(token)]);
  const secret=password();await finish(email,token,secret);
  assert.equal((await users(email)).length,1);assert.equal((await login(email,secret)).status,200);
  assert.equal((await open(token)).data.account_state,'sign_in_required');refused(await start(token),'INVALID_STATE_TRANSITION');
 });

 await t.test('a password from an unverified signup never survives the invited person',async()=>{
  const email=address('invited-squatted'),{token}=await invite(email),planted=password();
  assert.equal((await auth('signup',{email,password:planted})).status,200);const [before]=await users(email);assert.equal(before.email_confirmed_at,null);
  assert.equal((await open(token)).data.account_state,'password_required');
  assert.equal((await verify((await start(token)).data)).status,200);
  assert.notEqual((await login(email,planted)).status,200,'rejected even before the new password is set');
  const secret=password();await finish(email,token,secret);
  assert.notEqual((await login(email,planted)).status,200);assert.equal((await login(email,secret)).status,200);
  assert.notEqual((await users(email))[0].id,before.id);
 });

 await t.test('an existing account keeps its password and must sign in with the invited address',async()=>{
  const member=await authUser('invited-existing'),{token}=await invite(member.email);
  assert.equal((await open(token)).data.account_state,'sign_in_required');refused(await start(token),'INVALID_STATE_TRANSITION');
  assert.equal((await login(member.email,member.password)).status,200);
  const other=await authUser('invited-other');refused((await call(other,'account_access_accept_v1',{token},id())).result,'INVITATION_UNAVAILABLE');
  assert.equal((await open(token)).ok,true,'a wrong account does not consume the invitation');
  await must(member,'account_access_accept_v1',{token},id());
 });

 await t.test('unknown, expired, revoked and replaced links give one answer and create no account',async()=>{
  refused(await open('0'.repeat(64)),'INVITATION_UNAVAILABLE');refused((await call(anonymous,'account_invitation_get_v1',{token:'short'})).result,'VALIDATION_FAILED');
  const email=address('invited-closed'),{person,token,invitation_id}=await invite(email);
  await db.query("update core.invitations set expires_at=now()-interval '1 second' where id=$1",[invitation_id]);
  refused(await open(token),'INVITATION_UNAVAILABLE');refused(await start(token),'INVITATION_UNAVAILABLE');
  await db.query("update core.invitations set expires_at=now()+interval '1 day' where id=$1",[invitation_id]);assert.equal((await open(token)).ok,true);
  await api('account_access_send_v1',{person_id:person});refused(await start(token),'INVITATION_UNAVAILABLE');
  assert.equal((await users(email)).length,0);
 });

 await t.test('the service RPC is not reachable with a public or user key',async()=>{
  for(const key of [env.ANON_KEY,(await authUser('invited-rpc')).jwt])for(const name of ['account_invitation_get_v1','account_invitation_password_start_v1']){
   const res=await timedFetch('invite.rpc_denied',env.API_URL+'/rest/v1/rpc/'+name,{method:'POST',headers:{authorization:'Bearer '+key,apikey:env.ANON_KEY,'Content-Profile':'api_v1','content-type':'application/json'},body:JSON.stringify({p_request:{token:'0'.repeat(64)},p_actor_auth_id:null,p_session_id:null,p_ids:[],p_aux:null})});
   await res.arrayBuffer();assert([401,403,404].includes(res.status));
  }
 });
});
