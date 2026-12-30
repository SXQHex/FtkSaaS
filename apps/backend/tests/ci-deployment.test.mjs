import {missingCalendarConfiguration} from '../scripts/calendar-configuration-plan.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {project,backendEntrypoint,backendEntrypointMatches,unchangedEdge,unchangedResendWebhook,unchangedCalendarGateway,resendWebhookSmoke,hostedSmoke,sameMigration,migrationPlan,migrationBody,migrationBatch} from '../scripts/ci/deploy-development.mjs';
import {deploymentSource,resolveAcceptedSource,revalidateDeployment,trustedDeliveryRun,filterSupabaseDelivery,resolveDeployment,previousReceipt} from '../scripts/ci/deployment-source.mjs';
import fs,{mkdtempSync,rmSync} from 'node:fs';
import {backendUnchanged} from '../scripts/ci/source.mjs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {repositoryRoot} from '../scripts/paths.mjs';
import {valid,scopedGithub,candidateProofFixture} from './ci-fixtures.mjs';
import {execFileSync} from 'node:child_process';

process.chdir(repositoryRoot);

test('unchanged Edge requires trusted source/entrypoint receipt and live version/JWT/entrypoint match',()=>{
 const previous={success:true,project,edge_version:3,edge_source_sha256:'hash',edge_entrypoint_path:backendEntrypoint},edge={version:3,status:'ACTIVE',verify_jwt:true,entrypoint_path:backendEntrypoint};
 assert(unchangedEdge(previous,edge,'hash'));
 for(const [p,e,h] of [[null,edge,'hash'],[{...previous,success:false},edge,'hash'],[{...previous,project:'other'},edge,'hash'],[previous,{...edge,version:4},'hash'],[previous,{...edge,verify_jwt:false},'hash'],[previous,edge,'changed']])assert(!unchangedEdge(p,e,h));
 for(const [p,e] of [[previous,{...edge,status:'FAILED'}],[{...previous,edge_entrypoint_path:undefined},edge],[{...previous,edge_entrypoint_path:'supabase/functions/backend-v1/index.ts'},edge],[previous,{...edge,entrypoint_path:'supabase/functions/backend-v1/index.ts'}]])assert(!unchangedEdge(p,e,'hash'));
 const deployed='file:///tmp/user_fn_project_function_109/source/'+backendEntrypoint;
 assert(unchangedEdge(previous,{...edge,entrypoint_path:deployed},'hash'));
 for(const value of [undefined,null,3,{},'invalid',backendEntrypoint+'.map',backendEntrypoint.replace('backend-v1','other'),deployed.replace('index.js','index.ts'),deployed.replace('file:','https:'),deployed.replace('file:///','file://remote/'),deployed+'?version=1',deployed+'#index.js']){
  assert(!backendEntrypointMatches(value));assert(!unchangedEdge(previous,{...edge,entrypoint_path:value},'hash'));
 }
});

test('Resend deployment reuse requires its own source/version receipt and dedicated non-JWT configuration',()=>{
 const previous={success:true,project,resend_webhook_version:3,resend_webhook_source_sha256:'hash'},edge={version:3,status:'ACTIVE',verify_jwt:false};
 assert(unchangedResendWebhook(previous,edge,'hash'));
 for(const [p,e,h] of [[null,edge,'hash'],[previous,undefined,'hash'],[{...previous,success:false},edge,'hash'],[{...previous,project:'other'},edge,'hash'],[previous,{...edge,version:4},'hash'],[previous,{...edge,verify_jwt:true},'hash'],[previous,{...edge,status:'FAILED'},'hash'],[previous,edge,'changed']])assert(!unchangedResendWebhook(p,e,h));
});
test('calendar transport has independent exact-source proof and initializes only absent configuration',()=>{
 const previous={success:true,project,calendar_gateway_version:3,calendar_gateway_source_sha256:'hash'},edge={version:3,status:'ACTIVE',verify_jwt:false};
 assert(unchangedCalendarGateway(previous,edge,'hash'));
 for(const [p,e,h] of [[null,edge,'hash'],[previous,undefined,'hash'],[{...previous,project:'other'},edge,'hash'],[previous,{...edge,version:4},'hash'],[previous,{...edge,verify_jwt:true},'hash'],[previous,edge,'changed']])assert(!unchangedCalendarGateway(p,e,h));
 const secrets=missingCalendarConfiguration([]);assert.equal(secrets.length,3);
 assert.match(secrets.find(s=>s.name==='FTK_CALENDAR_SIGNING_KEY').value,/^[a-f0-9]{64}$/);
 assert.deepEqual(missingCalendarConfiguration(secrets.map(s=>({name:s.name,value:'existing-hash'}))),[]);
 const one=missingCalendarConfiguration(secrets.filter(s=>s.name!=='FTK_CALENDAR_ORIGIN'));
 assert.deepEqual(one,[{name:'FTK_CALENDAR_ORIGIN',value:'https://'+project+'.supabase.co/functions/v1/personal-calendar'}]);
 assert.throws(()=>missingCalendarConfiguration({}),/Invalid calendar configuration inventory/);
});

