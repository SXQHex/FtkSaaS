import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {crc32} from 'node:zlib';
import {auditDictionary,auditPublication} from '@ftksaas/i18n/audit';
import {authUser,call,must} from './api-client.mjs';import {connect} from '../scripts/db.mjs';import {newUuidV7 as key} from '../scripts/uuid.mjs';
import {preparationFixture} from './starter-preparation-fixture.mjs';import {auditFile,exportFile,reportWorker} from './report-worker-fixture.mjs';

const business="update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F28','F31','F33','F06','F19','F20','F16','F17','F21','F26','F27']) x) where id=$1";
const week=file=>Math.abs(Date.parse(file.expires_at)-Date.parse(file.ready_at)-7*86400000)<1000;
async function person(f,slug,role){
 const user=await authUser(slug),{id}=await must(user,'account_get_v1'),person_id=(await f.api('person_create_v1',{display_name:'Synthetic '+slug,contacts:[]})).primary_id;
 await f.db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),f.org,id,person_id]);
 if(role==='manager')await f.api('center_manager_assign_v1',{person_id});else if(role)await f.api('role_assign_v1',{person_id,role,scope:{center_id:f.center}});
 return {...user,person_id};
}
// Every entry is stored as it is; its size, checksum and place must match the directory at the end.
function unzip(bytes){
 const end=bytes.lastIndexOf(Buffer.from('PK\x05\x06')),count=bytes.readUInt16LE(end+10),files={};let at=bytes.readUInt32LE(end+16);assert.equal(at+bytes.readUInt32LE(end+12),end);
 for(let n=0;n<count;n++){
  assert.equal(bytes.readUInt32LE(at),0x02014b50);const [method,,,crc,size,full,name]=[bytes.readUInt16LE(at+10),0,0,bytes.readUInt32LE(at+16),bytes.readUInt32LE(at+20),bytes.readUInt32LE(at+24),bytes.readUInt16LE(at+28)],local=bytes.readUInt32LE(at+42);
  assert.deepEqual([method,size],[0,full]);assert.equal(bytes.readUInt32LE(local),0x04034b50);const body=bytes.subarray(local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28)).subarray(0,size);assert.equal(crc32(body),crc);
  files[bytes.toString('utf8',at+46,at+46+name)]=body.toString('utf8');at+=46+name+bytes.readUInt16LE(at+30)+bytes.readUInt16LE(at+32);
 }
 return files;
}

