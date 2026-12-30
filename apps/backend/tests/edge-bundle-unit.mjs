import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Ajv from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {optimizeStandaloneValidators} from '../scripts/optimize-standalone-validators.mjs';
import * as validators from '../supabase/functions/backend-v1/validators.js';

test('Edge upload keeps JSON-encoded source within 4,999,999 bytes',()=>{
 const source=fs.readFileSync('supabase/functions/backend-v1/index.js','utf8');
 assert(Buffer.byteLength(JSON.stringify(source))<=4_999_999,'Edge API source upload exceeds budget');
});

test('Generated JavaScript gateway loads and retains typed method rejection',async()=>{
 const previous=globalThis.Deno;let handler;
 globalThis.Deno={serve:value=>{handler=value;},env:{get:()=>undefined}};
 try{
  await import('../supabase/functions/backend-v1/index.js');
  assert.equal(typeof handler,'function');
  const response=await handler(new Request('http://localhost/functions/v1/backend-v1/account_get_v1'));
  assert.equal(response.status,400);assert.equal(response.headers.get('content-type'),'application/json');
  const body=await response.json();assert(validators.failure_envelope(body));assert.equal(body.error.code,'VALIDATION_FAILED');
 }finally{if(previous===undefined)delete globalThis.Deno;else globalThis.Deno=previous;}
});

test('A malformed JSON body is a caller error, not a logged server failure',async()=>{
 const previous=globalThis.Deno,previousError=console.error;let handler;const logs=[];
 const env={SUPABASE_URL:'http://stack.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic',FTK_INVITATION_TICK_SECRET:'a'.repeat(64)};
 globalThis.Deno={serve:value=>{handler=value;},env:{get:name=>env[name]}};console.error=line=>logs.push(line);
 try{
  await import('../supabase/functions/backend-v1/index.js?malformed-json');
  const send=(operation,body)=>handler(new Request('http://localhost/functions/v1/backend-v1/'+operation,{method:'POST',body}));
  for(const body of ['{bad',''])for(const operation of ['account_get_v1','public_application_submit_v1']){
   const response=await send(operation,body),result=await response.json();
   assert.equal(response.status,400);assert(validators.failure_envelope(result));assert.equal(result.error.code,'VALIDATION_FAILED');assert.equal(result.error.retryable,false);
  }
  for(const operation of ['invitation_delivery_tick','account_erasure_tick'])assert.equal((await send(operation,'{bad')).status,400,operation);
  assert.deepEqual(logs,[]);
 }finally{console.error=previousError;if(previous===undefined)delete globalThis.Deno;else globalThis.Deno=previous;}
});