test('hosted webhook smoke rejects the JWT gateway failure and accepts only provider signature rejection without credentials',async()=>{
 for(const status of [403,401,200,503]){
  const checks=[];let calls=0;
  const probe=resendWebhookSmoke((name,passed)=>{checks.push({name,passed});assert(passed);},async(url,options)=>{
   calls++;assert.equal(url,'https://'+project+'.supabase.co/functions/v1/resend-webhook');
   assert.equal(options.headers.authorization,undefined);assert.equal(options.headers.apikey,undefined);
   assert.equal(options.method,'POST');return new Response('{}',{status});
  });
  if(status===403)await probe;else await assert.rejects(probe);
  assert.equal(calls,1);assert.equal(checks.length,1);assert.equal(checks[0].passed,status===403);
 }
});

test('hosted smoke checks real request sequence and cleans its exact UUID even on a failed assertion',async()=>{
 const original=globalThis.fetch;
 const expected=['synthetic_user_created','public_invalid_login_rejected','trusted_invalid_password_rejected','real_auth_login','auth_edge_rpc_account','organizations_read','calendar_configuration_ready','nonexistent_finance_resource_rejected','direct_rpc_rejected','invalid_jwt_rejected','logout','revoked_session_rejected'];
 try{for(const captchaEnabled of [false,true])for(const failure of [null,...expected]){
  let id,password,deleted=false,loggedOut=false,accountRemoved=false;const checks=[];
  globalThis.fetch=async(url,options)=>{
   const body=options.body?JSON.parse(options.body):null;
   const response=(check,status,data)=>({status:failure===check?500:status,text:async()=>JSON.stringify(data)});
   if(url.endsWith('/auth/v1/admin/users')){id=body.id;password=body.password;assert.equal(body.email_confirm,true);return response('synthetic_user_created',200,{id});}
   if(url.includes('/auth/v1/admin/users/')){assert(url.endsWith(id));assert(accountRemoved);deleted=true;return response('cleanup',200,{});}
   if(url.includes('/auth/v1/token?')){
    assert.equal(body.email,'cd-'+id+'@example.invalid');
    if(options.headers.apikey==='synthetic-public'){
     assert.equal(options.headers.Authorization,undefined);assert(body.password!==password);
     return response('public_invalid_login_rejected',400,{error_code:captchaEnabled?'captcha_failed':'invalid_credentials'});
    }
    assert.equal(options.headers.apikey,'synthetic-admin');assert.equal(options.headers.Authorization,'Bearer synthetic-admin');
    return body.password===password?response('real_auth_login',200,{access_token:'synthetic-jwt',user:{id}}):response('trusted_invalid_password_rejected',400,{error_code:'invalid_credentials'});
   }
   if(url.endsWith('/auth/v1/logout')){loggedOut=true;return response('logout',204,{});}
   if(url.includes('/rest/v1/rpc/'))return response('direct_rpc_rejected',403,{code:'42501'});
   if(options.headers.Authorization==='Bearer invalid-jwt')return response('invalid_jwt_rejected',401,{});
   if(url.endsWith('/account_get_v1')){
    assert.equal(options.headers.Authorization,'Bearer synthetic-jwt');assert.equal(options.headers.apikey,'synthetic-public');
    return loggedOut?response('revoked_session_rejected',401,{ok:false,error:{code:'AUTH_REQUIRED'}}):response('auth_edge_rpc_account',200,{ok:true,data:{id:'synthetic-account'}});
   }
   if(url.endsWith('/organizations_list_v1'))return response('organizations_read',200,{ok:true});
   if(url.endsWith('/calendar_links_get_v1'))return response('calendar_configuration_ready',200,{ok:true,data:{service_ready:true}});
   if(url.endsWith('/finance_get_v1'))return response('nonexistent_finance_resource_rejected',200,{ok:false,error:{code:'NOT_FOUND'}});
   throw Error('Unexpected hosted request');
  };
  const api=async()=>[{type:'publishable',api_key:'synthetic-public'},{name:'service_role',api_key:'synthetic-admin'}];
  const sql=async(query)=>{assert(query.includes(id));if(query.startsWith('do $ftk_smoke_cleanup$')){assert(query.includes('delete from private.p07_profiles where account_id in (select id from core.accounts where auth_user_id='));assert(query.indexOf('delete from private.p07_profiles')<query.indexOf('delete from core.accounts'));assert.equal(query.split(id).length-1,2);accountRemoved=true;return [];}assert(deleted);return [{accounts:0,users:0}];};
  const record=(name,passed)=>{checks.push({name,passed});assert(passed,name);};
  if(failure)await assert.rejects(hostedSmoke(api,sql,record),new RegExp(failure));else await hostedSmoke(api,sql,record);
  assert(accountRemoved&&deleted);
  const executed=failure?expected.slice(0,expected.indexOf(failure)+1):expected;
  assert.deepEqual(checks.map(c=>c.name),[...executed,'synthetic_fixture_removed']);
  assert.deepEqual(checks.filter(c=>!c.passed).map(c=>c.name),failure?[failure]:[]);
 }}finally{globalThis.fetch=original;}
});

