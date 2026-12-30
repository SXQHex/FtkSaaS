import './postgres-restore-acceptance.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {connect} from '../scripts/db.mjs';import {newUuidV7} from '../scripts/uuid.mjs';
const p=JSON.parse(fs.readFileSync('../../packages/api-contracts/schema/contract.json'));
import {migrationBatch,migrationBody,migrationPlan,migrationTransportProbe} from '../scripts/ci/deploy-development.mjs';
import {trialConfigurationSQL} from '../scripts/p04-trial-config.mjs';
import {readLocalCatalog,structure} from '../scripts/capture-docs.mjs';
import {currentFunctions,storedFunctions} from '../scripts/sql-functions.mjs';

test('database/functions holds the current text of every function no migration contains in full',async()=>{
 const db=await connect();
 try{
  const current=await currentFunctions(db),stored=storedFunctions();
  const stale=[...new Set([...Object.keys(current),...Object.keys(stored)])].filter(n=>current[n]!==stored[n]);
  assert.deepEqual(stale,[],'Run node scripts/sql-functions.mjs with every migration applied');
 }finally{await db.end();}
});

test('documentation captures the same schema across search paths and detects index changes',async()=>{
 const db=await connect();
 async function capture(path){
  await db.query('begin isolation level repeatable read read only');
  try{
   await db.query("select pg_catalog.set_config('search_path',$1,true)",[path]);
   const {rows}=await db.query("select pg_get_indexdef('core.people_name_substring'::regclass) as definition");
   return {definition:rows[0].definition,catalog:await readLocalCatalog(db)};
  }finally{await db.query('rollback');}
 }
 try{
  const originalPath=(await db.query('show search_path')).rows[0].search_path;
  const visible=await capture('pg_catalog, extensions');
  const hidden=await capture('pg_catalog');
  assert.match(visible.definition,/ gin_trgm_ops\)/);
  assert.match(hidden.definition,/ extensions\.gin_trgm_ops\)/);
  const baseline=structure(visible.catalog);
  assert.ok(baseline===structure(hidden.catalog),'connection defaults changed the captured schema');
  for(const [table,index] of [['people','people_name_substring'],['leads','leads_text_substring']]){
   const relation=visible.catalog.relations.find(r=>r.schema==='core'&&r.name===table);
   const definition=relation.indexes.find(value=>value.startsWith('CREATE INDEX '+index+' '));
   assert.match(definition,/ extensions\.gin_trgm_ops\)/);
  }
  assert.equal((await db.query('show search_path')).rows[0].search_path,originalPath);

  await db.query('begin');
  await db.query('create index documentation_drift_probe on core.people (id) where false');
  const changed=await readLocalCatalog(db);
  assert.ok(changed.relations.find(r=>r.schema==='core'&&r.name==='people').indexes.some(i=>i.includes('documentation_drift_probe')));
  assert.ok(structure(changed)!==baseline,'a new physical index must change the captured schema');
 }finally{await db.query('rollback');await db.end();}
});

test('schema comparison exposes view sources, ownership and foreign key validation',async()=>{
 const db=await connect();
 try{
  await db.query('begin');
  await db.query(`create table private.catalog_source_probe(id uuid primary key);
   create table private.catalog_child_probe(parent_id uuid not null);
   alter table private.catalog_child_probe add constraint catalog_parent_fk
    foreign key (parent_id) references private.catalog_source_probe(id) not valid;
   create view private.catalog_view_probe with (security_invoker=true) as
    select p.id from private.catalog_source_probe p join private.catalog_child_probe c on c.parent_id=p.id`);
  const relation=(catalog,name)=>catalog.relations.find(r=>r.schema==='private'&&r.name===name);
  const before=await readLocalCatalog(db);
  assert.deepEqual(relation(before,'catalog_view_probe').view_sources,[
   {schema:'private',name:'catalog_child_probe'},{schema:'private',name:'catalog_source_probe'},
  ]);
  assert.equal(relation(before,'catalog_child_probe').constraints.find(c=>c.name==='catalog_parent_fk').validated,false);
  assert.equal(relation(before,'catalog_child_probe').persistence,'p');
  assert.equal(relation(before,'catalog_view_probe').owner,(await db.query('select current_user as role')).rows[0].role);

  await db.query('alter table private.catalog_child_probe validate constraint catalog_parent_fk');
  const validated=await readLocalCatalog(db);
  assert.equal(relation(validated,'catalog_child_probe').constraints.find(c=>c.name==='catalog_parent_fk').validated,true);
  assert.notEqual(structure(validated),structure(before));

  await db.query('grant create on schema private to service_role; alter view private.catalog_view_probe owner to service_role');
  const reassigned=await readLocalCatalog(db);
  assert.equal(relation(reassigned,'catalog_view_probe').owner,'service_role');
  assert.notEqual(structure(reassigned),structure(validated));
 }finally{await db.query('rollback');await db.end();}
});