test('Page reads authenticate once, size one bank per read and contain a result that breaks its contract',async()=>{
 const previous=globalThis.Deno,previousFetch=globalThis.fetch,previousError=console.error;let handler;
 const id=n=>'01a29d63-2928-7161-9d02-'+String(n).padStart(12,'0'),user=id(1),seen=[];
 const env={SUPABASE_URL:'http://stack.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic'};
 const jwt='x.'+Buffer.from(JSON.stringify({sub:user,session_id:id(2),aal:'aal1'})).toString('base64url')+'.x';
 const refused={ok:false,error:{code:'FORBIDDEN',retryable:false,trace_id:id(3)}};
 const read=operation=>({operation,request:{client_api_version:1,request_id:id(4),...(operation==='account_get_v1'?{}:{page:{}})}});
 globalThis.Deno={serve:value=>{handler=value;},env:{get:name=>env[name]}};console.error=()=>{};
 globalThis.fetch=async(url,init)=>{
  const path=new URL(url).pathname,body=init?.body?JSON.parse(init.body):null;seen.push({path,body});
  if(path==='/auth/v1/user')return Response.json({id:user,factors:[]});
  if(path.endsWith('/page_reads_get_v1'))return Response.json({ok:true,trace_id:id(5),data:{results:[
   {operation:'account_get_v1',result:{ok:true,trace_id:id(6),data:{private_column:'leak'}}},{operation:'organizations_list_v1',result:refused}]}});
  return Response.json({accepted:true});
 };
 try{
  await import('../supabase/functions/backend-v1/index.js?page-reads');
  const send=reads=>handler(new Request('http://localhost/functions/v1/backend-v1/page_reads_get_v1',{method:'POST',headers:{authorization:'Bearer '+jwt},body:JSON.stringify({client_api_version:1,request_id:id(7),reads})}));
  const response=await send([read('account_get_v1'),read('organizations_list_v1')]),body=await response.json();
  assert.equal(response.status,200);assert.equal(body.ok,true);assert(validators.success_page_reads_get_v1(body));
  assert.equal(body.data.results[0].result.error.code,'INTEGRITY_VIOLATION');assert.doesNotMatch(JSON.stringify(body),/leak/);
  assert.deepEqual(body.data.results[1].result,refused);
  assert.equal(seen.filter(x=>x.path==='/auth/v1/user').length,1);
  const rpc=seen.filter(x=>x.path.endsWith('/page_reads_get_v1'));assert.equal(rpc.length,1);assert.equal(new Set(rpc[0].body.p_ids).size,65);
  assert.equal(seen.filter(x=>x.path.endsWith('/outbox_deliver_v1')).length,1);
  const before=seen.length,denied=await send([read('tracking_directory_get_v1')]);
  assert.equal((await denied.json()).error.code,'VALIDATION_FAILED');assert.equal(seen.length,before);
 }finally{globalThis.fetch=previousFetch;console.error=previousError;if(previous===undefined)delete globalThis.Deno;else globalThis.Deno=previous;}
});

test('A failed database call logs the trace id the caller received',async()=>{
 const previous=globalThis.Deno,previousFetch=globalThis.fetch,previousError=console.error;let handler;const logs=[];
 const id=n=>'01a29d63-2928-7161-9d02-'+String(n).padStart(12,'0'),user=id(1);
 const env={SUPABASE_URL:'http://stack.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic',FTK_CALENDAR_SESSION_URL_TEMPLATE:'https://calendar.invalid/org/{org_id}/sessions/{session_id}'};
 const jwt='x.'+Buffer.from(JSON.stringify({sub:user,session_id:id(2),aal:'aal1'})).toString('base64url')+'.x';
 globalThis.Deno={serve:value=>{handler=value;},env:{get:name=>env[name]}};console.error=line=>logs.push(JSON.parse(line));
 globalThis.fetch=async url=>new URL(url).pathname==='/auth/v1/user'?Response.json({id:user,factors:[]}):Response.json({message:'private statement timeout'},{status:500});
 try{
  await import('../supabase/functions/backend-v1/index.js?failed-rpc');
  const base={client_api_version:1,request_id:id(3)};
  for(const [operation,body] of [['account_get_v1',base],['calendar_feed_get_v1',{...base,token:'a'.repeat(64)}],
   ['file_upload_complete_v1',{...base,org_id:id(4),operation_key:id(5),file_id:id(6),checksum:'synthetic'}]]){
   logs.length=0;
   const response=await handler(new Request('http://localhost/functions/v1/backend-v1/'+operation,{method:'POST',headers:{authorization:'Bearer '+jwt},body:JSON.stringify(body)})),result=await response.json();
   assert.equal(response.status,503,operation+JSON.stringify(result));assert.equal(result.error.code,'TEMPORARY_FAILURE');
   assert.deepEqual(logs,[{event:'backend_unexpected_error',operation,trace_id:result.error.trace_id}]);
  }
 }finally{globalThis.fetch=previousFetch;console.error=previousError;if(previous===undefined)delete globalThis.Deno;else globalThis.Deno=previous;}
});