test('CD accepts only current successful main full acceptance with every executed job',()=>{
 const v=valid();v.run={...v.run,path:'.github/workflows/backend.yml',event:'push',head_branch:'main',head_sha:'a'.repeat(40),repository:{full_name:'SXQHex/FtkSaaS'},head_repository:{full_name:'SXQHex/FtkSaaS'}};
 v.jobs=v.jobs.map(j=>({...j,head_sha:v.run.head_sha}));
 v.jobs.push({name:'source',status:'completed',conclusion:'success',run_id:5,run_attempt:1,head_sha:v.run.head_sha});
 const x={run:v.run,jobs:v.jobs,currentMain:v.run.head_sha,repository:'SXQHex/FtkSaaS',attempt:1};
 assert.equal(deploymentSource(x).deploy,true);
 assert.equal(deploymentSource({...x,currentMain:'b'.repeat(40)}).deploy,false);
 for(const mutate of [z=>z.run.event='pull_request',z=>z.run.path='.github/workflows/ci-full.yml',z=>z.run.head_repository.full_name='fork/repo',z=>z.run.conclusion='failure',z=>z.run.head_branch='feature',z=>z.attempt=2,z=>z.jobs.splice(2,1),z=>z.jobs[0].conclusion='skipped',z=>z.jobs.at(-1).head_sha='other']){const z=structuredClone(x);mutate(z);assert.throws(()=>deploymentSource(z));}
 const doc={name:'documentation',status:'completed',conclusion:'success',run_id:5,run_attempt:1,head_sha:v.run.head_sha,steps:[{name:'Documentation main acceptance (no full clean)',conclusion:'success'}]};
 assert.equal(deploymentSource({...x,jobs:[v.jobs.at(-1),doc]}).deploy,false);
});

test('CD catches up accepted runtime through docs-only main in either completion order and rejects runtime supersession',async()=>{
 const repo={owner:'SXQHex',repo:'FtkSaaS'},a='a'.repeat(40),b='b'.repeat(40),v=valid();
 const run={...v.run,path:'.github/workflows/backend.yml',event:'push',head_branch:'main',head_sha:a,repository:{full_name:'SXQHex/FtkSaaS'},head_repository:{full_name:'SXQHex/FtkSaaS'}};
 const source={name:'source',status:'completed',conclusion:'success',run_id:5,run_attempt:1,head_sha:a};
 const jobs=[...v.jobs.map(j=>({...j,head_sha:a})),source];
 const docs={...run,id:6,head_sha:b},docJobs=[{...source,run_id:6,head_sha:b},{name:'documentation',status:'completed',conclusion:'success',run_id:6,run_attempt:1,head_sha:b,steps:[{name:'Documentation main acceptance (no full clean)',conclusion:'success'}]}];
 let fullFinished=false,runtimeChanged=false,liveAttempt=1,conclusion='success';
 const github={rest:{
  git:{getRef:async()=>({data:{object:{sha:b}}}),getTree:async({tree_sha})=>({data:{tree:[{path:'README.md',mode:'100644',type:'blob',sha:tree_sha+'doc'},{path:'apps/backend/database/kernel.sql',mode:'100644',type:'blob',sha:runtimeChanged&&tree_sha===b?'changed':'same'}]}}),getBlob:async()=>({data:{encoding:'base64',content:Buffer.from('Safe documentation').toString('base64')}})},
  repos:{compareCommitsWithBasehead:async()=>({data:{status:'ahead'}})},
  actions:{getWorkflowRun:async()=>({data:{...run,run_attempt:liveAttempt,conclusion}}),listJobsForWorkflowRun:'jobs',listWorkflowRuns:async()=>({data:{workflow_runs:fullFinished?[run]:[]}})}},paginate:async()=>jobs};
 assert.equal((await resolveAcceptedSource(github,repo,docs,docJobs,b)).deploy,false);
 fullFinished=true;
 const afterFull=await resolveAcceptedSource(github,repo,run,jobs,b,1);
 assert.equal(afterFull.deploy,true);assert.equal(afterFull.sha,a);assert.equal(afterFull.expected_main,b);
 const afterDocs=await resolveAcceptedSource(github,repo,docs,docJobs,b);
 assert.equal(afterDocs.deploy,true);assert.equal(afterDocs.run_id,5);assert.equal(afterDocs.documentation_run_id,6);
 assert.equal((await revalidateDeployment(github,repo,afterDocs)).sha,a);
 liveAttempt=2;await assert.rejects(revalidateDeployment(github,repo,afterDocs),/attempt changed/);
 liveAttempt=1;conclusion='failure';await assert.rejects(revalidateDeployment(github,repo,afterDocs),/acceptance failed/);
 conclusion='success';runtimeChanged=true;
 assert.equal((await resolveAcceptedSource(github,repo,run,jobs,b,1)).deploy,false);
 await assert.rejects(revalidateDeployment(github,repo,afterDocs),/equivalence/);
});

test('migration readback accepts verbatim CLI chunks and MCP file but rejects drift or hidden SQL',()=>{
 const sql="-- frozen\nbegin;\nselect 'a; b';\n/* between */ select 2;\ncommit;\n";
 assert(sameMigration(sql,[sql]));
 const chunks=["-- frozen\nbegin","select 'a; b'","/* between */ select 2","commit"];
 assert(sameMigration(sql,chunks));
 for(const changed of [["begin","select 'a;b'","select 2","commit"],["begin","select 'a; b'","commit"],["begin","select 'a; b'","select 2","drop table x","commit"],[],null])assert(!sameMigration(sql,changed));
 const local=[{version:'1',sql},{version:'2',sql:'select 3;'}];
 assert.deepEqual(migrationPlan(local,[{version:'1',statements:chunks}]),[local[1]]);
 assert.throws(()=>migrationPlan(local,[{version:'3',statements:['select 3']}]),/mismatch/);
 assert.throws(()=>migrationPlan(local,[{version:'1',statements:['select 2']}]),/mismatch/);
 assert.throws(()=>migrationPlan(local,[{version:'1',statements:[sql]},{version:'1',statements:[sql]}]),/mismatch/);
});