test('erasure prefix filter agrees with the full UUID search in keys, values and embedded text',async()=>{
 const db=await connect();
 const a='11111111-abcd-7000-8000-000000000001',b='11111111-abcd-7000-8000-000000000002';
 const many=Array.from({length:9},(_,i)=>i.toString().repeat(8)+'-abcd-7000-8000-000000000009');
 const compare=async(ids,needle,want,groups)=>{
  const {rows:[row]}=await db.query(`with args as (
   select lower($2::text) as body,array_to_string($1::uuid[],'|') as pattern,private.erasure_reference_prefixes($1) as prefixes
  ) select private.erasure_reference_match(body,pattern,prefixes) as matched,body~pattern as original,
   cardinality(prefixes) as groups from args`,[ids,needle]);
  assert.deepEqual(row,{matched:want,original:want,groups});
 };
 try{
  await compare([a,b],JSON.stringify({[a.toUpperCase()]:'value'}),true,1);
  await compare([a,b],'before/'+b+'/after',true,1);
  await compare([a,b],'11111111-abcd-7000-8000-000000000003',false,1);
  await compare(many,'text '+many[8].toUpperCase(),true,null);
  await compare(many,a,false,null);
  await compare([null,b,b],a,false,1);
  const denied=await db.query("select has_function_privilege('authenticated','private.erasure_reference_match(text,text,text[])','execute') as allowed");
  assert.equal(denied.rows[0].allowed,false);
 }finally{await db.end();}
});

test('report CSV enforces the exact UTF-8 byte limit for ordered, quoted and empty rows',async()=>{
 const db=await connect();
 const columns=['display_name','group_key','count'];
 const rows=[{display_name:'Şule, "A"',group_key:'=1',count:0},{display_name:null,group_key:'a\nb'}];
 const expected=Buffer.from('display_name,group_key,count\r\n"Şule, ""A""","\'=1","0"\r\n"","a\nb",""\r\n');
 const csv=async(items,fields,limit)=>(await db.query('select private.work_report_csv($1,$2,$3) as bytes',
  [JSON.stringify(items),JSON.stringify(fields),limit])).rows[0].bytes;
 try{
  assert.deepEqual(await csv(rows,columns,expected.length),expected);
  await assert.rejects(csv(rows,columns,expected.length-1),/PLAN_LIMIT_REACHED/);
  const header=Buffer.from('count\r\n');
  assert.deepEqual(await csv([],['count'],header.length),header);
  await assert.rejects(csv([],['count'],header.length-1),/PLAN_LIMIT_REACHED/);
  await assert.rejects(csv([],['unsupported_column'],100),/VALIDATION_FAILED/);
 }finally{await db.end();}
});

test('generated session location RPC body matches the installed workflow',async()=>{
 const wrapper=fs.readFileSync('database/runtime-wrappers-current.sql','utf8').split('\n')
  .find(line=>line.startsWith('create or replace function api_v1.account_session_location_record_v1('));
 assert.ok(wrapper,'Missing generated session location RPC');
 const db=await connect();
 try{
  const {rows:[installed]}=await db.query("select prosrc from pg_proc where oid='api_v1.account_session_location_record_v1(jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure");
  assert.equal(wrapper.split('$$')[1]?.trim(),installed.prosrc.trim());
 }finally{await db.end();}
});