test('XREQ-104 the Owner takes the organization’s members, finance and calendar as one file and both ends are on record',async t=>{
 const f=await preparationFixture({schedule:true,studentUser:true,studentMembership:true,session:true}),{db,rows,org,center,api,owner,studentPerson}=f;t.after(()=>db.end());await db.query(business,[f.plan]);
 const manager=await person(f,'export-manager','manager'),worker=await reportWorker(t,await connect(),org);
 await api('collection_record_v1',{person_id:studentPerson,amount_minor:'12345',currency:'TRY',occurred_at:new Date().toISOString(),payment:{method:'cash'}});
 const start=(user=owner,k=key())=>call(user,'organization_export_start_v1',{org_id:org},k);
 for(const user of [manager,f.student])assert.equal((await start(user)).result.error.code,'FORBIDDEN');
 const once=key(),started=await start(owner,once);assert.equal(started.result.ok,true,JSON.stringify(started.result));const {job_id}=started.result.data;
 assert.equal((await start(owner,once)).result.data.job_id,job_id);assert.equal((await rows("select count(*)::int n from private.p06_jobs where org_id=$1",[org]))[0].n,1);
 const listed=async(user=owner,kind='tracked')=>(await must(user,'tracking_directory_get_v1',{org_id:org,center_id:center,kind,page:{limit:100}})).items.filter(x=>x.kind==='organization_export');
 let [row]=await listed();assert.deepEqual([row.id,row.operation,row.state,row.scope,row.own,row.can_retry,row.report_file.report_kind,row.report_file.filename],[job_id,'organization_export_start_v1','pending','organization',true,false,'organization_data',null]);
 assert.equal((await exportFile(owner,org,null,job_id)).type.startsWith('application/json'),true,'nothing to download yet');
 await worker.drain();[row]=await listed();assert.deepEqual([row.state,row.report_file.filename],['succeeded',`organization-${job_id}.zip`]);
 assert(week(row.report_file));
 const status=await must(owner,'job_status_get_v1',{org_id:org,job_id});assert.equal(status.state,'succeeded');
 const file=await exportFile(owner,org,null,job_id);assert.deepEqual([file.status,file.type,file.name],[200,'application/zip',`attachment; filename="organization-${job_id}.zip"`]);
 const files=unzip(file.bytes);assert.deepEqual(Object.keys(files),['uyeler.csv','satislar.csv','borclar.csv','kasa-hareketleri.csv','uye-alacaklari.csv','egitmen-odemeleri.csv','seanslar.csv','rezervasyonlar.csv','etkinlikler.csv','etkinlik-kayitlari.csv']);
 for(const [name,body] of Object.entries(files)){assert.equal(body[0],'\ufeff',name);assert.match(body.slice(1),/^"/,name);}
 const [member]=await rows('select display_name from core.people where id=$1',[studentPerson]);assert(files['uyeler.csv'].includes(`"${member.display_name}"`));assert(files['kasa-hareketleri.csv'].includes('"Tahsilat","123.45","TRY","Nakit"'),files['kasa-hareketleri.csv']);
 const lessons=(await rows('select count(*)::int n from core.sessions where org_id=$1',[org]))[0].n;assert(lessons>0);assert.equal(files['seanslar.csv'].trimEnd().split('\r\n').length-1,lessons);
 // Nobody but the Owner follows or downloads it, and a link does not outlive its week.
 assert.notEqual((await exportFile(manager,org,null,job_id)).type,'application/zip');assert.notEqual((await exportFile(f.student,org,null,job_id)).type,'application/zip');assert.deepEqual(await listed(manager),[]);
 const audit=async(extra={},user=owner)=>(await must(user,'audit_list_v1',{org_id:org,center_id:center,...extra,page:{limit:200}})).items.filter(x=>/^(organization_export_start|report_build)_v1$/.test(x.action));
 const told=await audit();assert.deepEqual(told.map(x=>[x.action,x.subject.id,x.job_result,x.scope,x.contains_personal_data]),[['organization_export_start_v1',job_id,'complete','organization',true],['report_build_v1',job_id,'complete','organization',true]]);
 for(const x of told)assert.deepEqual(x.tracking_items,[{kind:'organization_export',id:job_id}]);assert.deepEqual(told[1].diff.changes.find(x=>x.field==='state'),{field:'state',old_value:'pending',new_value:'succeeded'});assert.equal(row.audit_event_id,told[0].id);assert.deepEqual(await audit({},manager),[]);
 await db.query("update core.files set expires_at=now()-interval '1 minute' where id in (select file_id from private.p06_export_files where job_id=$1)",[job_id]);assert.notEqual((await exportFile(owner,org,null,job_id)).type,'application/zip');

 // A file that cannot be written fails visibly and the Owner starts it again.
 await db.query('insert into private.p06_configuration values($1,2097152,5000,1)',[org]);const broken=(await start()).result.data.job_id;
 for(let n=0;n<3;n++){await db.query("update core.outbox_jobs set next_attempt_at=now() where id=$1 and state='retry_wait'",[broken]);await worker.drain(['PLAN_LIMIT_REACHED']);}
 row=(await listed()).find(x=>x.id===broken);assert.deepEqual([row.state,row.safe_error_code,row.can_retry],['failed','PLAN_LIMIT_REACHED',true]);
 assert.deepEqual((await audit()).filter(x=>x.subject.id===broken).map(x=>[x.action,x.job_result]),[['organization_export_start_v1','failed'],['report_build_v1','failed']]);
 await db.query('update private.p06_configuration set max_export_bytes=16777216 where org_id=$1',[org]);
 const retry=user=>call(user,'report_export_start_v1',{org_id:org,center_id:null,retry_job_id:broken},key());assert.equal((await retry(manager)).result.ok,false);
 const again=await retry(owner);assert.equal(again.result.ok,true,JSON.stringify(again.result));await worker.drain();row=(await listed()).find(x=>x.id===again.result.data.job_id);assert.equal(row.state,'succeeded');
 assert.equal((await listed()).find(x=>x.id===broken).can_retry,false);

 // One that only ran out of time says so as well.
 const late=(await start()).result.data.job_id;await db.query("update core.outbox_jobs set state='running',attempts=3,lease_until=now()-interval '1 second' where id=$1",[late]);await worker.drain();
 row=(await listed()).find(x=>x.id===late);assert.deepEqual([row.state,row.can_retry],['failed',true]);
 assert.deepEqual((await audit()).filter(x=>x.subject.id===late).map(x=>[x.action,x.job_result]),[['organization_export_start_v1','failed'],['report_build_v1','failed']]);

 // Raporlar reads its own jobs as before.
 const jobs=(await must(owner,'tracking_directory_get_v1',{org_id:org,center_id:center,kind:'job',page:{limit:100}})).items;assert(!jobs.some(x=>[job_id,broken].includes(x.id)));
 // An organization manager reads the organization, not its data file.
 const director=await person(f,'export-director');await api('org_manager_assign_v1',{person_id:director.person_id,center_id:undefined});assert.deepEqual(await listed(director),[]);
 assert.deepEqual((await audit({},director)).map(x=>x.tracking_items).flat(),[]);
 // The next Owner sees what was asked before, but only the one who asked may run it again.
 await db.query('update core.organizations set owner_person_id=$2 where id=$1',[org,director.person_id]);const handed=await must(director,'tracking_directory_get_v1',{org_id:org,center_id:center,kind:'organization_export',page:{limit:100}});
 row=handed.items.find(x=>x.id===late);assert.deepEqual([row.state,row.can_retry,handed.summary.cards.attention],['failed',false,0]);assert.deepEqual(await listed(),[]);
});

test('XREQ-104 the audit list and its file tell reasons, notification choices and refused attempts in the words of the screen',async t=>{
 const f=await preparationFixture({studentUser:true,studentMembership:true,roomOnly:true}),{db,rows,org,center,api,owner,student,studentPerson}=f;t.after(()=>db.end());await db.query(business,[f.plan]);
 const worker=await reportWorker(t,await connect(),org),manager=await person(f,'reason-manager','manager');
 const entry=auditPublication('tr',1);
 const {rows:[published]}=await db.query('select (private.content_store($1::jsonb,$2)).id id',[{...entry,action:'publish'},key()]);
 const {rows:[selected]}=await db.query('select private.audit_report_pick($1,$2) id',[org,(await must(manager,'account_get_v1')).id]);assert.equal(selected.id,published.id);

 const audit=async(extra={})=>(await must(manager,'audit_list_v1',{org_id:org,center_id:center,...extra,page:{limit:200}})).items;
 const secret=(await rows("select vault.create_secret('synthetic-reason-provider-key') id"))[0].id;
 await db.query('insert into private.invitation_sender_config(org_id,enabled,transactional_enabled,from_email,app_origin,resend_secret_id) values($1,true,true,$2,$3,$4)',[org,'sender@ftksaas.invalid','https://reason.ftksaas.invalid',secret]);
 // A member's choice is a row of the member with the channel, the purpose and where it went.
 for(const enabled of [true,false]){const {email_preference}=await must(student,'notifications_list_v1',{org_id:org,page:{},unread_only:false});await must(student,'notification_preferences_set_v1',{org_id:org,channel:'email',purpose:'transactional',enabled,expected_version:email_preference.version},key());}
 const chosen=(await audit()).filter(x=>x.action==='notification_preferences_set_v1');assert.equal(chosen.length,2);
 const values=x=>Object.fromEntries(x.diff.changes.map(c=>[c.field,[c.old_value,c.new_value]]));assert.deepEqual(chosen.map(values),[{channel:[null,'email'],purpose:[null,'transactional'],enabled:[false,true]},{channel:[null,'email'],purpose:[null,'transactional'],enabled:[true,false]}]);
 assert.equal(chosen[0].subject_person_display,(await rows('select display_name from core.people where id=$1',[studentPerson]))[0].display_name);assert.equal(chosen[0].module,'M10');
 await api('student_deactivate_v1',{person_id:studentPerson,reason:'Sentetik "gerekçe", ayrıldı'});
 const refused=(await call(owner,'student_activate_v1',{org_id:org,center_id:center,person_id:key()},key())).result.error,[attempt]=await audit({outcome:'rejected'});
 assert.deepEqual([attempt.id,attempt.action,attempt.result,attempt.error_code,attempt.tracking_items,attempt.notification_dispatch],[refused.trace_id,'student_activate_v1','rejected','NOT_FOUND',[],null]);

 // The file holds the rows of the chosen period, module, result and search, no more and no fewer.
 const now=new Date(),interval={starts_at:new Date(now-3600000).toISOString(),ends_at:new Date(+now+3600000).toISOString()};
 for(const filter of [{interval},{interval,module:'M10'},{interval,query:'gerekçe',query_actions:['student_deactivate_v1']},{interval,outcome:'rejected'},{interval,outcome:'all'},{interval:{starts_at:'2020-01-01T00:00:00Z',ends_at:'2020-01-02T00:00:00Z'}}]){
  const expected=(await audit(filter)).map(x=>x.id),file=await auditFile(worker,manager,org,center,filter);assert.deepEqual(file.lines.slice(1).map(x=>x.slice(1,37)),expected,JSON.stringify(filter));
  const {rows:[pin]}=await db.query("select request->>'audit_template_id' id from private.p06_jobs where job_id=$1",[file.job_id]);assert.equal(pin.id,published.id);
  for(const hidden of [student.email,owner.email,student.id])assert(!file.csv.includes(hidden));
  if(filter.module)assert(file.lines[1].includes('"Bildirimler","Bildirim tercihi değişikliği"')&&file.lines[1].includes('Kanal: E-posta')&&file.lines[1].includes('Amaç: Ders ve etkinlik bildirimi')&&/Açık: Hayır → Evet/.test(file.lines[1]),file.lines[1]);
  if(filter.query)assert(file.lines[1].includes('"Üye pasifleştirme"')&&file.lines[1].includes('"Sentetik ""gerekçe"", ayrıldı"')&&file.lines[1].includes('"Başarılı"'),file.lines[1]);
 }
 // Whoever may not read the audit list may not take it as a file either.
 const clerk=await person(f,'export-clerk','staff');await db.query("insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,'report.export',true)",[key(),org,center,clerk.person_id]);
 assert.equal((await call(clerk,'audit_center_export_v1',{org_id:org,center_id:center,interval},key())).result.error.code,'FORBIDDEN');
 // Its progress, file, expiry and restart read like a report export's.
 const [row]=(await must(manager,'tracking_directory_get_v1',{org_id:org,center_id:center,kind:'audit_export',page:{limit:1,sort:'created_at_desc'}})).items;
 assert.deepEqual([row.state,row.report_file.report_kind,row.report_file.exported_rows,row.attempts,row.max_attempts],['succeeded','audit_log',0,1,3]);assert(week(row.report_file));
 const broken=(await must(manager,'audit_center_export_v1',{org_id:org,center_id:center,interval,module:'M10'},key())).job_id;for(const table of ['report_jobs','outbox_jobs'])await db.query(`update core.${table} set state='failed' where id=$1`,[broken]);
 const again=await must(manager,'report_export_start_v1',{org_id:org,center_id:center,retry_job_id:broken},key());await worker.drain();
 const restarted=(await must(manager,'tracking_directory_get_v1',{org_id:org,center_id:center,kind:'audit_export',query:again.job_id,page:{}})).items[0];assert.deepEqual([restarted.state,restarted.report_file.exported_rows],['succeeded',2]);
 const {rows:[retryPin]}=await db.query("select request->>'audit_template_id' id from private.p06_jobs where job_id=$1",[again.job_id]);assert.equal(retryPin.id,published.id);
 // Only complete published locales win; no second language is shipped with the app.
 // The test's synthetic locale data and settings are rolled back together.
 const account=(await must(manager,'account_get_v1')).id;
 await db.query('begin');
 try{
  const synthetic=(language,version)=>({...entry,language,version,action:'publish'});
  const store=async e=>(await db.query('select (private.content_store($1::jsonb,$2)).id id',[e,key()])).rows[0].id;
  const choose=async()=>(await db.query('select private.audit_report_pick($1,$2) id',[org,account])).rows[0].id;
  const userLanguage=async language=>db.query("insert into private.frontend_settings(scope_key,scope,values) values($1,'user',jsonb_build_object('language',$2::text)) on conflict(scope_key) do update set values=private.frontend_settings.values||excluded.values",['user:'+account,language]);
  const orgLanguage=async language=>db.query("insert into private.frontend_settings(scope_key,scope,values) values($1,'organization',jsonb_build_object('regional_defaults',jsonb_build_object('application_language',$2::text))) on conflict(scope_key) do update set values=private.frontend_settings.values||excluded.values",['organization:'+org,language]);
  await userLanguage('qaa');await orgLanguage('en');assert.equal(await choose(),published.id);
  const orgTemplate=await store(synthetic('en',1));assert.equal(await choose(),orgTemplate);
  const userTemplate=await store(synthetic('qaa',1));assert.equal(await choose(),userTemplate);
  await userLanguage('auto');assert.equal(await choose(),orgTemplate);
  await userLanguage('tr');assert.equal(await choose(),published.id);
  const incomplete=structuredClone(synthetic('qaa',2)),d=JSON.parse(incomplete.content.text);delete d.labels.action.series_membership;incomplete.content.text=JSON.stringify(d);
  await db.query('savepoint incomplete');
  await assert.rejects(store(incomplete),/VALIDATION_FAILED/);
  await db.query('rollback to savepoint incomplete');
 }finally{await db.query('rollback');}

});

test('XREQ-104 every published reason is understood and the file speaks the screen’s language',async t=>{
 const db=await connect();t.after(()=>db.end());
 const contract=JSON.parse(fs.readFileSync('../../packages/api-contracts/schema/contract.json')),defs=contract.$defs;
 const places=(schema,path=[],seen=[])=>{
  if(!schema||typeof schema!=='object')return [];if(schema.$ref){const name=schema.$ref.split('/').at(-1);return seen.includes(name)?[]:places(defs[name],path,[...seen,name]);}
  return [...Object.entries(schema.properties??{}).flatMap(([k,v])=>k==='reason'?[[...path,k]]:k==='closures'?[]:places(v,[...path,k],seen)),...schema.items?places(schema.items,[...path,0],seen):[],...['anyOf','oneOf','allOf'].flatMap(k=>(schema[k]??[]).flatMap(x=>places(x,path,seen)))];
 };
 // A holiday's name in the work calendar is a setting, not the reason of the command.
 let checked=0;
 for(const operation of contract['x-contract'].operations.filter(x=>x.operation_contract.kind!=='read'))for(const path of new Set(places(operation.request).map(x=>JSON.stringify(x)))){
  const request=JSON.parse(path).reduceRight((value,step)=>typeof step==='number'?[value]:{[step]:value},'Synthetic reason');
  const {rows:[{reason}]}=await db.query('select private.audit_request_reason($1) reason',[request]);assert.equal(reason,'Synthetic reason',operation.name+' '+path);checked++;
 }
 assert(checked>=60,'reasons checked: '+checked);
 // The canonical shared dictionary is validated against the actual database operation codes and renderer.
 const dictionary=auditDictionary('tr');
 const {actions,modules,results,fields}=JSON.parse(fs.readFileSync(new URL('../../../packages/i18n/locales/tr/common.json',import.meta.url),'utf8')).audit;
 // Exercise the database dictionary renderer for the exact same shared UI names.
 const {rows:labels}=await db.query("select k.key kind,l.key code,private.audit_dictionary_label($1,k.key,l.key) label from jsonb_each($1::jsonb->'labels') k cross join lateral jsonb_each(k.value) l",[dictionary]);const own=Object.fromEntries(labels.map(x=>[x.kind+':'+x.code,x.label]));
 for(const [code,{name}] of Object.entries(actions))assert.equal(own['action:'+code],name,code);
 for(const [code,label] of Object.entries(modules))assert.equal(own['module:'+code],label,code);
 for(const [code,label] of Object.entries(fields))assert.equal(own['field:'+code],label,code);
 assert.deepEqual([own['result:recorded'],own['result:failed'],own['result:rejected']],[results.recorded,results.failed,results.denied]);
 const {rows:[complete]}=await db.query('select private.audit_dictionary_complete($1) valid',[dictionary]);assert.equal(complete.valid,true);
 const missing=structuredClone(dictionary);delete missing.labels.action.series_membership;
 assert.equal((await db.query('select private.audit_dictionary_complete($1) valid',[missing])).rows[0].valid,false);
 const {rows:[label]}=await db.query("select private.audit_dictionary_action($1,'series_membership_apply_v1') label",[dictionary]);
 assert.equal(label.label,dictionary.labels.action.series_membership);
 const {rows:[said]}=await db.query("select private.audit_dictionary_changes($2,$1,'Europe/Istanbul','TRY') text",[JSON.stringify([{field:'role',old_value:'staff',new_value:'center_manager'},{field:'value.before_cutoff',old_value:'release',new_value:'consume'},{field:'required_for',old_value:null,new_value:'sale,attendance'},{field:'weekdays',old_value:'1,3',new_value:'2'}]),dictionary]);
 for(const text of ['Personel → Merkez yöneticisi','Hak iade edilir → Hak düşülür','Satış, Yoklama','Pzt, Çar → Sal'])assert(said.text.includes(text),said.text);
 // A name that looks like a time or a code is still a name.
 const {rows:[names]}=await db.query("select private.audit_dictionary_changes($2,$1,'Europe/Istanbul','TRY') text",[JSON.stringify([{field:'display_name',old_value:'2026-12-01 10:00 grubu',new_value:'2026-99-01 10:00Z'},{field:'name',old_value:'consume',new_value:'release'}]),dictionary]);
 for(const text of ['2026-12-01 10:00 grubu → 2026-99-01 10:00Z','consume → release'])assert(names.text.includes(text),names.text);
 assert.doesNotMatch(said.text,/value\.|weekdays|required_for/);
 // An operation the list can show never reaches the file as a code.
 const {rows:shown}=await db.query("select name,private.audit_dictionary_action($1,name) label from private.runtime_operations where private.audit_operation_visibility(name)='shown'",[dictionary]);
 for(const x of shown.filter(x=>!/_preview_v1$/.test(x.name)))assert(x.label&&!/_/.test(x.label),x.name+' '+x.label);
});