test('migration history must match the start of the local sequence without gaps',()=>{
 const local=['1','3','6'].map(version=>({version,sql:'select '+version+';'}));
 const history=local.map(({version,sql})=>({version,statements:[sql]}));
 assert.deepEqual(migrationPlan(local,[]),local);
 assert.deepEqual(migrationPlan(local,history.slice(0,2)),local.slice(2));
 assert.deepEqual(migrationPlan(local,history),[]);
 assert.throws(()=>migrationPlan([local[0],local[0]],[]),/strictly increasing/);
 assert.throws(()=>migrationPlan([local[1],local[0]],[]),/strictly increasing/);
 assert.throws(()=>migrationPlan(local,[history[0],history[2]]),/expected 3, found 6/);
 assert.throws(()=>migrationPlan(local,history.slice(1)),/expected 1, found 3/);
 assert.throws(()=>migrationPlan(local,[history[1],history[0],history[2]]),/expected 1, found 3/);
});

test('atomic migration preparation keeps source bytes and rejects missing envelopes or changed history',()=>{
 const sql="-- frozen\nbegin;\nselect 'commit; and \\n';\ncommit;\n";
 assert.equal(migrationBody(sql),"-- frozen\n      \nselect 'commit; and \\n';\n       \n");
 for(const s of ['select 1;','begin;select 1;','select 1;commit;'])assert.throws(()=>migrationBody(s),/envelope/);
 const local=[{name:'20261021190000_probe.sql',version:'20261021190000',sql}];
 assert.equal(migrationBatch(local,[{version:local[0].version,name:'probe',statements:[sql]}]),null);
 assert.throws(()=>migrationBatch(local,[{version:local[0].version,statements:['select 2']}]),/mismatch/);
 assert.throws(()=>migrationBatch([{...local[0],name:'other.sql'}],[]),/identity/);
 // Every frozen repository migration must support the atomic transport.
 for(const name of fs.readdirSync('apps/backend/supabase/migrations'))if(name.endsWith('.sql'))assert(migrationBody(fs.readFileSync('apps/backend/supabase/migrations/'+name,'utf8')).trim(),name);
 const complex="-- 😀 Türkçe\nbegin;select 'begin;commit;it''s';commit;/* nested /* commit; */ begin; */begin;do $tag$begin perform 'commit;';end$tag$;select E'escaped\\\'commit;', \"commit;\";commit;";
 const transformed=migrationBody(complex);
 for(const preserved of ["-- 😀 Türkçe","'begin;commit;it''s'","/* nested /* commit; */ begin; */",'do $tag$begin perform \'commit;\';end$tag$;',"E'escaped\\\'commit;'",'"commit;"'])assert(transformed.includes(preserved),preserved);
 for(const invalid of ['begin;begin;commit;commit;','commit;','begin;select 1;commit;select 2;','begin;select $$unterminated;commit;','begin;/* unfinished','begin;select \'unfinished'])assert.throws(()=>migrationBody(invalid));
});

test('CD source equivalence accepts frontend progress only with unchanged backend and complete trees',async()=>{
 for(const [paths,options,expected] of [
  [['apps/web/page.tsx'],{},true],
  [['apps/web/page.tsx','README.md'],{},true],
  [['apps/web/page.tsx','apps/backend/database/kernel.sql'],{},false],
  [['pnpm-lock.yaml'],{},false],
  [['apps/web/page.tsx'],{truncated:true},false],
  [['packages/unknown/a.ts'],{},false]
 ]){const {github}=scopedGithub(paths,options);assert.equal(await backendUnchanged(github,{},'B','H'),expected);}
});

test('agent-only main marker skips CD with exact source binding and rejects malformed markers',async()=>{
 const v=valid(),sha='a'.repeat(40),run={...v.run,path:'.github/workflows/backend.yml',event:'push',head_branch:'main',head_sha:sha,repository:{full_name:'SXQHex/FtkSaaS'},head_repository:{full_name:'SXQHex/FtkSaaS'}};
 const source={name:'source',status:'completed',conclusion:'success',run_id:run.id,run_attempt:run.run_attempt,head_sha:sha};
 const marker={...source,name:'agents',steps:[{name:'Agent tooling only (no application acceptance)',conclusion:'success'}]};
 const input={run,jobs:[source,marker,{...source,name:'acceptance',conclusion:'skipped'}],currentMain:sha,repository:'SXQHex/FtkSaaS'};
 assert.deepEqual(deploymentSource(input),{deploy:false,reason:'Agent tooling only; no application acceptance',agents:true});
 assert.equal((await resolveAcceptedSource({}, {owner:'SXQHex',repo:'FtkSaaS'},run,input.jobs,sha)).agents,true);
 for(const mutate of [x=>x.jobs[1].conclusion='skipped',x=>x.jobs[1].run_attempt++,x=>x.jobs[1].run_id++,x=>x.jobs[1].head_sha='other',x=>x.jobs[1].steps=[],x=>x.jobs.push({...x.jobs[1]}),x=>x.jobs[0].conclusion='failure',x=>x.jobs[2].conclusion='success']){
  const x=structuredClone(input);mutate(x);assert.throws(()=>deploymentSource(x));
 }
 const workflow=fs.readFileSync('.github/workflows/backend.yml','utf8');
 assert(workflow.includes("if: needs.source.outputs.kind == 'agents'"));assert(workflow.includes('name: Agent tooling only (no application acceptance)'));
});