test('atomic migration transport applies exact SQL/history together and rolls back late failures',async()=>{
 const db=await connect();
 const history=async()=>(await db.query('select version,name,statements from supabase_migrations.schema_migrations order by version')).rows;
 const migration=(version,sql)=>({version,name:version+'_delivery_probe.sql',sql:'begin;\n'+sql+'\ncommit;\n'});
 try{
  await db.query('begin');
  const before=await history(),known=before.map(r=>({version:r.version,sql:r.statements.join(';\n')}));
  // Preserve the actual CLI statement representation for preflight matching.
  for(const m of known)m.sql=fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(n=>n.startsWith(m.version+'_')),'utf8');
  await db.query(migrationTransportProbe(known,before));assert.deepEqual(await history(),before);
  const first=migration('20990101000001',"create temporary table ftk_delivery_probe(value text);insert into ftk_delivery_probe values ('quoted ; commit; \\n');");
  const second=migration('20990101000002','insert into ftk_delivery_probe values (\'second\');');
  await db.query(migrationBatch([...known,first,second],before));
  assert.deepEqual((await db.query('select value from ftk_delivery_probe order by value')).rows.map(r=>r.value),['quoted ; commit; \\n','second']);
  const after=await history();assert.deepEqual(migrationPlan([...known,first,second],after),[]);
  assert.deepEqual(after.find(r=>r.version===first.version).statements,[first.sql]);
  assert.equal(migrationBatch([...known,first,second],after),null);
  const third=migration('20990101000003',"insert into ftk_delivery_probe values ('must roll back');");
  const fail=migration('20990101000004',"select 1/0;");
  await db.query('savepoint failed_delivery');
  await assert.rejects(db.query(migrationBatch([...known,first,second,third,fail],after)),e=>e.code==='22012');
  await db.query('rollback to failed_delivery');
  assert.deepEqual(await history(),after);
  assert.equal((await db.query("select count(*)::int n from ftk_delivery_probe where value='must roll back'")).rows[0].n,0);
  await db.query('savepoint changed_history');
  await assert.rejects(db.query(migrationBatch([...known,third],before)),/history changed/);
  await db.query('rollback to changed_history');
  assert.deepEqual(await history(),after);
 }finally{await db.query('rollback');await db.end();}
});
test('real PostgreSQL physical baseline and D/U integrity',async t=>{
 const db=await connect();const ids={};const id=k=>ids[k]??=newUuidV7();const results=[];
 async function row(table,props){const keys=Object.keys(props);await db.query('insert into core."'+table+'" ('+keys.map(x=>'"'+x+'"').join(',')+') values ('+keys.map((_,i)=>'$'+(i+1)).join(',')+')',Object.values(props));}
 async function reject(name,fn,code){await db.query('savepoint negative_case');try{await fn();await db.query('set constraints all immediate');assert.fail('must reject '+name);}catch(e){assert.equal(e.code,code,name+': '+e.message);}finally{await db.query('rollback to negative_case');await db.query('release negative_case');}}
 try{
 await t.test('catalog and DB column coverage / UUID storage / RLS / deny client DML',async()=>{
  const cols=(await db.query("select table_name,column_name,data_type from information_schema.columns where table_schema='core'")).rows;
  for(const table of p['x-contract'].tables)for(const col of Object.keys(p.$defs['Table_'+table.name].properties))assert(cols.some(c=>c.table_name===table.name&&c.column_name===col),table.name+'.'+col);
  const tables=(await db.query("select tablename,rowsecurity from pg_tables where schemaname='core'")).rows;assert.equal(tables.length,p['x-contract'].tables.length);assert(tables.every(x=>x.rowsecurity));
  const grants=(await db.query("select table_name from information_schema.role_table_grants where table_schema='core' and grantee in ('anon','authenticated','PUBLIC')")).rows;assert.equal(grants.length,0);
  for(const role of ['anon','authenticated']){await db.query('begin');await db.query('set local role '+role);await assert.rejects(db.query('select * from core.people'),e=>e.code==='42501');await db.query('rollback');}
 });
 await t.test('worker phases pin the search path, use dedicated grants and preserve the platform trigger ACL',async()=>{
  const {rows:[phase]}=await db.query(`select p.prosecdef,p.proconfig,p.prokind,to_regprocedure('private.ops_run(text)') retired
   from pg_proc p where p.oid='private.ops_tick_step(text,text,jsonb)'::regprocedure`);
  assert.equal(phase.prokind,'f');assert.equal(phase.prosecdef,false);assert.equal(phase.retired,null);
  assert.deepEqual(phase.proconfig,['search_path=""']);
  const routineGrants=(await db.query(`select role, has_function_privilege(role,'private.ops_tick_step(text,text,jsonb)','execute') allowed
   from unnest(array['anon','authenticated','service_role','ftk_ops_p01','ftk_ops_p05','ftk_ops_p06','ftk_ops_p07','ftk_ops_p07_privacy']) r(role)`)).rows;
  for(const {role,allowed} of routineGrants)assert.equal(allowed,role.startsWith('ftk_ops_'),role);
  const roles=(await db.query("select rolname,rolsuper,rolbypassrls,rolconfig from pg_roles where rolname in ('ftk_ops_p01','ftk_ops_p05','ftk_ops_p06','ftk_ops_p07','ftk_ops_p07_privacy')")).rows;
  assert.equal(roles.length,5);for(const r of roles){assert.equal(r.rolsuper,false);assert.equal(r.rolbypassrls,false);assert(r.rolconfig.includes('search_path=pg_catalog'));}
  const trigger=(await db.query("select oid from pg_proc where oid=to_regprocedure('public.rls_auto_enable()')")).rows[0];
  if(trigger)for(const role of ['anon','authenticated'])assert.equal((await db.query("select has_function_privilege($1,$2::oid,'EXECUTE') allowed",[role,trigger.oid])).rows[0].allowed,false);
 });
 await db.query('begin');
 for(const org of ['A','B']){
  await row('organizations',{id:id(org),org_id:id(org),name:org,owner_person_id:id(org+'owner'),state:'active'});
  await row('people',{id:id(org+'owner'),org_id:id(org),display_name:org+' owner',state:'active'});
  await row('centers',{id:id(org+'center'),center_id:id(org+'center'),org_id:id(org),name:'center',timezone:'Europe/Istanbul',state:'active'});
  await row('disciplines',{id:id(org+'salsa'),org_id:id(org),name:'Salsa',state:'active'});
  await row('center_disciplines',{id:newUuidV7(),org_id:id(org),center_id:id(org+'center'),discipline_id:id(org+'salsa'),state:'active'});
 }
 await row('disciplines',{id:id('Ayoga'),org_id:id('A'),name:'Yoga',state:'active'});
 await row('center_disciplines',{id:newUuidV7(),org_id:id('A'),center_id:id('Acenter'),discipline_id:id('Ayoga'),state:'active'});
 await db.query('set constraints all immediate');
 await t.test('D01/D02 one person, multiple disciplines without person/role duplication',async()=>{
  for(const discipline of ['Asalsa','Ayoga'])await row('person_disciplines',{id:newUuidV7(),org_id:id('A'),center_id:id('Acenter'),person_id:id('Aowner'),discipline_id:id(discipline),kind:'student',state:'active'});
  assert.equal((await db.query('select count(*)::int n from core.people where org_id=$1',[id('A')])).rows[0].n,1);
  assert.equal((await db.query('select count(*)::int n from core.person_disciplines where org_id=$1',[id('A')])).rows[0].n,2);
  assert.equal((await db.query('select count(*)::int n from core.role_assignments where org_id=$1',[id('A')])).rows[0].n,0);
 });
 await t.test('D01 cross-tenant center discipline FK rejects',async()=>reject('tenant',()=>row('center_disciplines',{id:newUuidV7(),org_id:id('A'),center_id:id('Acenter'),discipline_id:id('Bsalsa'),state:'active'}),'23503'));
 await t.test('D02 duplicate active relationship rejects',async()=>reject('duplicate relation',()=>row('person_disciplines',{id:newUuidV7(),org_id:id('A'),center_id:id('Acenter'),person_id:id('Aowner'),discipline_id:id('Asalsa'),kind:'student',state:'active'}),'23505'));
 await t.test('D07 independent per-center-discipline override unique key',async()=>{
  for(const discipline of ['Asalsa','Ayoga'])await row('negative_limit_overrides',{id:newUuidV7(),org_id:id('A'),center_id:id('Acenter'),discipline_id:id(discipline),person_id:id('Aowner'),limit_count:2,reason:'synthetic test'});
  await reject('duplicate override',()=>row('negative_limit_overrides',{id:newUuidV7(),org_id:id('A'),center_id:id('Acenter'),discipline_id:id('Asalsa'),person_id:id('Aowner'),limit_count:3,reason:'test'}),'23505');
 });

 await t.test('D03 session cannot disagree with its class discipline',async()=>{
  await row('classes',{id:id('class'),org_id:id('A'),center_id:id('Acenter'),discipline_id:id('Asalsa'),name:'Salsa',external_open:true,state:'active'});
  await reject('session-class discipline',()=>row('sessions',{id:newUuidV7(),org_id:id('A'),center_id:id('Acenter'),discipline_id:id('Ayoga'),class_id:id('class'),format:'group',starts_at:'2026-10-17T15:00:00Z',ends_at:'2026-10-17T16:00:00Z',nominal:10,maximum:12,state:'planned',attendance_state:'open'}),'23503');
 });
 await t.test('D03/D07 deficit scope is bound to exact reservation/person/session',async()=>{
  await row('policy_versions',{id:id('policy'),org_id:id('A'),key:'negative_default',effective_at:'2026-01-01T00:00:00Z',mandatory:false,value:{kind:'integer',value:2}});
  for(const discipline of ['Asalsa','Ayoga'])await row('sessions',{id:id(discipline+'session'),org_id:id('A'),center_id:id('Acenter'),discipline_id:id(discipline),format:'group',starts_at:'2026-10-16T15:00:00Z',ends_at:'2026-10-16T16:00:00Z',nominal:10,maximum:12,state:'planned',attendance_state:'open'});
  await row('reservations',{id:id('reservation'),org_id:id('A'),center_id:id('Acenter'),session_id:id('Asalsasession'),person_id:id('Aowner'),mode:'flexible',state:'active',policy_version_id:id('policy')});
  const deficit={id:newUuidV7(),org_id:id('A'),center_id:id('Acenter'),discipline_id:id('Ayoga'),session_id:id('Asalsasession'),person_id:id('Aowner'),reservation_id:id('reservation'),quantity:1,state:'reserved'};
  await reject('wrong discipline',()=>row('credit_deficits',deficit),'23503');
  await row('credit_deficits',{...deficit,id:newUuidV7(),discipline_id:id('Asalsa')});
  await reject('same reservation counted twice',()=>row('credit_deficits',{...deficit,id:newUuidV7(),discipline_id:id('Asalsa')}),'23505');
 });
 await t.test('D04/D05 physical package scope variants and explicit target eligibility',async()=>{
  await row('products',{id:id('product'),org_id:id('A'),center_id:id('Acenter'),name:'10 shared credits',state:'active'});
  await row('product_versions',{id:id('productversion'),org_id:id('A'),center_id:id('Acenter'),product_id:id('product'),kind:'credits',booking_mode:'flexible',credits:10,price_minor:'1000',currency:'TRY',refund_method:'none',freeze_terms:{enabled:false,extends_validity:false},effective_at:'2026-01-01T00:00:00Z'});
  const trial={org_id:id('A'),center_id:id('Acenter'),product_version_id:id('productversion'),offer_minutes:15,expected_repeat_limit:1,enabled:true};
  const setup=c=>db.query(migrationBody(trialConfigurationSQL(c)));
  await reject('missing trial policy',()=>setup(trial),'P0001');
  await row('policy_versions',{id:newUuidV7(),org_id:id('A'),key:'trial_repeat_limit',effective_at:'2026-01-01T00:00:00Z',mandatory:false,value:{kind:'integer',value:1}});
  await reject('wrong repeat approval',()=>setup({...trial,expected_repeat_limit:2}),'P0001');
  await reject('cross tenant product',()=>setup({...trial,center_id:id('Bcenter')}),'P0001');
  await setup(trial);await setup(trial);
  const configured=(await db.query('select offer_minutes,enabled from private.p04_trial_configuration where org_id=$1 and product_version_id=$2',[trial.org_id,trial.product_version_id])).rows;
  assert.deepEqual(configured,[{offer_minutes:15,enabled:true}]);
  const base={org_id:id('A'),product_version_id:id('productversion'),class_id:null,event_id:null,usage_targets:['lesson']};
  for(const [scope_kind,center_id,discipline_id] of [['center_discipline',id('Acenter'),id('Asalsa')],['center_all_disciplines',id('Acenter'),null],['organization_discipline',null,id('Asalsa')],['organization_all',null,null]])await row('product_scopes',{...base,id:newUuidV7(),scope_kind,center_id,discipline_id});
  await reject('scope discriminator',()=>row('product_scopes',{...base,id:newUuidV7(),scope_kind:'organization_all',center_id:id('Acenter'),discipline_id:null}),'23514');
  await reject('empty eligibility',()=>row('product_scopes',{...base,id:newUuidV7(),scope_kind:'organization_all',center_id:null,discipline_id:null,usage_targets:[]}),'23514');
  assert.equal((await db.query('select count(*)::int n from core.product_versions where id=$1',[id('productversion')])).rows[0].n,1);
 });
 await t.test('U03 external UUIDv4 remains unchanged',async()=>{
  const provider='550e8400-e29b-41d4-a716-446655440000';await row('accounts',{id:id('account'),auth_user_id:provider,state:'active'});
  assert.equal((await db.query('select auth_user_id::text from core.accounts where id=$1',[id('account')])).rows[0].auth_user_id,provider);
 });
 await t.test('U05 database default generation fails closed with no audited DB generator',async()=>reject('no v4 fallback',()=>db.query("insert into core.accounts(state) values('active')"),'0A000'));
 await db.query('rollback');
 }finally{await db.query('rollback');await db.end();}
});