test('Standalone optimization preserves exact errors and live schema constants',()=>{
 const source=`
"use strict";
const schema0 = {"properties":{"value":{"enum":["one","two"],"default":"unused-marker"},"unused":{"type":"number"}}};
const schema1 = {"enum":["one","two"],"default":"dynamic-marker"};
function validate1(data){
 const instancePath = "";
 if (data?.checkDirective) return this;
 if (data === null) {
  validate1.errors = [{instancePath,schemaPath:"",keyword:"type",params:{type:"object"}}];
  return false;
 }
 if (data.branch !== undefined) return schema1[data.branch];
 if (!schema0.properties.value.enum.includes(data.value)) {
  validate1.errors = [
   {instancePath:instancePath+"/value",schemaPath:"#/properties/value/enum",keyword:"enum",params:{allowedValues:schema0.properties.value.enum}},
   {instancePath,schemaPath:"",keyword:"required",params:{missingProperty:"value"}}
  ];
  return false;
 }
 validate1.errors = null;
 return true;
}
module.exports = validate1;`;
 const load=code=>{const mod={};new Function('module',code)(mod);return mod.exports;};
 const optimized=optimizeStandaloneValidators(source);
 assert.doesNotMatch(optimized,/unused-marker/);
 assert.match(optimized,/dynamic-marker/);
 assert.match(optimized,/return rejectStandalone\(validate1,/);
 const reference=load(source),candidate=load(optimized);
 for(const payload of [null,{}, {value:'invalid'}, {value:'one'}, {branch:'default'}, {checkDirective:true}]){
  assert.equal(candidate(payload),reference(payload));
  assert.deepEqual(candidate.errors,reference.errors);
  assert.equal(JSON.stringify(candidate.errors),JSON.stringify(reference.errors));
 }
});

test('Standalone validators retain authoritative acceptance and reject malformed shared references',()=>{
 const contract=JSON.parse(fs.readFileSync('supabase/functions/backend-v1/contract.json'));
 const ajv=new Ajv({strict:false,allErrors:false});addFormats(ajv);ajv.addSchema(contract,'contract');
 const id='019ab111-1234-7000-8000-000000000001';
 const samples=[null,{},[],{ok:true,data:{},trace_id:id},{client_api_version:1,request_id:id},
  {client_api_version:1,request_id:id,org_id:id},
  {client_api_version:1,request_id:id,org_id:id,operation_key:id,lead_id:id,kind:'contact'},
  {ok:true,data:{operation_id:id,primary_id:id,replayed:false,related:[]},trace_id:id},
  {client_api_version:1,request_id:id,org_id:id,operation_key:id,read:true,all_unread:true},
  {client_api_version:1,request_id:id,org_id:id,operation_key:id,read:false,notifications:[{id,expected_version:1}]}];
 for(const operation of contract['x-contract'].operations)for(const kind of ['request','success']){
  const reference=ajv.getSchema('contract'+operation[kind].$ref),standalone=validators[kind+'_'+operation.name];
  for(const sample of samples){
   assert.equal(standalone(sample),reference(sample),kind+' '+operation.name);
   if(reference(sample)){
    assert(standalone(sample),operation.name+' valid control');
    for(const field of Object.keys(sample)){
     const missing={...sample};delete missing[field];
     for(const changed of [missing,{...sample,[field]:{}},{...sample,unexpected:true}])assert.equal(standalone(changed),reference(changed),operation.name+' '+field);
    }
   }
  }
 }
 assert(validators.request_account_get_v1(samples[4]));
 assert(validators.request_organization_get_v1(samples[5]));
 assert(validators.request_crm_activity_save_v1(samples[6]));
 assert(validators.success_crm_activity_save_v1(samples[7]));
 assert(!validators.success_crm_activity_save_v1({...samples[7],data:{...samples[7].data,primary_id:'not-a-uuid'}}));
 assert(!validators.request_account_get_v1({...samples[4],request_id:'not-a-uuid'}));
 assert(validators.request_notifications_read_set_v1(samples[8]));
 assert(validators.request_notifications_read_set_v1(samples[9]));
 assert(!validators.request_notifications_read_set_v1({...samples[8],notifications:samples[9].notifications}));
});
