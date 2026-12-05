// Runs in the existing isolated registry shard; no extra clean suite or shard.
import test from 'node:test';import assert from 'node:assert/strict';import pg from 'pg';import {createHash,randomBytes} from 'node:crypto';
import {authUser,fixturePlatform,must,call,context} from './api-client.mjs';import {connect} from '../scripts/db.mjs';import {newUuidV7 as key} from '../scripts/uuid.mjs';
import {tick} from '../scripts/p06-worker.mjs';
import * as validators from '../supabase/functions/backend-v1/validators.js';
test('P06 actual Auth/private CSV/preview/ledger/report/recovery/scoped worker acceptance',async t=>{
 const {platform,plan}=await fixturePlatform(),owner=await authUser('p06-owner'),staff=await authUser('p06-report'),stranger=await authUser('p06-stranger');
 const account=await must(owner,'account_get_v1'),staffAccount=await must(staff,'account_get_v1');
 const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'P06',initial_plan_id:plan},key())).primary_id;
 const center=(await must(owner,'center_create_v1',{org_id:org,name:'P06',timezone:'UTC'},key())).primary_id;
 const db=await connect(),files=[];let worker,trigger;const role='p06_w_'+key().replaceAll('-',''),password=randomBytes(24).toString('hex');
 const rows=async(q,a=[])=>(await db.query(q,a)).rows;const scope=b=>({org_id:org,center_id:center,...b});
 const mut=(op,b={},k=key(),u=owner)=>must(u,op,scope(b),k);
 const fail=async(op,b,code,u=owner,k=key())=>{const r=await call(u,op,scope(b),k);assert.equal(r.result.ok,false,JSON.stringify(r.result));assert.equal(r.result.error.code,code,JSON.stringify(r.result));};
 const bank=()=>Array.from({length:4096},key);
 const claim=async(limit=1)=>(await worker.query('select private.p06_jobs_claim($1,$2,$3) jobs',[org,bank(),limit])).rows[0].jobs;
 const invoke=async j=>{assert(validators['request_'+j.operation](j.request));const r=(await worker.query('select private.p06_worker_execute($1,$2,$3) result',[j.operation,j.request,bank()])).rows[0].result;if(r.ok)assert(validators['success_'+j.operation](r),JSON.stringify(r));return r;};
 const drain=async()=>{for(let n=0;n<10;n++){const jobs=await claim();if(!jobs.length)return;for(const j of jobs){const r=await invoke(j);assert(r.ok,JSON.stringify(r));}}throw Error('P06 worker did not drain within bounded fixture');};
 const skippedCsv=(u,job_id)=>fetch(context().env.API_URL+'/functions/v1/backend-v1/import_rows_list_v1?download=skipped_csv',{
  method:'POST',headers:{apikey:context().env.ANON_KEY,authorization:'Bearer '+u.jwt,'content-type':'application/json'},
  body:JSON.stringify(scope({client_api_version:1,request_id:key(),job_id,page:{}}))
 });
 const mapping={columns:['source_key','display_name','opening_debt_minor','currency'].map(target=>({source_column:target,target}))};
 let uploaded,job,preview,exportJob,creditProduct,staffPerson,counterpartCenter;
 const interval={starts_at:new Date(Date.now()-86400000).toISOString(),ends_at:new Date(Date.now()+86400000).toISOString()},filters={interval,center_ids:[center]};
 async function upload(text,checksum=createHash('sha256').update(text).digest('hex')){
  const file=await mut('import_upload_prepare_v1',{filename:'synthetic.csv',mime:'text/csv',bytes:Buffer.byteLength(text),checksum});files.push(file.file_id);
  const sent=await fetch(new URL(file.upload_url,context().env.API_URL),{method:'PUT',headers:{apikey:context().env.ANON_KEY,'content-type':'text/csv'},body:text});assert(sent.ok,'Private CSV upload HTTP '+sent.status);return file;
 }
 async function beginPreview(file,namespace='p06-fixture',map=mapping,k=key()){
  return mut('import_preview_v1',{file_id:file.file_id,mapping:map,source_namespace:namespace},k);
 }
 async function getPreview(id){const s=await must(owner,'job_status_get_v1',scope({job_id:id}));assert.equal(s.state,'succeeded');assert.equal(s.result_reference.type,'previews');return must(owner,'preview_get_v1',scope({preview_id:s.result_reference.id}));}
 try{
 const person=(await rows('select owner_person_id from core.organizations where id=$1',[org]))[0].owner_person_id;await mut('center_manager_assign_v1',{person_id:person});
 const payment=await mut('saas_payment_submit_v1',{amount_minor:'1000',currency:'TRY',reference:'synthetic p06',occurred_at:new Date().toISOString()});await mut('saas_payment_verify_v1',{payment_id:payment.primary_id,accepted:true},key(),platform);
 await db.query(`create role "${role}" login password '${password}'`);await db.query(`grant ftk_p06_worker to "${role}"`);await db.query('insert into private.p06_worker_scopes values($1,$2)',[role,org]);
 const u=new URL(context().env.DB_URL);u.username=role;u.password=password;worker=new pg.Client({connectionString:u.href});await worker.connect();
 await t.test('explicit config, tenant and import permission gates precede file/job writes',async()=>{
  await fail('import_upload_prepare_v1',{filename:'x.csv',mime:'text/csv',bytes:1,checksum:'0'.repeat(64)},'POLICY_NOT_CONFIGURED');
  await db.query('insert into private.p06_configuration values($1,2097152,5000,16777216)',[org]);
  await fail('import_upload_prepare_v1',{filename:'x.csv',mime:'text/csv',bytes:1,checksum:'0'.repeat(64)},'NOT_FOUND',stranger);
  await fail('import_upload_prepare_v1',{filename:'x.csv',mime:'application/pdf',bytes:1,checksum:'0'.repeat(64)},'VALIDATION_FAILED');
  await assert.rejects(worker.query('select * from core.people'),/permission denied/);await assert.rejects(worker.query('select * from private.p06_jobs'),/permission denied/);
  const human=await call(owner,'import_rows_process_v1',scope({job_id:key(),lease_token:'x'.repeat(64)}),key());assert.equal(human.result.error.code,'FORBIDDEN');
 });
 await t.test('report enqueue shares the organization lock and preserves its write fence',async()=>{
  const transaction=await connect();
  try{
   await db.query('begin');
   await db.query('select id from core.organizations where id=$1 for share',[org]);
   await transaction.query('begin');
   await transaction.query("set local lock_timeout='250ms'");
   await transaction.query("set local request.jwt.claim.role='service_role'");
   const request=scope({client_api_version:1,request_id:key(),operation_key:key(),report:'collections_debts',filters});
   const enqueue=async()=> (await transaction.query(
    'select api_v1.report_export_start_v1($1,$2,$3,$4,$5) as response',
    [request,owner.id,owner.session_id,Array.from({length:64},key),{verified_aal:'aal1'}],
   )).rows[0].response;
   const started=await enqueue();
   assert.equal(started.ok,true);
   assert.equal((await enqueue()).data.job_id,started.data.job_id);
   const {rows:[outbox]}=await transaction.query(
    "select count(*)::int as jobs from core.outbox_jobs where org_id=$1 and id=$2 and kind='p06.report' and state='pending'",
    [org,started.data.job_id],
   );
   assert.equal(outbox.jobs,1);
   await db.query('rollback');
   await assert.rejects(db.query('select id from core.organizations where id=$1 for update nowait',[org]),{code:'55P03'});
  }finally{
   await db.query('rollback');
   try{await transaction.query('rollback');}finally{await transaction.end();}
  }
 });
 const csv='source_key,display_name,opening_debt_minor,currency\r\n'+Array.from({length:27},(_,i)=>`r${i},"Synthetic ${i}",100,TRY`).join('\r\n')+'\r\ninvalid,"Bad amount",bad,TRY\r\n';
 await t.test('actual bytes/checksum and strict CSV precede an idempotent technical job',async()=>{
  const wrong=await upload(csv,'0'.repeat(64));const before=(await rows('select count(*)::int n from core.import_jobs where org_id=$1',[org]))[0].n;
  await fail('import_preview_v1',{file_id:wrong.file_id,mapping,source_namespace:'bad-checksum'},'VALIDATION_FAILED');assert.equal((await rows('select count(*)::int n from core.import_jobs where org_id=$1',[org]))[0].n,before);
  uploaded=await upload(csv);
  await mut('file_upload_complete_v1',{file_id:uploaded.file_id,checksum:createHash('sha256').update(csv).digest('hex')});
  const complete=await must(owner,'management_state_get_v1',scope({operation:'file_upload_complete_v1',selector:{operation:'file_upload_complete_v1',key:{file_id:uploaded.file_id}}}));assert.equal(complete.items[0].state,'ready');
  const k=key(),a=await beginPreview(uploaded,'p06-fixture',mapping,k);job=a.job_id;assert.equal((await beginPreview(uploaded,'p06-fixture',mapping,k)).job_id,job);
  const status=await must(owner,'operation_status_get_v1',{org_id:org,operation:'import_preview_v1',key:k});assert.equal(status.result_available,true);assert.equal(status.result_reference.id,job);
  await fail('import_preview_v1',{file_id:uploaded.file_id,mapping,source_namespace:'changed'},'IDEMPOTENCY_PAYLOAD_MISMATCH',owner,k);
  const direct=await fetch(context().env.API_URL+'/storage/v1/object/authenticated/ftksaas-imports/'+org+'/'+uploaded.file_id,{headers:{apikey:context().env.ANON_KEY,authorization:'Bearer '+owner.jwt}});assert.equal(direct.ok,false);
  await drain();assert.equal((await rows('select count(*)::int n from core.people where org_id=$1',[org]))[0].n,1);assert.equal((await rows('select count(*)::int n from core.debts where org_id=$1',[org]))[0].n,0);preview=await getPreview(job);assert.equal(preview.import_summary.new_people,27);assert.equal(preview.import_summary.invalid_rows,1);assert.equal(preview.import_summary.opening_debt_totals[0].amount_minor,'2700');
  const list=await must(owner,'import_rows_list_v1',scope({job_id:job,page:{limit:50}}));assert.equal(list.items.length,28);assert.equal(list.items.filter(x=>x.state==='invalid').length,1);assert.equal('payload' in list.items[0],false);
 });
 await t.test('completed preview offers neither an apply summary nor a skipped row download',async()=>{
  const page=await mut('import_rows_list_v1',{job_id:job,page:{limit:1},include_apply_summary:true});
  assert.equal(page.apply_summary,undefined);assert.equal((await skippedCsv(owner,job)).status,404);
 });
 await t.test('simultaneous export commands share one receipt and preserve the expired operation key',async()=>{
  const body={report:'collections_debts',filters,format:'csv'},operation='report_export_start_v1',operationKey=key();
  const [first,second]=await Promise.all([mut(operation,body,operationKey),mut(operation,body,operationKey)]);
  assert.equal(first.job_id,second.job_id);
  const receipts=await rows(`select id,business_reference,result from core.operation_receipts
   where org_id=$1 and operation=$2 and key_hash=encode(extensions.digest($3,'sha256'),'hex')`,[org,operation,operationKey]);
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].business_reference,first.job_id);
  await drain();
  await db.query("update core.operation_receipts set result_expires_at=clock_timestamp()-interval '1 second' where id=$1",[receipts[0].id]);
  const status=await must(owner,'operation_status_get_v1',{org_id:org,operation,key:operationKey});
  assert.equal(status.status,'result_expired');
  assert.equal(status.result_available,false);
  await fail(operation,body,'OPERATION_RESULT_EXPIRED',owner,operationKey);
  await fail(operation,{...body,columns:['count']},'IDEMPOTENCY_PAYLOAD_MISMATCH',owner,operationKey);
  assert.deepEqual(await rows('select id,business_reference,result from core.operation_receipts where id=$1',[receipts[0].id]),receipts);
 });
 await t.test('an expired preview copy cannot authorize an import while its cleanup is delayed',async()=>{
  const [copy]=await rows('select expires_at::text as expiry from private.p06_previews where preview_id=$1',[preview.id]);
  try{
   await db.query("update private.p06_previews set expires_at=statement_timestamp()-interval '1 second' where preview_id=$1",[preview.id]);
   await fail('preview_get_v1',{preview_id:preview.id},'NOT_FOUND');
   await fail('import_apply_v1',{preview:{id:preview.id,token:preview.token}},'PREVIEW_STALE');
   assert.equal((await rows('select count(*)::int n from private.p06_previews where preview_id=$1',[preview.id]))[0].n,1);
  }finally{await db.query('update private.p06_previews set expires_at=$2 where preview_id=$1',[preview.id,copy.expiry]);}
 });
 await t.test('preview dependency changes reject apply; late audit failure rolls back the whole batch',async()=>{
  await db.query('update private.p06_configuration set max_import_rows=4999 where org_id=$1',[org]);await fail('import_apply_v1',{preview:{id:preview.id,token:preview.token}},'PREVIEW_STALE');await db.query('update private.p06_configuration set max_import_rows=5000 where org_id=$1',[org]);
  await mut('import_apply_v1',{preview:{id:preview.id,token:preview.token}});
  const stale=(await claim())[0];await db.query('update private.p06_configuration set max_import_rows=4999 where org_id=$1',[org]);const fenced=await invoke(stale);assert.equal(fenced.error.code,'PREVIEW_STALE');await db.query('update private.p06_configuration set max_import_rows=5000 where org_id=$1',[org]);await db.query('update core.outbox_jobs set next_attempt_at=clock_timestamp() where id=$1',[job]);
  const j=(await claim())[0];assert(j);trigger='p06_fail_'+key().replaceAll('-','');
  await db.query(`create function private.${trigger}() returns trigger language plpgsql as $$begin if new.org_id='${org}'::uuid and new.action='import_rows_process_v1' then raise exception 'synthetic late audit failure' using errcode='23514';end if;return new;end$$`);await db.query(`create trigger ${trigger} before insert on core.audit_events for each row execute function private.${trigger}()`);
  try{const r=await invoke(j);assert.equal(r.ok,false);assert.equal(r.error.code,'INTEGRITY_VIOLATION');assert.equal((await rows('select count(*)::int n from core.people where org_id=$1',[org]))[0].n,1);assert.equal((await rows('select count(*)::int n from private.p06_sources where org_id=$1',[org]))[0].n,0);assert.equal((await rows("select count(*)::int n from core.operation_receipts where org_id=$1 and key_hash=encode(extensions.digest($2::text,'sha256'),'hex')",[org,j.request.operation_key]))[0].n,0);}
  finally{await db.query(`drop trigger ${trigger} on core.audit_events`);await db.query(`drop function private.${trigger}()`);trigger=null;}
  await db.query('update core.outbox_jobs set next_attempt_at=clock_timestamp() where id=$1',[job]);const fresh=(await claim())[0];await assert.rejects(invoke(j),/FORBIDDEN/);assert((await invoke(fresh)).ok);assert.deepEqual(await invoke(fresh),await invoke(fresh));await drain();
  assert.equal((await rows('select count(*)::int n from core.people where org_id=$1',[org]))[0].n,28);assert.equal((await rows('select count(*)::int n from core.debts where org_id=$1',[org]))[0].n,27);
 });
 await t.test('final apply summary spans pages and skipped CSV uses live file and owner authority',async()=>{
  const page=await mut('import_rows_list_v1',{job_id:job,page:{limit:1},state:'invalid',include_apply_summary:true});
  assert.equal(page.items.length,1);
  assert.deepEqual(page.apply_summary,{total_rows:28,applied_rows:27,skipped_rows:1,failed_rows:0,replayed_rows:0});
  const csv=await skippedCsv(owner,job);assert.equal(csv.status,200);assert.match(csv.headers.get('cache-control'),/no-store/);
  assert.equal((await csv.text()).split('\r\n').filter(Boolean).length,2);
  assert(!(await skippedCsv(stranger,job)).ok);
  await db.query("update core.import_jobs set state='failed' where id=$1",[job]);
  await db.query("update core.outbox_jobs set state='failed' where id=$1",[job]);
  try{assert.deepEqual((await mut('import_rows_list_v1',{job_id:job,page:{},include_apply_summary:true})).apply_summary,page.apply_summary);}
  finally{
   await db.query("update core.import_jobs set state='succeeded' where id=$1",[job]);
   await db.query("update core.outbox_jobs set state='succeeded' where id=$1",[job]);
  }
  await db.query("update core.files set expires_at=clock_timestamp()-interval '1 second' where id=$1",[uploaded.file_id]);
  try{assert.equal((await skippedCsv(owner,job)).status,404);}
  finally{await db.query('update core.files set expires_at=null where id=$1',[uploaded.file_id]);}
 });
 await t.test('re-upload dedupe preserves successful rows and rejects changed source payloads',async()=>{
  const repeat=await beginPreview(uploaded);await drain();const p=await getPreview(repeat.job_id);assert.equal(p.import_summary.replayed_rows,27);assert.equal(p.import_summary.new_people,0);await mut('import_apply_v1',{preview:{id:p.id,token:p.token}});await drain();
  const result=await mut('import_rows_list_v1',{job_id:repeat.job_id,page:{limit:1},include_apply_summary:true});
  assert.deepEqual(result.apply_summary,{total_rows:28,applied_rows:0,skipped_rows:1,failed_rows:0,replayed_rows:27});
  assert.equal((await rows('select count(*)::int n from core.people where org_id=$1',[org]))[0].n,28);assert.equal((await rows('select count(*)::int n from core.debts where org_id=$1',[org]))[0].n,27);
  const changed=await upload('source_key,display_name,opening_debt_minor,currency\nr0,Changed,100,TRY\n');const next=await beginPreview(changed);await drain();const rs=await must(owner,'import_rows_list_v1',scope({job_id:next.job_id,page:{}}));assert.equal(rs.items[0].error_code,'IDEMPOTENCY_PAYLOAD_MISMATCH');
 });
 await t.test('opening rights and independent debt use existing ledgers without a cash movement or email merge',async()=>{
  creditProduct=(await mut('product_publish_v1',{terms:{name:'P06 source package',kind:'credits',booking_mode:'flexible',credits:10,price_minor:'1000',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'credit_ratio'},scopes:[{scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:['lesson']}]}})).primary_id;
  const start=new Date(Date.now()-86400000).toISOString().slice(0,10),end=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
  const headers=['source_key','display_name','email','opening_credits','opening_credit_value_minor','opening_debt_minor','currency','product_version_ref','start_date','end_date'];const opening=await upload(headers.join(',')+'\nopen-1,Opening learner,synthetic@ftksaas.invalid,3,1000,200,TRY,'+creditProduct+','+start+','+end+'\n');
  const before=(await rows('select count(*)::int n from core.cash_movements where org_id=$1',[org]))[0].n;
  const next=await beginPreview(opening,'p06-opening',{columns:headers.map(target=>({source_column:target,target}))});await drain();const p=await getPreview(next.job_id);await mut('import_apply_v1',{preview:{id:p.id,token:p.token}});await drain();
  const rs=await must(owner,'import_rows_list_v1',scope({job_id:next.job_id,page:{}}));assert.equal(rs.items[0].state,'applied',JSON.stringify(rs));const sale=rs.items[0].created_references.find(x=>x.type==='sales');assert(sale);
  assert.equal((await rows("select sum(quantity)::int n from core.entitlement_movements where org_id=$1 and sale_id=$2 and kind='grant'",[org,sale.id]))[0].n,3);assert.equal((await rows('select count(*)::int n from core.cash_movements where org_id=$1',[org]))[0].n,before);
  assert.equal((await rows('select private.credit_available($1,$2)::int n',[org,sale.id]))[0].n,3);assert.equal((await rows('select net_minor::text n from core.sales where id=$1',[sale.id]))[0].n,'1000');
 });
 await t.test('occurred occupancy, working-hours resource denominator and single-center counterpart movement stay visible',async()=>{
  const day=new Date(Date.now()-86400000).toISOString().slice(0,10),next=new Date(Date.parse(day)+86400000).toISOString().slice(0,10),discipline=key(),session=key(),room=key();
  await db.query("insert into core.disciplines(id,org_id,name,state) values($1,$2,'P06 reports','active')",[discipline,org]);await db.query("insert into core.center_disciplines(id,org_id,center_id,discipline_id,state) values($1,$2,$3,$4,'active')",[key(),org,center,discipline]);await db.query("insert into core.rooms(id,org_id,center_id,name,state) values($1,$2,$3,'P06 room','active')",[room,org,center]);
  await db.query("insert into core.sessions(id,org_id,center_id,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state) values($1,$2,$3,$4,'group',$5,$6,4,6,'occurred','closed')",[session,org,center,discipline,day+'T09:00:00Z',day+'T10:00:00Z']);
  await db.query("insert into core.availability_rules(id,org_id,center_id,resource_kind,resource_id,weekdays,local_start,local_end,valid_from) values($1,$2,$3,'room',$4,array[1,2,3,4,5,6,7],'09:00','17:00',$5)",[key(),org,center,room,day]);
  await db.query("insert into core.availability_exceptions(id,org_id,center_id,resource_kind,resource_id,starts_at,ends_at,reason) values($1,$2,$3,'room',$4,$5,$6,'synthetic closure')",[key(),org,center,room,day+'T12:00:00Z',day+'T13:00:00Z']);
  await db.query("insert into core.resource_bookings(id,org_id,center_id,session_id,resource_kind,resource_id,starts_at,ends_at,state) values($1,$2,$3,$4,'room',$5,$6,$7,'active')",[key(),org,center,session,room,day+'T09:00:00Z',day+'T10:00:00Z']);
  const f={interval:{starts_at:day+'T00:00:00Z',ends_at:next+'T00:00:00Z'},center_ids:[center]};
  const occupancy=await must(owner,'report_get_v1',scope({report:'occupancy',filters:f,page:{}}));assert.equal(occupancy.rows.items.length,1);assert.equal(occupancy.rows.items[0].basis_count,4);
  const usage=await must(owner,'report_get_v1',scope({report:'resource_usage',filters:f,page:{}}));const used=usage.rows.items.find(x=>x.group_key==='resource:room:'+room);assert.equal(used.count,3600);assert.equal(used.basis_count,25200);assert.equal(used.ratio_bps,1428);
  const other=(await must(owner,'center_create_v1',{org_id:org,name:'P06 counterpart',timezone:'UTC'},key())).primary_id;counterpartCenter=other;
  await db.query("insert into private.settlement_movements(id,org_id,debtor_center_id,creditor_center_id,currency,amount_minor,open_minor,kind,operation_id) values($1,$2,$3,$4,'TRY',100,100,'accrual',$5)",[key(),org,center,other,key()]);
  const cross=await must(owner,'report_get_v1',scope({report:'cross_center_usage',filters,page:{}}));assert(cross.rows.items.some(x=>x.group_key==='outgoing_to:'+other&&x.center_id===center&&x.amount_minor==='100'));
 });
 await t.test('reports cover every authorized row and exact full-result totals; export is complete and authenticated',async()=>{
  const report=await must(owner,'report_get_v1',scope({report:'collections_debts',filters,page:{limit:1}}));assert.equal(report.rows.items.length,1);assert(report.rows.next_cursor);assert.equal(report.totals.find(x=>x.group_key==='outstanding_debt').amount_minor,'2900');
  const page=await must(owner,'report_get_v1',scope({report:'collections_debts',filters,page:{limit:1,cursor:report.rows.next_cursor}}));assert.notDeepEqual(page.rows.items,report.rows.items);
  await fail('report_get_v1',{report:'collections_debts',filters:{...filters,currency:'EUR'},page:{cursor:report.rows.next_cursor}},'VALIDATION_FAILED');
  for(const report of ['lesson_attendance','renewal','occupancy','resource_usage','earnings','crm_conversion','cross_center_usage'])await must(owner,'report_get_v1',scope({report,filters,page:{}}));
  const k=key();exportJob=(await mut('report_export_start_v1',{report:'collections_debts',filters,format:'csv'},k)).job_id;assert.equal((await mut('report_export_start_v1',{report:'collections_debts',filters,format:'csv'},k)).job_id,exportJob);await drain();
  const ref=await mut('report_file_get_v1',{job_id:exportJob});assert(!ref.download_path.includes('token='));
  const response=await fetch(context().env.API_URL+ref.download_path,{method:'POST',headers:{apikey:context().env.ANON_KEY,authorization:'Bearer '+owner.jwt,'content-type':'application/json'},body:JSON.stringify({client_api_version:1,request_id:key(),org_id:org,center_id:center,operation_key:key(),job_id:exportJob})});assert(response.ok);assert.match(response.headers.get('content-type'),/^text\/csv/);const csv=await response.text();assert.equal(csv.split('\r\n').filter(Boolean).length,29);assert.match(response.headers.get('cache-control'),/no-store/);
  assert.match(csv.split('\r\n')[0],/,subscriber_number$/);
  assert(csv.split('\r\n').slice(1).some(row=>row.endsWith(',\"1001\"')));
  assert.equal((await rows("select private.p06_csv_cell('=1+1') cell"))[0].cell,"\"'=1+1\"");
  const audit=await must(owner,'audit_list_v1',scope({subject:{type:'import_jobs',id:job},interval,page:{}}));assert(audit.items.length);assert(audit.items.every(x=>!JSON.stringify(x).includes('worker_role')));
 });
 await t.test('XREQ-086 report byte limit follows the authorized job and clears on retry',async()=>{
  const expected={key:'max_export_bytes',unit:'bytes',threshold:1};
  const {job_id:limitedJob}=await mut('report_export_start_v1',{report:'collections_debts',filters,format:'csv',columns:['group_key']});
  await db.query('update private.p06_configuration set max_export_bytes=1 where org_id=$1',[org]);
  try{
   const claimed=(await claim())[0];
   assert.equal(claimed.request.job_id,limitedJob);
   const rejected=await invoke(claimed);
   assert(validators.failure_envelope(rejected),JSON.stringify(rejected));
   assert.equal(rejected.error.retryable,true);
   assert.deepEqual(rejected.error.plan_limit,expected);
   const status=await mut('job_status_get_v1',{job_id:limitedJob});
   assert.equal(status.safe_error_code,'PLAN_LIMIT_REACHED');
   assert.deepEqual(status.plan_limit,expected);
   await fail('job_status_get_v1',{job_id:limitedJob},'NOT_FOUND',stranger);
  }finally{
   await db.query('update private.p06_configuration set max_export_bytes=16777216 where org_id=$1',[org]);
  }
  await db.query('update core.outbox_jobs set next_attempt_at=clock_timestamp() where id=$1',[limitedJob]);
  await drain();
  const recovered=await mut('job_status_get_v1',{job_id:limitedJob});
  assert.equal(recovered.state,'succeeded');
  assert.equal(recovered.safe_error_code,null);
  assert.equal(recovered.plan_limit,undefined);
 });
 await t.test('terminal report retry reuses original scope and creates one fresh job',async()=>{
  const original={center_id:null,report:'collections_debts',filters:{...filters,center_ids:[]},format:'csv',columns:['group_key','amount_minor']};
  const old=(await mut('report_export_start_v1',original)).job_id,retry={center_id:null,retry_job_id:old};
  await fail('report_export_start_v1',retry,'OPERATION_IN_PROGRESS');
  await db.query("update core.outbox_jobs set state='retry_wait',attempts=1 where id=$1",[old]);
  await db.query("update core.report_jobs set state='retry_wait' where id=$1",[old]);
  await fail('report_export_start_v1',retry,'OPERATION_IN_PROGRESS');
  await db.query("update core.outbox_jobs set state='failed',attempts=3 where id=$1",[old]);
  const terminal=await rows(`select r.state publication,q.state technical,
   (private.p06_report_retry_source(p.job_id,p.org_id,p.center_id,p.person_id,p.account_id)).job_id retry_id
   from private.p06_jobs p join core.report_jobs r on r.org_id=p.org_id and r.id=p.job_id
   join core.outbox_jobs q on q.org_id=p.org_id and q.id=p.job_id where p.job_id=$1`,[old]);
  assert.deepEqual(terminal,[{publication:'retry_wait',technical:'failed',retry_id:old}]);
  await db.query("update core.report_jobs set state='failed' where id=$1",[old]);
  await fail('report_export_start_v1',{...retry,filters},'VALIDATION_FAILED');
  const k=key(),fresh=(await mut('report_export_start_v1',retry,k)).job_id;
  assert.notEqual(fresh,old);assert.equal((await mut('report_export_start_v1',retry,k)).job_id,fresh);
  await fail('report_export_start_v1',retry,'VERSION_CONFLICT');
  const [saved]=await rows("select request - 'request_id' - 'operation_key' as request from private.p06_jobs where job_id=$1",[fresh]);
  const [prior]=await rows("select request - 'request_id' - 'operation_key' as request from private.p06_jobs where job_id=$1",[old]);
  assert.deepEqual(saved,prior);assert.deepEqual(saved.request.filters.center_ids,[center,counterpartCenter].sort());await drain();
  assert.equal((await mut('job_status_get_v1',{center_id:null,job_id:old})).state,'failed');
  assert.equal((await mut('job_status_get_v1',{center_id:null,job_id:fresh})).state,'succeeded');
 });
 await t.test('opening credits settle consumed negative balances first without recreating attendance, earning or cash',async()=>{
  const target=(await rows("select person_id from private.p06_sources where org_id=$1 and source_namespace='p06-fixture' and source_key='r0'",[org]))[0].person_id,discipline=key();
  await db.query("insert into core.disciplines(id,org_id,name,state) values($1,$2,'P06 negative settlement','active')",[discipline,org]);await db.query("insert into core.center_disciplines(id,org_id,center_id,discipline_id,state) values($1,$2,$3,$4,'active')",[key(),org,center,discipline]);
  const policy=(await mut('policy_publish_v1',{center_id:null,key:'student_cancel_group',value:{kind:'cancellation',terms:{cutoff_minutes:0,before_cutoff:'release',after_cutoff:'release',no_show:'consume'}},effective_at:new Date(Date.now()-86400000).toISOString(),mandatory:false})).primary_id;
  const service=(await rows('select id from core.centers where org_id=$1 and id<>$2 order by id limit 1',[org,center]))[0].id;await db.query("insert into core.center_disciplines(id,org_id,center_id,discipline_id,state) values($1,$2,$3,$4,'active')",[key(),org,service,discipline]);await db.query("insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at) values($1,$2,$3,$4,'student','active',now())",[key(),org,service,target]);
  const oldAttendance=(await rows('select count(*)::int n from core.attendance_entries where org_id=$1',[org]))[0].n,oldEarnings=(await rows('select count(*)::int n from core.earnings where org_id=$1',[org]))[0].n;
  for(let i=0;i<4;i++){const session=key(),reservation=key(),local=i===0?service:center,at=new Date(Date.now()-(8-i)*86400000);await db.query("insert into core.sessions(id,org_id,center_id,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state) values($1,$2,$3,$4,'group',$5,$6,10,10,'occurred','closed')",[session,org,local,discipline,at,new Date(+at+3600000)]);await db.query("insert into core.reservations(id,org_id,center_id,session_id,person_id,mode,state,policy_version_id) values($1,$2,$3,$4,$5,'flexible','completed',$6)",[reservation,org,local,session,target,policy]);await db.query("insert into core.credit_deficits(id,org_id,person_id,reservation_id,quantity,state,center_id,discipline_id,session_id) values($1,$2,$3,$4,1,'consumed',$5,$6,$7)",[key(),org,target,reservation,local,discipline,session]);if(i===0)await db.query("insert into core.attendance_closures(id,org_id,center_id,session_id,revision,closed_by,closed_at,earnings_snapshot) values($1,$2,$3,$4,1,$5,now(),'[{\"performed\":true}]')",[key(),org,local,session,person]);}
  const headers=['source_key','display_name','person_ref','opening_credits','opening_credit_value_minor','opening_debt_minor','currency','product_version_ref','start_date','end_date'];const file=await upload(headers.join(',')+'\nnegative-open,Existing learner,'+target+',5,1000,100,TRY,'+creditProduct+','+new Date().toISOString().slice(0,10)+','+new Date(Date.now()+7*86400000).toISOString().slice(0,10)+'\n');
  const pending=await beginPreview(file,'p06-negative',{columns:headers.map(target=>({source_column:target,target}))});await drain();const p=await getPreview(pending.job_id);await mut('import_apply_v1',{preview:{id:p.id,token:p.token}});await drain();const result=await must(owner,'import_rows_list_v1',scope({job_id:pending.job_id,page:{}}));assert.equal(result.items[0].state,'applied',JSON.stringify(result));const sale=result.items[0].created_references.find(x=>x.type==='sales');assert(sale);assert.equal((await rows('select private.credit_available($1,$2)::int n',[org,sale.id]))[0].n,1);assert.equal((await rows("select amount_minor::text amount from private.settlement_movements where org_id=$1 and source_sale_id=$2 and kind='accrual'",[org,sale.id]))[0].amount,'100');assert.equal((await rows("select count(*)::int n from core.credit_deficits where org_id=$1 and person_id=$2 and state='settled'",[org,target]))[0].n,4);
  assert.equal((await rows('select count(*)::int n from core.attendance_entries where org_id=$1',[org]))[0].n,oldAttendance);assert.equal((await rows('select count(*)::int n from core.earnings where org_id=$1',[org]))[0].n,oldEarnings);assert.equal((await rows('select count(*)::int n from core.cash_movements where org_id=$1',[org]))[0].n,0);
 });
 await t.test('separate workers lease two jobs in one tenant while closure and grant revocation wait',async()=>{
  const jobs=[];
  for(let i=0;i<2;i++)jobs.push((await mut('report_export_start_v1',{report:'collections_debts',filters,format:'csv'})).job_id);
  const peer=new pg.Client({connectionString:u.href,statement_timeout:4000});await peer.connect();
  try{
   await worker.query('begin');const [first]=await claim();
   await peer.query('begin');
   const [second]=(await peer.query('select private.p06_jobs_claim($1,$2,1) jobs',[org,bank()])).rows[0].jobs;
   assert.deepEqual(new Set([first.request.job_id,second.request.job_id]),new Set(jobs));
   await assert.rejects(db.query('select id from core.organizations where id=$1 for update nowait',[org]),{code:'55P03'});
   await assert.rejects(db.query('select db_role from private.p06_worker_scopes where db_role=$1 and org_id=$2 for update nowait',[role,org]),{code:'55P03'});
   await peer.query('commit');await worker.query('commit');
   // These independent publications can run together. The queue and each CSV stay paired.
   await worker.query('begin');const a=await invoke(first);assert.equal(a.ok,true);
   const b=(await peer.query('select private.p06_worker_execute($1,$2,$3) result',[second.operation,second.request,bank()])).rows[0].result;
   assert.equal(b.ok,true);await worker.query('commit');
   assert.equal((await rows('select count(*)::int n from private.p06_export_files where job_id=any($1)',[jobs]))[0].n,2);
  }finally{await worker.query('rollback');await peer.query('rollback');await peer.end();}
 });
 await t.test('revocation during a lifecycle lock wait finishes before the worker can take another job',async()=>{
  const [pid]=(await worker.query('select pg_backend_pid() id')).rows;
  let attempt;
  await db.query('begin');
  try{
   await db.query("set local lock_timeout='2s'");
   await db.query('select id from core.organizations where id=$1 for update',[org]);
   attempt=claim().then(()=>({granted:true}),e=>({code:e.code,reason:e.message}));
   let blocked=false;
   for(const until=Date.now()+3000;Date.now()<until&&!blocked;){
    blocked=(await rows('select pg_backend_pid()=any(pg_blocking_pids($1)) waiting',[pid.id]))[0].waiting;
    if(!blocked)await new Promise(resolve=>setTimeout(resolve,10));
   }
   assert.equal(blocked,true);
   const revoked=await db.query('delete from private.p06_worker_scopes where db_role=$1 and org_id=$2',[role,org]);
   assert.equal(revoked.rowCount,1);await db.query('commit');
   assert.deepEqual(await attempt,{code:'P0001',reason:'FORBIDDEN'});
  }finally{
   await db.query('rollback');if(attempt)await attempt;
   await db.query('insert into private.p06_worker_scopes values($1,$2) on conflict do nothing',[role,org]);
  }
 });
 await t.test('expired lease reclaim fences the old request and a changed replay payload',async()=>{
  const id=(await mut('report_export_start_v1',{report:'collections_debts',filters,format:'csv'})).job_id,old=(await claim())[0];assert.equal(old.request.job_id,id);
  await db.query("update core.outbox_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1",[id]);const fresh=(await claim())[0];assert.equal(fresh.request.job_id,id);await assert.rejects(invoke(old),/FORBIDDEN/);const result=await invoke(fresh);assert(result.ok);assert.deepEqual(await invoke(fresh),result);
  await assert.rejects(invoke({...fresh,request:{...fresh.request,center_id:null}}),/IDEMPOTENCY_PAYLOAD_MISMATCH/);
 });
 await t.test('financial grant, live plan, account/link and lease fences apply to result recovery',async()=>{
  staffPerson=(await mut('person_create_v1',{display_name:'Scoped report staff',contacts:[]})).primary_id;const link=key();await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[link,org,staffAccount.id,staffPerson]);await db.query("insert into core.role_assignments(id,org_id,person_id,role,scope_center_id,state,account_link_id) values($1,$2,$3,'staff',$4,'active',$5)",[key(),org,staffPerson,center,link]);
  for(const permission of ['report.read','report.export'])await db.query('insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,$5,true)',[key(),org,center,staffPerson,permission]);
  await fail('report_export_start_v1',{report:'collections_debts',filters,format:'csv'},'FORBIDDEN',staff);
  await fail('report_get_v1',{report:'collections_debts',filters,page:{}},'FORBIDDEN',staff);await fail('import_upload_prepare_v1',{filename:'x.csv',mime:'text/csv',bytes:1,checksum:'0'.repeat(64)},'FORBIDDEN',staff);
  await db.query("insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,'finance.read',true)",[key(),org,center,staffPerson]);const k=key();const s=(await mut('report_export_start_v1',{report:'collections_debts',filters,format:'csv'},k,staff)).job_id;await drain();await mut('report_file_get_v1',{job_id:s},key(),staff);
  await fail('report_export_start_v1',{center_id:null,report:'collections_debts',filters:{...filters,center_ids:[center,counterpartCenter]},format:'csv'},'FORBIDDEN',staff);
  const deniedJob=(await mut('report_export_start_v1',{report:'collections_debts',filters,format:'csv'},key(),staff)).job_id,validJob=(await mut('report_export_start_v1',{report:'collections_debts',filters,format:'csv'})).job_id;
  await db.query("update core.permission_overrides set enabled=false,version=version+1 where org_id=$1 and person_id=$2 and permission='finance.read'",[org,staffPerson]);
  await fail('report_export_start_v1',{report:'collections_debts',filters,format:'csv'},'FORBIDDEN',staff,k);
  const mixed=await tick(worker,org,{limit:2});assert.equal(mixed.length,2);assert.equal(mixed.filter(x=>x.ok).length,1);assert.equal(mixed.find(x=>!x.ok).error.code,'FORBIDDEN');assert.equal((await rows('select state from core.outbox_jobs where id=$1',[validJob]))[0].state,'succeeded');
  for(let attempt=0;attempt<2;attempt++){await db.query('update core.outbox_jobs set next_attempt_at=clock_timestamp() where id=$1',[deniedJob]);const retry=await tick(worker,org);assert.equal(retry[0].ok,false);}
  assert.equal((await rows('select state,attempts from core.outbox_jobs where id=$1',[deniedJob]))[0].state,'failed');assert.equal((await rows('select attempts::int attempts from core.outbox_jobs where id=$1',[deniedJob]))[0].attempts,3);
await fail('report_file_get_v1',{job_id:s},'FORBIDDEN',staff);await fail('job_status_get_v1',{job_id:s},'FORBIDDEN',staff);await fail('operation_status_get_v1',{center_id:undefined,operation:'report_export_start_v1',key:k},'FORBIDDEN',staff);
  await db.query("update core.saas_plan_versions set name='starter' where id=$1",[plan]);await fail('report_get_v1',{report:'renewal',filters,page:{}},'PLAN_FEATURE_UNAVAILABLE');await db.query("update core.saas_plan_versions set name='business' where id=$1",[plan]);
  await db.query('delete from private.p06_worker_scopes where db_role=$1',[role]);await assert.rejects(claim(),/FORBIDDEN/);await db.query('insert into private.p06_worker_scopes values($1,$2)',[role,org]);
 });
 await t.test('Business import preview and apply worker enforce the live organization student cap',async()=>{
  const used=Number((await rows('select private.starter_student_count($1) n',[org]))[0].n);
  const filler=Array.from({length:1249-used},key),relationships=filler.map(key);
  await db.query("insert into core.people(id,org_id,display_name,state) select id,$1,'Synthetic import capacity','active' from unnest($2::uuid[]) id",[org,filler]);
  await db.query("insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at) select id,$1,$2,person_id,'student','active',now() from unnest($3::uuid[],$4::uuid[]) x(id,person_id)",[org,center,relationships,filler]);
  const file=await upload('source_key,display_name\nlast-import,Synthetic final import\n'),capacityMapping={columns:['source_key','display_name'].map(target=>({source_column:target,target}))};
  const pending=await beginPreview(file,'p06-commercial-cap',capacityMapping);await drain();const p=await getPreview(pending.job_id);
  assert.equal(p.import_summary.valid_rows,1);await mut('import_apply_v1',{preview:{id:p.id,token:p.token}});
  const contender=(await mut('person_create_v1',{display_name:'Synthetic interactive contender',contacts:[]})).primary_id;
  await mut('student_activate_v1',{person_id:contender});await drain();
  const applied=await must(owner,'import_rows_list_v1',scope({job_id:pending.job_id,page:{}}));
  assert.equal(applied.items[0].state,'failed');assert.equal(applied.items[0].error_code,'PLAN_LIMIT_REACHED');
  assert.equal(Number((await rows('select private.starter_student_count($1) n',[org]))[0].n),1250);
  assert.equal((await rows("select count(*)::int n from private.p06_sources where org_id=$1 and source_namespace='p06-commercial-cap'",[org]))[0].n,0);
  const denied=await beginPreview(file,'p06-commercial-full',capacityMapping);await drain();const invalid=await getPreview(denied.job_id);
  assert.equal(invalid.import_summary.invalid_rows,1);const deniedRows=await must(owner,'import_rows_list_v1',scope({job_id:denied.job_id,page:{}}));
  assert.equal(deniedRows.items[0].error_code,'PLAN_LIMIT_REACHED');
 });
 await t.test('cash reports expose separate collection and refund totals on the append-only ledger',async()=>{
  // Last fixture: append-only ledger rows stay in the disposable clean-test DB.
  const cashIds=[key(),key()];
   await db.query("insert into core.cash_movements(id,org_id,center_id,person_id,kind,amount_minor,currency,occurred_at,operation_id) values($1,$3,$4,$5,'collection',150,'TRY',clock_timestamp(),$6),($2,$3,$4,$5,'refund',20,'TRY',clock_timestamp(),$6)",[...cashIds,org,center,person,(await rows('select id from core.operation_receipts where org_id=$1 order by id limit 1',[org]))[0].id]);
   const money=await must(owner,'report_get_v1',scope({report:'collections_debts',filters,page:{}}));
   assert.equal(money.totals.find(x=>x.group_key==='collections').amount_minor,'150');assert.equal(money.totals.find(x=>x.group_key==='refunds').amount_minor,'20');assert.equal(money.totals.find(x=>x.group_key==='outstanding_debt').amount_minor,'3000');
 });
 }finally{
  if(trigger){await db.query(`drop trigger if exists ${trigger} on core.audit_events`);await db.query(`drop function if exists private.${trigger}()`);}
  if(worker)await worker.end();await db.query('delete from private.p06_worker_scopes where db_role=$1',[role]);await db.query(`drop role if exists "${role}"`);
  if(files.length){const {env}=context();const removed=await fetch(env.API_URL+'/storage/v1/object/ftksaas-imports',{method:'DELETE',headers:{authorization:'Bearer '+env.SERVICE_ROLE_KEY,apikey:env.SERVICE_ROLE_KEY,'content-type':'application/json'},body:JSON.stringify({prefixes:files.map(fid=>org+'/'+fid)})});assert(removed.ok,'P06 synthetic Storage cleanup failed');}
  await db.end();
 }
});