test('S10 nonempty public form requirements pass native validation and reject unknown or duplicate choices',async()=>{
 const db=await connect();
 try{
  const schema=(await db.query("select f->'schema' schema from jsonb_array_elements(private.frontend_settings_fields()) f where f->>'scope'='organization' and f->>'key'='application_form_rules'")).rows[0].schema;
  const valid=async rules=>(await db.query('select private.frontend_setting_valid($1,$2) accepted',[JSON.stringify(rules),schema])).rows[0].accepted;
  const rule={form_id:newUuidV7(),contact_requirement:'email',required_fields:['level']};
  assert.equal(await valid([rule]),true);
  assert.equal(await valid([{...rule,required_fields:[]}]),true);
  for(const field of ['interest','message','partner_name','mode','level'])assert.equal(await valid([{...rule,required_fields:[field]}]),true);
  for(const required_fields of [['unknown'],['level','level'],[1],[null]])assert.equal(await valid([{...rule,required_fields}]),false);
 }finally{await db.end();}
});

test('invitation and erasure lookups have a leading index and the four business keys stay unique',async()=>{
 const db=await connect();
 try{
  const lookups=[
   ['core.invitations','token_hash'],['private.invitation_deliveries','job_id'],
   ['private.p07_lifecycle_events','operation_id'],['private.p07_account_events','account_id'],
   ['private.account_session_labels','account_id'],['private.account_contact_projections','account_id'],
   ['private.p07_lifecycle_previews','account_id']
  ];
  for(const [table,column] of lookups){
   const indexed=await db.query(`select i.indexrelid from pg_index i join pg_attribute a
    on a.attrelid=i.indrelid and a.attnum=i.indkey[0]
    where i.indrelid=$1::regclass and a.attname=$2 and i.indisvalid and i.indisready and i.indpred is null`,[table,column]);
   assert.ok(indexed.rowCount>0,table+'.'+column);
  }
  const keys=[
   ['core.credit_deficits','reservation_id','core.ix_132_credit_deficits'],
   ['core.entitlement_accounts','sale_id','core.ix_117_entitlement_accounts'],
   ['core.merge_requests','preview_id','core.ix_38_merge_requests'],
   ['core.trial_usages','offer_id','core.ix_206_trial_usages']
  ];
  for(const [table,column,removedIndex] of keys){
   const sameKey=await db.query(`select to_regclass($3) is null as removed,exists(
    select 1 from pg_index i where i.indrelid=$1::regclass and i.indisunique
     and i.indisvalid and i.indpred is null and i.indnkeyatts=2
     and pg_get_indexdef(i.indexrelid,1,true)='org_id' and pg_get_indexdef(i.indexrelid,2,true)=$2
   ) as retained`,[table,column,removedIndex]);
   assert.deepEqual(sameKey.rows,[{removed:true,retained:true}],table);
  }
  const view=await db.query(`select 'security_invoker=true'=any(reloptions) as invoker,
   has_table_privilege('anon',oid,'select') as anon,has_table_privilege('authenticated',oid,'select') as authenticated,
   has_table_privilege('service_role',oid,'select') as service from pg_class where oid='private.debt_balance_facts'::regclass`);
  assert.deepEqual(view.rows,[{invoker:true,anon:false,authenticated:false,service:true}]);
 }finally{await db.end();}
});