test('frontend scope marker cannot authorize CD or substitute for missing executed full jobs',()=>{
 const v=valid(),sha='a'.repeat(40),run={...v.run,path:'.github/workflows/backend.yml',event:'push',head_branch:'main',head_sha:sha,repository:{full_name:'SXQHex/FtkSaaS'},head_repository:{full_name:'SXQHex/FtkSaaS'}};
 const source={name:'source',status:'completed',conclusion:'success',run_id:run.id,run_attempt:run.run_attempt,head_sha:sha};
 const marker={...source,name:'frontend',steps:[{name:'Backend unchanged (no backend acceptance)',conclusion:'success'}]};
 const input={run,jobs:[source,marker],currentMain:sha,repository:'SXQHex/FtkSaaS'};
 assert.equal(deploymentSource(input).deploy,false);
 for(const mutate of [x=>x.jobs[1].conclusion='skipped',x=>x.jobs[1].run_attempt=9,x=>x.jobs[1].head_sha='other',x=>x.jobs[1].steps[0].conclusion='skipped']){
  const x=structuredClone(input);mutate(x);assert.throws(()=>deploymentSource(x));
 }
});

test('an accepted backend finishing after a frontend-only merge keeps its full proof and revalidates before CD writes',async()=>{
 const repo={owner:'SXQHex',repo:'FtkSaaS'},a='a'.repeat(40),b='b'.repeat(40),v=valid();
 const run={...v.run,path:'.github/workflows/backend.yml',event:'push',head_branch:'main',head_sha:a,repository:{full_name:'SXQHex/FtkSaaS'},head_repository:{full_name:'SXQHex/FtkSaaS'}};
 const jobs=[...v.jobs.map(j=>({...j,head_sha:a})),{name:'source',status:'completed',conclusion:'success',run_id:run.id,run_attempt:run.run_attempt,head_sha:a}];
 let backendChanged=false;
 const {github}=scopedGithub(['apps/web/page.tsx']);
 github.rest.git.getRef=async()=>({data:{object:{sha:b}}});
 github.rest.git.getTree=async({tree_sha})=>({data:{tree:[{path:'apps/web/page.tsx',type:'blob',mode:'100644',sha:tree_sha+'web'},{path:'apps/backend/database/kernel.sql',type:'blob',mode:'100644',sha:backendChanged&&tree_sha===b?'changed':'same'}]}});
 github.rest.repos.compareCommitsWithBasehead=async()=>({data:{status:'ahead'}});
 github.rest.actions.getWorkflowRun=async()=>({data:run});github.rest.actions.listJobsForWorkflowRun='jobs';github.paginate=async()=>jobs;
 const proof=await resolveAcceptedSource(github,repo,run,jobs,b,1);assert.equal(proof.deploy,true);assert.equal(proof.sha,a);assert.equal(proof.expected_main,b);
 assert.equal((await revalidateDeployment(github,repo,proof)).sha,a);
 backendChanged=true;await assert.rejects(revalidateDeployment(github,repo,proof),/equivalence/);
});

test('previous delivery receipts require a trusted main run and executed same-attempt deploy',()=>{
 const run={id:8,run_attempt:2,path:'.github/workflows/cd-development.yml',event:'workflow_run',head_branch:'main',head_sha:'a'.repeat(40),repository:{full_name:'SXQHex/FtkSaaS'},head_repository:{full_name:'SXQHex/FtkSaaS'},status:'completed',conclusion:'success'};
 const jobs=[{name:'deploy',run_id:8,run_attempt:2,head_sha:run.head_sha,status:'completed',conclusion:'success',steps:[{name:'Deliver accepted source and verify hosted backend',conclusion:'success'}]}];
 const v={run,jobs};assert(trustedDeliveryRun(run,jobs,'SXQHex/FtkSaaS'));
 for(const mutate of [v=>v.run.event='pull_request',v=>v.run.head_repository.full_name='fork/FtkSaaS',v=>v.run.repository.full_name='fork/FtkSaaS',v=>v.run.head_branch='feature',v=>v.jobs[0].conclusion='skipped',v=>v.jobs[0].run_attempt=1,v=>v.jobs[0].head_sha='other',v=>v.jobs[0].steps[0].conclusion='skipped',v=>v.jobs.push(structuredClone(v.jobs[0]))]){const x=structuredClone(v);mutate(x);assert(!trustedDeliveryRun(x.run,x.jobs,'SXQHex/FtkSaaS'));}
});