test('capacity and public address reads keep invoker scope and backend-only access',async()=>{
 const db=await connect();
 try{
  for(const relation of ['private.session_occupancy_sources','private.public_page_routes','private.reservation_count_source','private.student_credit_components']){
   const {rows}=await db.query(`select 'security_invoker=true'=any(reloptions) invoker,
    has_table_privilege('anon',oid,'SELECT') anon,has_table_privilege('authenticated',oid,'SELECT') member,
    has_table_privilege('service_role',oid,'SELECT') backend from pg_class where oid=$1::regclass`,[relation]);
   assert.deepEqual(rows,[{invoker:true,anon:false,member:false,backend:true}],relation);
  }
  const {rows:[counts]}=await db.query(`select relrowsecurity and relforcerowsecurity as isolated,
   has_table_privilege('anon',oid,'SELECT, INSERT, UPDATE, DELETE') as anonymous,
   has_table_privilege('authenticated',oid,'SELECT, INSERT, UPDATE, DELETE') as member,
   has_table_privilege('service_role',oid,'SELECT') as backend
   from pg_class where oid='private.session_booking_counts'::regclass`);
  assert.deepEqual(counts,{isolated:true,anonymous:false,member:false,backend:true});
  for(const routine of ['private.capacity_view(uuid,uuid[],timestamptz)','private.claim_public_address(uuid,text,uuid)',
   'private.member_lesson_item(uuid,uuid,uuid,uuid,boolean,jsonb)','private.person_members_from_root(uuid,uuid)',
   'private.merged_people_page_items(uuid,uuid,uuid[],boolean[])','private.posted_lesson_amount(text,numeric)',
   'private.posted_student_amount(text,numeric)',
   'private.calendar_session_summaries(uuid,uuid,uuid[])','private.sync_session_booking_counts()',
   'private.session_hold_counts(uuid,uuid[],timestamptz)','private.report_daily_occupancy(uuid,uuid[],timestamptz,timestamptz,text)']){
   const {rows}=await db.query(`select not prosecdef invoker,has_function_privilege('anon',oid,'EXECUTE') anon,
    has_function_privilege('authenticated',oid,'EXECUTE') member,has_function_privilege('service_role',oid,'EXECUTE') backend
    from pg_proc where oid=$1::regprocedure`,[routine]);
   assert.deepEqual(rows,[{invoker:true,anon:false,member:false,backend:true}],routine);
  }
 }finally{await db.end();}
});

test('all migrations leave the active collection rule identical to its canonical definition',async()=>{
 const db=await connect();
 const current=async()=>(await db.query(`select pg_get_functiondef(p.oid) definition,p.proacl::text grants,
  has_function_privilege('anon',p.oid,'execute') anonymous,has_function_privilege('authenticated',p.oid,'execute') authenticated,
  has_function_privilege('service_role',p.oid,'execute') service from pg_proc p
  where p.oid='private.record_collection(jsonb,uuid,uuid,uuid,uuid,uuid[],integer)'::regprocedure`)).rows[0];
 try{
  await db.query('begin');
  const installed=await current();
  assert.equal(installed.anonymous,false);
  assert.equal(installed.authenticated,false);
  assert.equal(installed.service,true);
  await db.query(migrationBody(fs.readFileSync('database/collection-allocation.sql','utf8')));
  assert.deepEqual(await current(),installed);
 }finally{await db.query('rollback');await db.end();}
});