test('proof-only main authorizes CD only after candidate jobs are independently revalidated',async()=>{
 for(const rerun of [false,true]){
 const dir=mkdtempSync(join(tmpdir(),'ci-main-proof-'));
 try{
  const f=candidateProofFixture(dir,{rerun}),sha='a'.repeat(40),repository='synthetic/test';f.pr.merge_commit_sha=sha;
  const main={...f.v.run,id:20,run_attempt:1,path:'.github/workflows/backend.yml',event:'push',head_branch:'main',head_sha:sha,repository:{full_name:repository},head_repository:{full_name:repository}};
  const mainJobs=['source','acceptance'].map(name=>({name,run_id:20,run_attempt:1,head_sha:sha,status:'completed',conclusion:'success',steps:name==='acceptance'?[{name:'Main acceptance proof',conclusion:'success'}]:[]}));
  f.github.rest.actions.getWorkflowRun=async({run_id})=>({data:run_id===20?main:f.v.run});f.github.rest.git.getRef=async()=>({data:{object:{sha}}});
  const original=f.github.paginate;let broken=false;
  f.github.paginate=async(method,args)=>{
   if(method==='jobs'&&args.run_id===20)return mainJobs;
   const rows=await original(method,args);
   return broken&&method==='jobs'?rows.map(j=>j.name==='api-3'?{...j,conclusion:'skipped'}:j):rows;
  };
  const proof=await resolveAcceptedSource(f.github,f.repo,main,mainJobs,sha,1);assert(proof.deploy);assert(proof.proofRequired);assert.equal(proof.sha,sha);
  assert.equal((await revalidateDeployment(f.github,f.repo,proof)).sha,sha);
  broken=true;await assert.rejects(revalidateDeployment(f.github,f.repo,proof),/job/);
  const cd=fs.readFileSync('.github/workflows/cd-development.yml','utf8');assert(cd.includes('pull-requests: read'));assert(!cd.includes('statuses: write'));assert(!cd.includes('contents: write'));
 }finally{rmSync(dir,{recursive:true,force:true});}
 }
});

test('Historical retired V2 marker never deploys or searches historical runtime proofs; malformed markers fail closed',async()=>{
 const sha='a'.repeat(40);
 const run={id:8,path:'.github/workflows/backend.yml',event:'push',head_branch:'main',repository:{full_name:'x/y'},head_repository:{full_name:'x/y'},head_sha:sha,status:'completed',conclusion:'success',run_attempt:2};
 const job=name=>({name,run_id:8,run_attempt:2,head_sha:sha,status:'completed',conclusion:'success',steps:[{name:'V2 development only (no runtime acceptance)',conclusion:'success'}]});
 const jobs=[job('source'),job('v2-development')];
 assert.equal(deploymentSource({run,jobs,currentMain:sha,repository:'x/y'}).deploy,false);
 const unexpected=new Proxy({},{get(){throw Error('Historical search forbidden');}});
 assert.equal((await resolveAcceptedSource(unexpected,{owner:'x',repo:'y'},run,jobs,sha,2)).v2,true);
 const acceptance={...job('acceptance'),steps:[{name:'Main acceptance proof',conclusion:'success'}]};
 const skipped={...job('v2-development'),conclusion:'skipped',steps:[]};
 assert.equal(deploymentSource({run,jobs:[job('source'),acceptance,skipped],currentMain:sha,repository:'x/y'}).deploy,true);
 const frontend={...job('frontend'),steps:[{name:'Backend unchanged (no backend acceptance)',conclusion:'success'}]};
 assert.equal(deploymentSource({run,jobs:[job('source'),frontend,skipped],currentMain:sha,repository:'x/y'}).frontend,true);

 for(const mutate of [x=>x.push(x[1]),x=>x[1].conclusion='failure',x=>x[1].steps=[],x=>x[1].run_attempt=1]){const bad=structuredClone(jobs);mutate(bad);assert.throws(()=>deploymentSource({run,jobs:bad,currentMain:sha,repository:'x/y'}));}
});

test('Supabase delivery compares last successful delivery with accepted main, including deletions, renames and modes',async()=>{
 const base='a'.repeat(40),head='b'.repeat(40),repo={owner:'SXQHex',repo:'FtkSaaS'};
 const proof={deploy:true,sha:head,expected_main:head},previous={source:base};
 const edge={path:'apps/backend/supabase/functions/backend-v1/index.js',type:'blob',mode:'100644',sha:'edge'};
 const outside={path:'.github/workflows/backend.yml',type:'blob',mode:'100644',sha:'old'};
 const cases=[
  {before:[edge,outside],after:[{...outside,sha:'new'},edge],deploy:false},
  {before:[edge],after:[edge,{...outside,path:'docs/ci-policy.md'}],deploy:false},
  {before:[edge],after:[{...edge,sha:'new'}],deploy:true},
  {before:[{...edge,path:'apps/backend/supabase/functions/backend-v1/index.ts'}],after:[edge],deploy:true},
  {before:[edge],after:[],deploy:true},
  {before:[],after:[edge],deploy:true},
  {before:[edge],after:[{...edge,path:'docs/moved.ts'}],deploy:true},
  {before:[outside],after:[{...outside,path:edge.path}],deploy:true},
  {before:[edge],after:[{...edge,mode:'100755'}],deploy:true},
  {before:[edge],after:[{path:'apps/backend/supabase',type:'commit',mode:'160000',sha:'module'}],deploy:true}
 ];
 for(const c of cases){
  const github={rest:{git:{getTree:async({tree_sha})=>({data:{tree:tree_sha===base?c.before:c.after}})}}};
  assert.equal((await filterSupabaseDelivery(github,repo,proof,previous)).deploy,c.deploy);
 }
 const forbidden=new Proxy({},{get(){throw Error('Unexpected API request');}});
 assert.equal(await filterSupabaseDelivery(forbidden,repo,proof,undefined),proof);
 const skipped={deploy:false};assert.equal(await filterSupabaseDelivery(forbidden,repo,skipped,previous),skipped);
 for(const getTree of [async()=>({data:{truncated:true,tree:[]}}),async()=>({data:{}}),async()=>{throw Error('API unavailable');}]){
  await assert.rejects(filterSupabaseDelivery({rest:{git:{getTree}}},repo,proof,previous));
 }
});

test('Supabase source skips CI-only accepted main and preserves pending changes after failed delivery',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'ci-supabase-filter-'));
 try{
  const sha='b'.repeat(40),prior='a'.repeat(40),v=valid(),repository='SXQHex/FtkSaaS';
  const main={...v.run,path:'.github/workflows/backend.yml',event:'push',head_branch:'main',head_sha:sha,repository:{full_name:repository},head_repository:{full_name:repository}};
  const jobs=[...v.jobs.map(j=>({...j,head_sha:sha})),{name:'source',status:'completed',conclusion:'success',run_id:main.id,run_attempt:1,head_sha:sha}];
  const delivered={...main,id:8,path:'.github/workflows/cd-development.yml',event:'workflow_run',head_sha:prior};
  const deliveryJob={name:'deploy',run_id:8,run_attempt:1,head_sha:prior,status:'completed',conclusion:'success',steps:[{name:'Deliver accepted source and verify hosted backend',conclusion:'success'}]};
  fs.writeFileSync(join(dir,'development-delivery.json'),JSON.stringify({success:true,project:'gwyprhenabtpkbojephw',source:prior}));
  execFileSync('zip',['-q',join(dir,'receipt.zip'),'development-delivery.json'],{cwd:dir});const zip=fs.readFileSync(join(dir,'receipt.zip'));
  let changed=false,expired=false,missing=false,unavailable=false;
  const failed={...delivered,id:9,conclusion:'failure'};
  const github={rest:{actions:{getWorkflowRun:async({run_id})=>({data:run_id===5?main:run_id===9?failed:delivered}),listWorkflowRuns:async(args)=>{assert.equal(args.status,'success');return {data:{workflow_runs:[failed,delivered]}};},listJobsForWorkflowRun:'jobs',listWorkflowRunArtifacts:'artifacts',downloadArtifact:async()=>({data:zip})},git:{getRef:async()=>({data:{object:{sha}}}),getTree:async({tree_sha})=>{
   if(unavailable)throw Error('Tree unavailable');
   return {data:{tree:[{path:'apps/backend/supabase/config.toml',type:'blob',mode:'100644',sha:changed&&tree_sha===sha?'new':'same'},{path:'docs/ci-policy.md',type:'blob',mode:'100644',sha:tree_sha}]}};
  }}},paginate:async(method,args)=>{
   if(method==='jobs')return args.run_id===5?jobs:[deliveryJob];
   return missing?[]:[{id:10,name:'development-delivery-8-1',expired}];
  }};
  const context={repo:{owner:'SXQHex',repo:'FtkSaaS'},runId:10,payload:{workflow_run:main}};
  const output={};const core={setOutput(k,v){output[k]=v;},summary:{addRaw(){return this;},async write(){}}};
  await resolveDeployment(github,context,core);assert.equal(output.deploy,'false');assert.equal(output.sha,undefined);
  changed=true;await resolveDeployment(github,context,core);assert.equal(output.deploy,'true');assert.equal(output.sha,sha);
  unavailable=true;await assert.rejects(resolveDeployment(github,context,core),/Tree unavailable/);unavailable=false;
  expired=true;await assert.rejects(previousReceipt(github,context),/expired/);expired=false;
  missing=true;await assert.rejects(previousReceipt(github,context),/receipt/);missing=false;
  const originalGet=github.rest.actions.getWorkflowRun,originalPaginate=github.paginate;let pages=[];
  const skipped=Array.from({length:100},(_,i)=>({...delivered,id:100+i}));
  github.rest.actions.listWorkflowRuns=async({page})=>{pages.push(page);return {data:{workflow_runs:page===1?skipped:[delivered]}};};
  github.rest.actions.getWorkflowRun=async(args)=>args.run_id>=100?{data:skipped.find(r=>r.id===args.run_id)}:originalGet(args);
  let active=0,peak=0,skippedRunRefreshes=0;
  github.paginate=async(method,args)=>{
   if(method==='jobs'&&args.run_id>=100){
    active++;peak=Math.max(peak,active);await new Promise(resolve=>setImmediate(resolve));active--;return [];
   }
   return originalPaginate(method,args);
  };
  const refreshedGet=github.rest.actions.getWorkflowRun;
  github.rest.actions.getWorkflowRun=async(args)=>{
   if(args.run_id>=100)skippedRunRefreshes++;
   return refreshedGet(args);
  };
  assert.equal((await previousReceipt(github,context)).source,prior);assert.deepEqual(pages,[1,2]);
  assert(peak>1&&peak<=16);assert.equal(skippedRunRefreshes,0);
  pages=[];github.rest.actions.listWorkflowRuns=async({page})=>{pages.push(page);return {data:{workflow_runs:[delivered]}};};
  assert.equal((await previousReceipt(github,context)).source,prior);assert.deepEqual(pages,[1]);
  github.rest.actions.listWorkflowRuns=async()=>({data:{workflow_runs:[]}});
  assert.equal(await previousReceipt(github,context),undefined);
  await resolveDeployment(github,context,core);assert.equal(output.deploy,'true');
 }finally{rmSync(dir,{recursive:true,force:true});}
});


test('unchanged Supabase tree skips full backend proof lookup for docs-only main acceptance',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'ci-supabase-noop-'));
 try{
  const repo={owner:'SXQHex',repo:'FtkSaaS'},sha='b'.repeat(40),prior='a'.repeat(40),v=valid();
  const main={...v.run,id:5,path:'.github/workflows/backend.yml',event:'push',head_branch:'main',head_sha:sha,repository:{full_name:'SXQHex/FtkSaaS'},head_repository:{full_name:'SXQHex/FtkSaaS'}};
  const source={name:'source',run_id:5,run_attempt:1,head_sha:sha,status:'completed',conclusion:'success'};
  const docs={name:'documentation',run_id:5,run_attempt:1,head_sha:sha,status:'completed',conclusion:'success',steps:[{name:'Documentation main acceptance (no full clean)',conclusion:'success'}]};
  const previous={...main,id:8,path:'.github/workflows/cd-development.yml',event:'workflow_run',head_sha:prior};
  const job={name:'deploy',run_id:8,run_attempt:1,head_sha:prior,status:'completed',conclusion:'success',steps:[{name:'Deliver accepted source and verify hosted backend',conclusion:'success'}]};
  fs.writeFileSync(join(dir,'development-delivery.json'),JSON.stringify({success:true,project:'gwyprhenabtpkbojephw',source:prior}));
  execFileSync('zip',['-q',join(dir,'receipt.zip'),'development-delivery.json'],{cwd:dir});
  const zip=fs.readFileSync(join(dir,'receipt.zip'));
  let pending=false,historicalProofSearches=0,treesRead=0;
  const github={rest:{
   actions:{getWorkflowRun:async({run_id})=>({data:run_id===5?main:previous}),listWorkflowRuns:async({workflow_id})=>{
    if(workflow_id==='backend.yml'){historicalProofSearches++;return {data:{workflow_runs:[]}};}
    assert.equal(workflow_id,'cd-development.yml');return {data:{workflow_runs:[previous]}};
   },listJobsForWorkflowRun:'jobs',listWorkflowRunArtifacts:'artifacts',downloadArtifact:async()=>({data:zip})},
   git:{getRef:async()=>({data:{object:{sha}}}),getTree:async({tree_sha})=>{
    treesRead++;return {data:{tree:[{path:'apps/backend/supabase/config.toml',type:'blob',mode:'100644',sha:pending&&tree_sha===sha?'changed':'same'},{path:'docs/ci-policy.md',type:'blob',mode:'100644',sha:tree_sha}]}};
   }}
  },paginate:async(method,args)=>method==='jobs'?(args.run_id===5?[source,docs]:[job]):[{name:'development-delivery-8-1',id:10,expired:false}]};
  const context={repo,runId:10,payload:{workflow_run:main}};
  const output={},core={setOutput(k,v){output[k]=v;},summary:{addRaw(){return this;},async write(){}}};
  await resolveDeployment(github,context,core);
  assert.equal(output.deploy,'false');assert.equal(output.sha,undefined);
  assert.equal(historicalProofSearches,0);assert.equal(treesRead,2);
  pending=true;
  await resolveDeployment(github,context,core);
  assert.equal(output.deploy,'false');assert.equal(historicalProofSearches,1);
  // A pending Supabase delta cannot turn a documentation acceptance into deployment authority.
  assert.equal(output.sha,undefined);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('deployment never lists or writes Edge secrets and rejects missing calendar configuration',async()=>{
 const source=fs.readFileSync(new URL('../scripts/ci/deploy-development.mjs',import.meta.url),'utf8');
 assert(!source.includes("api('/secrets'"));assert(!source.includes('missingCalendarConfiguration'));
 const original=globalThis.fetch;let deleted=false,accountRemoved=false,authId;
 globalThis.fetch=async(url,options)=>{
  const response=(status,data)=>({status,text:async()=>JSON.stringify(data)});
  if(url.endsWith('/auth/v1/admin/users')){authId=JSON.parse(options.body).id;return response(200,{id:authId});}
  if(url.includes('/auth/v1/admin/users/')){deleted=true;return response(200,{});}
  if(url.includes('/auth/v1/token?'))return JSON.parse(options.body).password.endsWith('-wrong')?response(400,{error_code:'invalid_credentials'}):response(200,{access_token:'synthetic-jwt',user:{id:authId}});
  if(url.endsWith('/account_get_v1')||url.endsWith('/organizations_list_v1'))return response(200,{ok:true});
  if(url.endsWith('/calendar_links_get_v1'))return response(200,{ok:true,data:{service_ready:false}});
  throw Error('Unexpected request after missing calendar configuration');
 };
 const api=async()=>[{type:'publishable',api_key:'public'},{name:'service_role',api_key:'admin'}];
 const sql=async query=>{if(query.startsWith('do $ftk_smoke_cleanup$')){accountRemoved=true;return [];}return [{accounts:0,users:0}];};
 try{await assert.rejects(hostedSmoke(api,sql,(name,passed)=>{assert(passed,name);}),/calendar_configuration_ready/);assert(deleted&&accountRemoved);}finally{globalThis.fetch=original;}
});
