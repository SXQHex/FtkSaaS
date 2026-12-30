import test from 'node:test';
import assert from 'node:assert/strict';
import {preparationFixture} from './starter-preparation-fixture.mjs';
import {authUser,must,call} from './api-client.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';
import {connect} from '../scripts/db.mjs';
import {auditFile,exportFile,reportWorker} from './report-worker-fixture.mjs';
import * as validators from '../supabase/functions/backend-v1/validators.js';
test('W1-BE-33 manager directory discovers historical instructor ledgers and preserves native payment correction',async t=>{
 const f=await preparationFixture(),{db,org,center,api}=f;t.after(()=>db.end());await db.query("update core.saas_plan_versions set name='business' where id=$1",[f.plan]);
 const teacher=await authUser('finance-directory-teacher'),account=await must(teacher,'account_get_v1');
 const person=(await api('person_create_v1',{display_name:'Synthetic historical teacher',contacts:[]})).primary_id;
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,account.id,person]);
 const alias=(await api('person_create_v1',{display_name:'Synthetic old teacher identity',contacts:[]})).primary_id;await db.query("update core.people set state='merged',merged_into_id=$1 where org_id=$2 and id=$3",[person,org,alias]);
 const operation=(await db.query('select id from core.operation_receipts where org_id=$1 order by created_at,id limit 1',[org])).rows[0].id,root=key(),usd=key(),adjust=key();
 const earning=(id,target,amount,currency,at,direction='add',previous=null)=>db.query('insert into core.earnings(id,org_id,center_id,person_id,amount_minor,currency,basis,operation_id,direction,previous_id,created_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[id,org,center,target,amount,currency,{source:'event_fee',currency,quantity:1,excluded_blocked:0},operation,direction,previous,at]);
 await earning(root,alias,100,'TRY','2001-01-01T00:00:00Z');await earning(usd,person,200,'USD','2020-01-01T00:00:00Z');await earning(adjust,alias,20,'TRY','2025-01-01T00:00:00Z','subtract',root);
 const paid=await api('instructor_payment_record_v1',{person_id:alias,earning_ids:[root],amount_minor:'50',currency:'TRY',occurred_at:new Date().toISOString(),payment:{method:'bank_transfer',reference:'Synthetic actual payment'}});
 const read=async body=>{const result=await api('instructor_finance_directory_get_v1',body);assert(validators.success_instructor_finance_directory_get_v1({ok:true,data:result,trace_id:key()}),JSON.stringify(validators.success_instructor_finance_directory_get_v1.errors));return result;};
 let first=await read({view:'earnings',page:{limit:1}});assert.equal(first.items[0].earning.id,root);assert.equal(first.items[0].display_name,(await db.query('select display_name from core.people where id=$1',[person])).rows[0].display_name);assert.equal(first.items[0].earning.remaining_minor,'30');assert.equal(first.items[0].agreement_id,null);assert.equal(first.items[0].session_name,null);assert(first.next_cursor);
 assert.deepEqual(first.totals.map(x=>[x.currency,x.earned_minor,x.paid_minor,x.remaining_minor]),[['TRY','80','50','30'],['USD','200','0','200']]);
 assert.equal((await read({view:'earnings',page:{limit:1,cursor:first.next_cursor}})).items[0].earning.id,usd);
 const allEarnings=await read({view:'earnings',page:{limit:200}});
 const oldHash=(await db.query('select md5($1::jsonb::text) hash',[JSON.stringify(allEarnings.items)])).rows[0].hash;
 const token=JSON.parse(Buffer.from(first.next_cursor,'hex'));
 const oldCursor=Buffer.from(JSON.stringify({...token,fingerprint:oldHash})).toString('hex');
 assert.equal((await read({view:'earnings',page:{limit:1,cursor:oldCursor}})).items[0].earning.id,usd);
 await db.query('begin');
 try{
  const snapshot=async page=>(await db.query(`select private.instructor_finance_directory($1,o.id,$2,o.owner_person_id,l.account_id)->'data' as data
   from core.organizations o join core.account_links l on l.org_id=o.id and l.person_id=o.owner_person_id where o.id=$3`,
   [{org_id:org,center_id:center,view:'earnings',page},center,org])).rows[0].data;
  const currentCursor=(await snapshot({limit:1})).next_cursor;
  const previousCursor=Buffer.from(JSON.stringify({...JSON.parse(Buffer.from(currentCursor,'hex')),fingerprint:oldHash})).toString('hex');
  assert.equal((await snapshot({limit:1,cursor:previousCursor})).items[0].earning.id,usd);
  await earning(key(),person,1,'USD','2025-02-01T00:00:00Z','subtract',usd);
  for(const cursor of [previousCursor,currentCursor]){
   await db.query('savepoint stale_cursor');
   await assert.rejects(snapshot({limit:1,cursor}),/VERSION_CONFLICT/);
   await db.query('rollback to stale_cursor');
  }
 }finally{await db.query('rollback');}
 const people=await read({view:'instructors',page:{}});assert.equal(people.items.length,1);assert.equal(people.items[0].person_id,person);assert.deepEqual(people.items[0].agreement_ids,[]);
 const closed=await read({view:'instructors',include_closed_session_count:true,page:{limit:1}});
 const selected=await read({view:'instructors',person_id:person,page:{}});
 assert.equal(closed.items[0].closed_session_count,selected.closed_session_count);
 assert.equal(closed.items[0].closed_session_count,0);
 const payments=await read({view:'payments',page:{}});assert.equal(payments.items.length,1);assert.equal(payments.items[0].payment.reference,'Synthetic actual payment');assert.equal(payments.items[0].root_payment_id,paid.primary_id);
 const corrected=await api('instructor_payment_correct_v1',{payment_id:paid.primary_id,expected_version:payments.items[0].version,correction:{direction:'decrease',amount_minor:'10',currency:'TRY',occurred_at:new Date().toISOString()},reason:'Synthetic actual correction'});assert(corrected.primary_id);
 const current=await read({view:'payments',page:{}});assert.equal(current.items.length,2);assert.equal(current.items[0].version,2);assert.equal(current.items[1].previous_id,paid.primary_id);assert.equal(current.items[1].reason,'Synthetic actual correction');assert.equal(current.totals[0].paid_minor,'40');
 await db.query("update core.saas_plan_versions set features=(select array_agg(distinct x) from unnest(features||array['F28','F06','F19']) x) where id=$1",[f.plan]);const signed=await api('report_get_v1',{report:'instructor_balances',filters:{center_ids:[center],interval:{starts_at:'2025-01-01T00:00:00Z',ends_at:'2026-01-01T00:00:00Z'}},page:{limit:200}});assert.equal(signed.rows.items.find(x=>x.group_key==='earning_accrual').amount_minor,'-20');assert.equal(signed.totals.find(x=>x.group_key==='earning_accrual').amount_minor,'-20');
 const scope={org_id:org,center_id:center};assert.equal((await call(teacher,'instructor_finance_directory_get_v1',{...scope,view:'payments',person_id:person,page:{}})).result.error.code,'FORBIDDEN');
 assert.equal((await call(f.owner,'instructor_finance_directory_get_v1',{...scope,view:'payments',page:{cursor:first.next_cursor}})).result.ok,false);
 const bounded=await read({view:'earnings',interval:{starts_at:'2019-01-01T00:00:00Z',ends_at:'2021-01-01T00:00:00Z'},page:{}});assert.deepEqual(bounded.items.map(x=>x.earning.id),[usd]);assert.deepEqual(bounded.totals.map(x=>[x.currency,x.earned_minor,x.paid_minor]),[['USD','200','0']]);
 const manager=await authUser('finance-directory-manager'),managerAccount=await must(manager,'account_get_v1'),managerPerson=(await api('person_create_v1',{display_name:'Synthetic temporary manager',contacts:[]})).primary_id;await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,managerAccount.id,managerPerson]);await api('center_manager_assign_v1',{person_id:managerPerson});assert.equal((await api('instructor_finance_directory_get_v1',{view:'earnings',page:{}},manager)).items.length,3);await db.query("update core.role_assignments set state='inactive',version=version+1 where org_id=$1 and person_id=$2",[org,managerPerson]);assert.equal((await call(manager,'instructor_finance_directory_get_v1',{org_id:org,center_id:center,view:'earnings',page:{}})).result.error.code,'FORBIDDEN');
 await db.query("update core.saas_plan_versions set features=array_remove(features,'F20') where id=$1",[f.plan]);try{assert.equal((await call(f.owner,'instructor_finance_directory_get_v1',{org_id:org,center_id:center,view:'payments',page:{}})).result.error.code,'PLAN_FEATURE_UNAVAILABLE');}finally{await db.query("update core.saas_plan_versions set features=features||array['F20'] where id=$1",[f.plan]);}

 const correction={
  org_id:org,payment_id:paid.primary_id,expected_version:current.items[0].version,
  correction:{direction:'decrease',amount_minor:'5',currency:'TRY',occurred_at:new Date().toISOString()},
  reason:'Synthetic correction without request center',
 };
 const otherCenter=(await must(f.owner,'center_create_v1',{org_id:org,name:'Other payment center',timezone:'UTC'},key())).primary_id;
 const wrongCenter=await call(f.owner,'instructor_payment_correct_v1',{...correction,center_id:otherCenter},key());
 assert.equal(wrongCenter.result.error?.code,'NOT_FOUND');
 const derivedCenter=await must(f.owner,'instructor_payment_correct_v1',correction,key());
 assert.equal(derivedCenter.version,correction.expected_version+1);
});
test('W1-BE-30 native reports keep gross sales separate from collections and expose scoped import discovery',async t=>{
 const f=await preparationFixture({schedule:true}),{db,org,center,api}=f;t.after(()=>db.end());
 const start=Date.parse(f.day(4)+'T12:00:00Z'),session=(await api('session_create_v1',{discipline_id:f.discipline,format:'group',interval:{starts_at:new Date(start).toISOString(),ends_at:new Date(start+3600000).toISOString()},resources:[{kind:'room',id:f.room}],assignments:[{person_id:f.person,duty:'instructor'}],capacity:{total:8}})).primary_id;
 // The scheduling API needs a future date. Use the finance fixtures' historical period for reporting.
 await db.query("update core.sessions set starts_at='2026-01-12T12:00:00Z',ends_at='2026-01-12T13:00:00Z' where org_id=$1 and id=$2",[org,session]);
 await db.query("update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F28','F31','F33','F06','F19','F29','F20']) x) where id=$1",[f.plan]);
 const person=(await api('person_create_v1',{display_name:'Synthetic report buyer',contacts:[]})).primary_id;await api('student_activate_v1',{person_id:person});
 const product=(await api('product_publish_v1',{terms:{name:'Immutable report package',kind:'credits',booking_mode:'flexible',credits:1,price_minor:'100',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:f.discipline,usage_targets:['lesson']}]}})).primary_id;
 const interval={starts_at:'2026-01-01T00:00:00Z',ends_at:'2027-01-01T00:00:00Z'},sale=key();
 for(const [id,amount,currency,state] of [[sale,100,'TRY','active'],[key(),200,'TRY','terminated'],[key(),300,'USD','expired']])await db.query("insert into core.sales(id,org_id,center_id,person_id,product_version_id,net_minor,currency,valid_from,state,terms_hash,start_date,end_date,timezone,paid_days,created_at) values($1,$2,$3,$4,$5,$6,$7,'2026-01-01',$8,$9,'2026-01-01','2026-02-01','UTC',31,'2026-01-12T10:00:00Z')",[id,org,center,person,product,amount,currency,state,'a'.repeat(64)]);
 const report=(kind,extra={})=>api('report_get_v1',{report:kind,filters:{interval,center_ids:[center],...extra},page:{limit:1}});
 const gross=await report('sales');assert.equal(gross.rows.items.length,1);assert(gross.rows.next_cursor);assert.deepEqual(gross.totals.map(x=>[x.currency,x.amount_minor]),[['TRY','300'],['USD','300']]);assert.equal(gross.rows.items[0].period_start,'2026-01-12');
 const salesPage={report:'sales',filters:{interval,center_ids:[center]},page:{limit:1,cursor:gross.rows.next_cursor}};
 const grossNext=await api('report_get_v1',salesPage);
 assert.equal(grossNext.rows.items[0].currency,'USD');
 assert.deepEqual(grossNext.totals,gross.totals);
 const {rows:[{legacy_cursor}]}=await db.query(`select private.p06_page(
  private.p06_report_rows($1,$2,array[$3::uuid]),'{"limit":1}',
  convert_from(decode($4,'hex'),'UTF8')::jsonb->>'scope',statement_timestamp())->>'next_cursor' legacy_cursor`,
  [salesPage,org,center,gross.rows.next_cursor]);
 const legacyNext=await api('report_get_v1',{...salesPage,page:{limit:1,cursor:legacy_cursor}});
 assert.deepEqual(legacyNext.rows.items,grossNext.rows.items);
 assert.deepEqual(legacyNext.totals,grossNext.totals);
 assert.equal((await call(f.owner,'report_get_v1',{...salesPage,org_id:org,center_id:center,filters:{...salesPage.filters,currency:'TRY'}})).result.error.code,'VALIDATION_FAILED');
 const packages=await report('sales',{breakdown:'product'});assert.equal(packages.rows.items[0].product_name,'Immutable report package');assert.equal(packages.rows.items[0].product_version_id,product);
 const debt=key();await db.query("insert into core.debts(id,org_id,center_id,person_id,sale_id,amount_minor,currency,due_at,state) values($1,$2,$3,$4,$5,100,'TRY','2026-01-12','open')",[debt,org,center,person,sale]);
 await api('collection_record_v1',{person_id:person,amount_minor:'50',currency:'TRY',occurred_at:'2026-01-12T12:00:00Z',debt_ids:[debt],payment:{method:'cash'}});
 // XREQ-094. A package-backed registration is still a registration, never another package sale.
 await db.query("insert into core.entitlement_accounts(id,org_id,sale_id,person_id,state,balance_version) values($1,$2,$3,$4,'active',1)",[key(),org,sale,person]);
 await db.query(`insert into core.entitlement_movements(id,org_id,sale_id,person_id,kind,quantity,operation_id)
  select $1,$2,$3,$4,'grant',1,id from core.operation_receipts where org_id=$2 order by id limit 1`,[key(),org,sale,person]);
 const debtor=(await report('collections_debts',{detail:'debtors',currency:'TRY'})).rows.items[0];
 assert.equal(debtor.person_id,person);
 assert.equal(debtor.display_name,'Synthetic report buyer');
 assert.equal(debtor.amount_minor,'50');
 assert.equal(Date.parse(debtor.last_payment_at),Date.parse('2026-01-12T12:00:00Z'));
 assert.equal(Date.parse(debtor.due_at),Date.parse('2026-01-12T00:00:00Z'));
 assert.deepEqual([debtor.credits,debtor.timed_count],[1,0]);
 for(const [linked,state] of [[null,'active'],[sale,'completed'],[null,'cancelled']]){
  const event=key();
  await db.query(`insert into core.events(id,org_id,center_id,name,starts_at,ends_at,timezone,venue,nominal,maximum,state,terms,published,attendance_state,attendance_revision)
   values($1,$2,$3,'Report event','2026-01-15','2026-01-16','UTC',$4,6,6,'published',$5,true,'open',0)`,
   [event,org,center,{kind:'external',timezone:'UTC',name:'Event',address:'Venue'},{fee_minor:'35',currency:'TRY'}]);
  await db.query(`insert into core.event_registrations(id,org_id,center_id,event_id,person_id,amount_minor,currency,terms_hash,state,attendance_result,terms_snapshot,package_sale_id,created_at)
   values($1,$2,$3,$4,$5,35,'TRY',$6,$7,'unmarked','{}',$8,'2026-01-12T11:00:00Z')`,
   [key(),org,center,event,person,'a'.repeat(64),state,linked]);
 }
 const combined=await report('sales',{detail:'weekly_sales',currency:'TRY',person_ids:[person]});
 assert.deepEqual(combined.totals.map(x=>[x.group_key,x.count,x.amount_minor]),[['event_registrations',2,'35'],['package_sales',2,'300']]);
 assert.equal(combined.rows.items[0].period_start,'2026-01-12');
 assert(combined.rows.next_cursor);
 const more=await api('report_get_v1',{report:'sales',filters:{interval,center_ids:[center],detail:'weekly_sales',currency:'TRY',person_ids:[person]},
  page:{limit:1,cursor:combined.rows.next_cursor}});
 assert.equal(more.rows.items[0].group_key,'package_sales');
 assert.deepEqual(more.totals,combined.totals);
 assert.equal((await call(f.owner,'report_get_v1',{org_id:org,center_id:center,report:'sales',
  filters:{interval,center_ids:[center],detail:'debtors'},page:{}})).result.error.code,'VALIDATION_FAILED');
 const collections=await report('collection_breakdown',{breakdown:'product'});assert.equal(collections.totals[0].amount_minor,'50');assert.equal(collections.rows.items[0].product_version_id,product);assert.equal((await report('sales')).totals[0].amount_minor,'300');
 const product2=(await api('product_publish_v1',{terms:{name:'Second immutable report package',kind:'credits',booking_mode:'flexible',credits:1,price_minor:'80',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:f.discipline,usage_targets:['lesson']}]}})).primary_id;
 const sale2=key(),debt2=key();await db.query("insert into core.sales(id,org_id,center_id,person_id,product_version_id,net_minor,currency,valid_from,state,terms_hash,start_date,end_date,timezone,paid_days,created_at) values($1,$2,$3,$4,$5,80,'TRY','2026-01-01','active',$6,'2026-01-01','2026-02-01','UTC',31,'2026-01-12T10:00:00Z')",[sale2,org,center,person,product2,'b'.repeat(64)]);await db.query("insert into core.debts(id,org_id,center_id,person_id,sale_id,amount_minor,currency,due_at,state) values($1,$2,$3,$4,$5,80,'TRY','2026-01-12','open')",[debt2,org,center,person,sale2]);
 const cash2=await api('collection_record_v1',{person_id:person,amount_minor:'160',currency:'TRY',occurred_at:'2026-01-12T12:00:00Z',debt_ids:[debt,debt2],payment:{method:'cash'}});
 const allCollections=async breakdown=>(await api('report_get_v1',{report:'collection_breakdown',filters:{interval,center_ids:[center],breakdown},page:{limit:200}}));
 let productRows=await allCollections('product');assert.equal(productRows.totals[0].amount_minor,'210');assert.equal(productRows.totals[0].count,2);assert.equal((await allCollections('person')).totals[0].count,2);assert.equal(productRows.totals[0].amount_minor,(await allCollections('person')).totals[0].amount_minor);assert(productRows.rows.items.some(x=>x.product_version_id===product2&&x.amount_minor==='80'));assert(productRows.rows.items.some(x=>x.product_version_id===null&&x.amount_minor==='30'));
 const correction={amount_minor:'40',currency:'TRY',occurred_at:'2026-01-12T13:00:00Z',direction:'decrease'},change=await api('collection_correct_preview_v1',{cash_movement_id:cash2.primary_id,correction,reason:'Synthetic linked decrease'});assert.deepEqual(change.blockers,[]);await api('collection_correct_apply_v1',{preview:{id:change.id,token:change.token}});productRows=await allCollections('product');assert.equal(productRows.totals[0].amount_minor,'170');assert.equal(productRows.totals[0].amount_minor,(await allCollections('person')).totals[0].amount_minor);
 const collectionQuery={
  report:'collection_breakdown',
  filters:{interval,center_ids:[center],breakdown:'product',person_ids:[person],currency:'TRY'}
 };
 const firstCollectionPage=await api('report_get_v1',{...collectionQuery,page:{limit:1}});
 assert(firstCollectionPage.rows.next_cursor);
 const secondCollectionPage=await api('report_get_v1',{
  ...collectionQuery,page:{limit:1,cursor:firstCollectionPage.rows.next_cursor}
 });
 assert.deepEqual(firstCollectionPage.totals,[{group_key:'collections',currency:'TRY',count:2,amount_minor:'170'}]);
 assert.deepEqual(secondCollectionPage.totals,firstCollectionPage.totals);
 assert.deepEqual([...firstCollectionPage.rows.items,...secondCollectionPage.rows.items],productRows.rows.items.slice(0,2));
 const noCollections=await api('report_get_v1',{
  ...collectionQuery,filters:{...collectionQuery.filters,currency:'USD'},page:{limit:1}
 });
 assert.deepEqual(noCollections.rows.items,[]);
 assert.deepEqual(noCollections.totals,[]);

 assert.equal((await api('import_directory_get_v1',{page:{}})).limits,null);await db.query('insert into private.p06_configuration values($1,2097152,5000,16777216)',[org]);
 const directory=await api('import_directory_get_v1',{page:{}});assert.deepEqual(directory.limits,{max_bytes:2097152,max_rows:5000});assert.equal(directory.items.length,0);

 const metrics=await report('session_metrics');assert(metrics.rows.items.some(x=>x.session_id===session));const all=await api('report_get_v1',{report:'session_metrics',filters:{interval,center_ids:[center]},page:{limit:200}});assert.equal(all.rows.items.find(x=>x.group_key==='occupancy').basis_count,8);assert.equal(all.rows.items.find(x=>x.group_key==='closed_attendance').count,0);assert.equal(all.totals.find(x=>x.group_key==='closed_attendance').basis_count,1);assert.equal(all.totals.find(x=>x.group_key==='closed_attendance').ratio_bps,0);
 const emptyBalances=await report('instructor_balances');assert.deepEqual(emptyBalances.rows.items,[]);assert.equal(emptyBalances.totals.find(x=>x.group_key==='closed_sessions').count,0);
 // Historical native ledger fixtures: two earning roots, one actually closed source session.
 const receipt=(await db.query('select id from core.operation_receipts where org_id=$1 order by created_at,id limit 1',[org])).rows[0].id;await db.query("update core.sessions set attendance_state='closed' where id=$1",[session]);
 assert(metrics.rows.next_cursor);
 const staleMetrics=await call(f.owner,'report_get_v1',{org_id:org,center_id:center,report:'session_metrics',
  filters:{interval,center_ids:[center]},page:{limit:1,cursor:metrics.rows.next_cursor}});
 assert.equal(staleMetrics.result.error.code,'VERSION_CONFLICT');
 const closed=()=>report('session_metrics',{detail:'attendance'});
 const byInstructor=()=>report('session_metrics',{detail:'instructors',currency:'TRY'});
 const empty=(await closed()).rows.items[0];
 assert.deepEqual([empty.discipline_id,empty.class_id,empty.count,empty.basis_count,empty.ratio_bps],[f.discipline,null,0,0,null]);
 const policy=(await f.rows('select id from core.policy_versions where org_id=$1 limit 1',[org]))[0].id;
 const reservation=key(),missing=key();
 for(const [id,p,result] of [[reservation,person,'attended'],[missing,f.person,'no_show']]){
  await db.query("insert into core.reservations(id,org_id,center_id,session_id,person_id,mode,state,policy_version_id) values($1,$2,$3,$4,$5,'flexible','completed',$6)",[id,org,center,session,p,policy]);
  await db.query('insert into core.attendance_entries(id,org_id,center_id,reservation_id,result) values($1,$2,$3,$4,$5)',[key(),org,center,id,result]);
 }
 const actual=await closed();
 assert.equal(actual.rows.items[0].session_id,session);
 assert.deepEqual(actual.totals.map(x=>[x.count,x.basis_count,x.ratio_bps]),[[1,2,5000]]);
 const revision=async (n,teachers,price)=>{
  const snapshot=teachers.map(person_id=>({person_id,performed:true,participants:[
   {reservation_id:reservation,quantity:2,unit_minor:price,currency:'TRY',trial:false},
   {reservation_id:missing,quantity:1,unit_minor:'500',currency:'TRY',trial:false}]}));
  await db.query(`insert into core.attendance_closures(id,org_id,center_id,session_id,revision,closed_by,closed_at,plan_snapshot,rights_snapshot,earnings_snapshot)
   values($1,$2,$3,$4,$5,$6,now(),'{}','[]',$7)`,[key(),org,center,session,n,f.person,JSON.stringify(snapshot)]);
 };
 await revision(1,[f.person],'45');
 const single=(await byInstructor()).rows.items[0];
 assert.deepEqual([single.person_id,single.count,single.session_count,single.amount_minor],[f.person,1,1,'90']);
 await revision(2,[f.person,person],'45');
 const multiple=(await byInstructor()).rows.items[0];
 assert.deepEqual([multiple.group_key,multiple.person_id,multiple.count,multiple.amount_minor],['unallocated',null,1,'90']);
 await revision(3,[f.person],null);
 const unknown=(await byInstructor()).rows.items[0];
 assert.deepEqual([unknown.group_key,unknown.person_id,unknown.count,unknown.amount_minor],['unpriced',null,1,null]);
 for(const amount of [10,20])await db.query("insert into core.earnings(id,org_id,center_id,person_id,session_id,amount_minor,currency,basis,operation_id,direction,created_at) values($1,$2,$3,$4,$5,$6,'TRY',$7,$8,'add','2026-01-12T10:00:00Z')",[key(),org,center,f.person,session,amount,{source:'event_fee',currency:'TRY',quantity:1,excluded_blocked:0},receipt]);
 const balances=await api('report_get_v1',{report:'instructor_balances',filters:{interval,center_ids:[center]},page:{limit:1}});assert.equal(balances.totals.find(x=>x.group_key==='closed_sessions').count,1);assert.equal(balances.totals.find(x=>x.group_key==='earning_accrual').amount_minor,'30');assert.equal(balances.rows.items.length,1);

 const other=await authUser('report-directory-outsider');assert.equal((await call(other,'import_directory_get_v1',{org_id:org,center_id:center,page:{}})).result.ok,false);
 const completeTracking=await api('tracking_directory_get_v1',{page:{limit:200}});assert(completeTracking.items.length>1);
 const audit=await api('audit_list_v1',{page:{limit:1}});assert.equal(audit.items.length,1);assert.equal(audit.items[0].result,'recorded');assert(audit.items[0].module);assert(audit.next_cursor);assert(!JSON.stringify(audit).includes('actor_account_id'));
 const tracking=await api('tracking_directory_get_v1',{page:{limit:1}});assert(tracking.summary.operations>0);assert.equal(tracking.items.length,1);assert(!JSON.stringify(tracking).includes('operation_key'));assert(!JSON.stringify(tracking).includes('token'));assert(!JSON.stringify(tracking).includes('scope_hash'));
 const selected=await api('tracking_directory_get_v1',{kind:'operation',query:'product_publish_v1',page:{}});assert(selected.items.length>=1);assert(selected.items.every(x=>x.operation==='product_publish_v1'));
});
test('W1-BE-30/34 real private CSV worker exposes whole-file filters and only the original account jobs',async t=>{
 const {createHash}=await import('node:crypto'),{context}=await import('./api-client.mjs');
 const f=await preparationFixture(),{db,org,center,api}=f;await db.query("update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F28','F31','F33','F06','F19','F29','F20']) x) where id=$1",[f.plan]);await db.query('insert into private.p06_configuration values($1,2097152,5000,16777216)',[org]);
 const worker=await reportWorker(t,db,org),text='source_key,display_name,email\r\na,Synthetic CSV first,first@example.invalid\r\nb,Synthetic CSV second,second@example.invalid\r\n',checksum=createHash('sha256').update(text).digest('hex');
 const file=await api('import_upload_prepare_v1',{filename:'discovery.csv',mime:'text/csv',bytes:Buffer.byteLength(text),checksum});const sent=await fetch(new URL(file.upload_url,context().env.API_URL),{method:'PUT',headers:{apikey:context().env.ANON_KEY,'content-type':'text/csv'},body:text});assert.equal(sent.ok,true);await api('file_upload_complete_v1',{file_id:file.file_id,checksum});
 const mapping={columns:[{source_column:'source_key',target:'source_key'},{source_column:'display_name',target:'display_name'},{source_column:'email',target:'email'}]},job=await api('import_preview_v1',{file_id:file.file_id,mapping,source_namespace:'discovery-test'});
 const before=await api('import_directory_get_v1',{page:{limit:1}});assert.equal(before.items[0].job_id,job.job_id);assert.equal(before.items[0].phase,'preview');await worker.drain();
 const status=await api('job_status_get_v1',{job_id:job.job_id});assert.equal(status.state,'succeeded');assert.equal(status.progress_count,2);const preview=await api('preview_get_v1',{preview_id:status.result_reference.id});assert(preview.token);
 const first=await api('import_rows_list_v1',{job_id:job.job_id,include_details:true,page:{limit:1}});assert.equal(first.items.length,1);assert(first.next_cursor);assert.equal(first.items[0].student_preview.display_name,'Synthetic CSV first');assert.deepEqual(first.items[0].student_preview.contacts,[{kind:'email',value:'first@example.invalid'}]);
 await db.query('begin');
 try{
  await db.query("update core.import_rows set source_key='a' where org_id=$1 and job_id=$2 and row_number=2",[org,job.job_id]);
  const {rows:[{page}]}=await db.query(`select private.import_rows_page($3,j,l.person_id,j.requester_account_id) page
   from core.import_jobs j join core.account_links l on l.org_id=j.org_id and l.account_id=j.requester_account_id and l.state='active'
   where j.org_id=$1 and j.id=$2`,[org,job.job_id,{query:'second',state:'valid',include_details:true,page:{limit:1}}]);
  assert.equal(page.items.length,1);
  assert.deepEqual(page.items[0].student_preview.warnings,['duplicate_source_key']);
 }finally{await db.query('rollback');}
 const filtered=await api('import_rows_list_v1',{job_id:job.job_id,include_details:true,query:'second',state:'valid',page:{limit:1}});assert.equal(filtered.items.length,1);assert.equal(filtered.items[0].row_number,2);assert.equal(filtered.next_cursor,null);
 const jobs=await api('tracking_directory_get_v1',{kind:'job',page:{limit:1}});assert.equal(jobs.items[0].id,job.job_id);assert.equal(jobs.items[0].progress_count,2);assert.equal(jobs.summary.jobs,1);assert.equal(jobs.summary.attention,1);assert.equal(jobs.summary.running,0);assert.equal(jobs.summary.retry,0);assert(jobs.summary.completed>0);const previews=await api('tracking_directory_get_v1',{kind:'preview',page:{}});assert(previews.items.some(x=>x.id===status.result_reference.id));assert(!JSON.stringify(previews).includes(preview.token));
 const trackJob=async id=>(await api('tracking_directory_get_v1',{kind:'job',query:id,page:{}})).items[0];
 const tracked=await trackJob(job.job_id);assert.equal(tracked.file_name,'discovery.csv');assert(tracked.attempts>=1);assert.equal(tracked.max_attempts,3);assert.equal(tracked.failure_reason,undefined);
 assert.deepEqual(tracked.import_source,{file_id:file.file_id,file_name:'discovery.csv',mapping,source_namespace:'discovery-test',rerun_available:true});
 assert((await api('tracking_directory_get_v1',{query:'discovery.csv',page:{}})).items.some(x=>x.id===job.job_id));
 const badMapping={columns:[{source_column:'source_key',target:'source_key'},{source_column:'missing',target:'display_name'}]};
 const refusedFile=(await call(f.owner,'import_preview_v1',{org_id:org,center_id:center,file_id:file.file_id,mapping:badMapping,source_namespace:'discovery-test'},key())).result;
 assert.equal(refusedFile.ok,false);assert.equal(refusedFile.error.code,'VALIDATION_FAILED');
 const fileAttempt=(await api('audit_list_v1',{outcome:'rejected',page:{limit:200}})).items.find(x=>x.id===refusedFile.error.trace_id);
 assert.equal(fileAttempt.action,'import_preview_v1');assert.equal(fileAttempt.failure_reason,'mapping_mismatch');assert.deepEqual(fileAttempt.subject,{type:'files',id:file.file_id});assert.equal(fileAttempt.subject_title,'discovery.csv');
 assert((await api('audit_list_v1',{page:{limit:200}})).items.every(x=>x.failure_reason===null));
 assert.equal((await trackJob(job.job_id)).import_result,undefined);
 const partialCsv='source_key,display_name,email\r\nc,Synthetic CSV valid,valid@example.invalid\r\nd,Synthetic CSV invalid,invalid-email\r\n';
 const partialChecksum=createHash('sha256').update(partialCsv).digest('hex');
 const partialFile=await api('import_upload_prepare_v1',{filename:'partial.csv',mime:'text/csv',bytes:Buffer.byteLength(partialCsv),checksum:partialChecksum});
 const partialUpload=await fetch(new URL(partialFile.upload_url,context().env.API_URL),{method:'PUT',headers:{apikey:context().env.ANON_KEY,'content-type':'text/csv'},body:partialCsv});
 assert.equal(partialUpload.ok,true);
 await api('file_upload_complete_v1',{file_id:partialFile.file_id,checksum:partialChecksum});
 const partialJob=await api('import_preview_v1',{file_id:partialFile.file_id,mapping,source_namespace:'discovery-partial'});
 await worker.drain();
 const prepared=await api('job_status_get_v1',{job_id:partialJob.job_id});
 const partialPreview=await api('preview_get_v1',{preview_id:prepared.result_reference.id});
 assert.equal(partialPreview.import_summary.valid_rows,1);
 assert.equal((await trackJob(partialJob.job_id)).import_result,undefined);
 await api('import_apply_v1',{preview:{id:partialPreview.id,token:partialPreview.token}});
 assert.equal((await trackJob(partialJob.job_id)).import_result,undefined);
 await worker.drain();
 const applied=await trackJob(partialJob.job_id);
 assert.equal(applied.state,'succeeded');
 assert.deepEqual(applied.import_result,{outcome:'partial',total_rows:2,applied_rows:1,replayed_rows:0,skipped_rows:1,failed_rows:0,unprocessed_rows:0});
 assert.equal(applied.retry_mode,'none');
 // Model a terminal failure after an earlier batch committed and before the remaining row ran.
 await db.query("update core.import_rows set state='valid',error_code=null where job_id=$1 and row_number=2",[partialJob.job_id]);
 await db.query("update core.import_jobs set state='failed' where id=$1",[partialJob.job_id]);
 await db.query("update core.outbox_jobs set state='failed' where id=$1",[partialJob.job_id]);
 const failed=await trackJob(partialJob.job_id);
 assert.equal(failed.state,'failed');
 assert.deepEqual(failed.import_result,{outcome:'partial',total_rows:2,applied_rows:1,replayed_rows:0,skipped_rows:0,failed_rows:0,unprocessed_rows:1});
 assert.equal(failed.retry_mode,'none');
 assert.equal(failed.import_source.rerun_available,true);assert.equal(failed.file_name,'partial.csv');
 // Losing import access closes the retry without hiding the record; staff need import.execute to see any of it.
 assert.equal(failed.can_retry,true);
 await db.query("update core.saas_plan_versions set features=array_remove(features,'F31') where id=$1",[f.plan]);
 const closed=await trackJob(partialJob.job_id);assert.equal(closed.state,'failed');assert.equal(closed.can_retry,false);assert.equal(closed.import_source.rerun_available,false);
 await db.query("update core.saas_plan_versions set features=features||array['F31'] where id=$1",[f.plan]);
 const reader=await authUser('tracking-import-reader'),readerAccount=await must(reader,'account_get_v1'),readerPerson=(await api('person_create_v1',{display_name:'Synthetic import reader',contacts:[]})).primary_id;
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,readerAccount.id,readerPerson]);
 await api('role_assign_v1',{person_id:readerPerson,role:'staff',scope:{center_id:center}});
 const allow=permission=>db.query('insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,$5,true)',[key(),org,center,readerPerson,permission]);
 const asReader=async()=>JSON.stringify([await must(reader,'tracking_directory_get_v1',{org_id:org,center_id:center,page:{limit:200}}),await must(reader,'audit_list_v1',{org_id:org,center_id:center,outcome:'all',page:{limit:200}})]);
 await allow('report.read');const withoutImport=await asReader();assert(withoutImport.includes('role_assign_v1'));
 for(const hidden of ['discovery.csv','partial.csv','discovery-test',file.file_id,partialFile.file_id,partialJob.job_id])assert(!withoutImport.includes(hidden),hidden);
 await allow('import.execute');const withImport=await asReader();assert(withImport.includes('partial.csv'));assert(!withImport.includes('"can_retry":true'));
 const attention=(await api('tracking_directory_get_v1',{page:{limit:200}})).summary.needs_attention;assert(attention.partial_imports>=1);
 assert.equal(attention.total,attention.previews+attention.partial_imports+attention.report_retries+attention.automation_runs);
 const rerun=await api('import_preview_v1',{file_id:failed.import_source.file_id,mapping:failed.import_source.mapping,source_namespace:failed.import_source.source_namespace});
 assert.notEqual(rerun.job_id,partialJob.job_id);assert.equal((await trackJob(rerun.job_id)).import_source.file_id,partialFile.file_id);
 await db.query("update core.outbox_jobs set state='running',lease_until=now()-interval '1 minute' where id=$1",[rerun.job_id]);
 await db.query("update core.outbox_jobs set state='failed',lease_until=null where id=$1",[rerun.job_id]);
 assert.equal((await trackJob(rerun.job_id)).failure_reason,'timeout');
 const outsider=await authUser('tracking-other-account');assert.equal((await call(outsider,'tracking_directory_get_v1',{org_id:org,center_id:center,page:{}})).result.ok,false);
 const moduleX=await api('audit_list_v1',{module:'X',page:{limit:200}});assert.deepEqual(moduleX.items.filter(x=>/^(import|file)_/.test(x.action)).map(x=>[x.action,x.subject.id]),[['import_apply_v1',partialJob.job_id]]);assert(moduleX.items.every(x=>x.module==='X'));
 const csvBuyer=(await api('person_create_v1',{display_name:'Synthetic CSV export buyer',contacts:[]})).primary_id;const csvProduct=(await api('product_publish_v1',{terms:{name:'=Synthetic, "CSV" package',kind:'credits',booking_mode:'flexible',credits:1,price_minor:'100',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'none'},scopes:[{scope_kind:'center_all_disciplines',center_id:center,discipline_id:null,usage_targets:['lesson']}]}})).primary_id;
 const published=(await api('audit_list_v1',{query:'product_publish_v1',page:{limit:200}})).items.find(x=>x.subject.id===csvProduct);
 assert.deepEqual(published.diff.changes.filter(x=>['price_minor','currency'].includes(x.field)),[{field:'price_minor',old_value:null,new_value:'100'},{field:'currency',old_value:null,new_value:'TRY'}]);
 await db.query("insert into core.sales(id,org_id,center_id,person_id,product_version_id,net_minor,currency,valid_from,state,terms_hash,start_date,end_date,timezone,paid_days,created_at) values($1,$2,$3,$4,$5,100,'TRY','2026-01-01','active',$6,'2026-01-01','2026-02-01','UTC',31,'2026-01-12T10:00:00Z')",[key(),org,center,csvBuyer,csvProduct,'c'.repeat(64)]);
 const interval={starts_at:'2026-01-01T00:00:00Z',ends_at:'2027-01-01T00:00:00Z'};const exported=await api('report_export_start_v1',{report:'sales',filters:{interval,center_ids:[center],breakdown:'product'},format:'csv',columns:['group_key','product_name','currency','amount_minor']});await worker.drain();assert.equal((await api('job_status_get_v1',{job_id:exported.job_id})).state,'succeeded');const descriptor=await api('report_file_get_v1',{job_id:exported.job_id});assert(descriptor.file_id);const bytes=(await db.query('select body from private.p06_export_files where file_id=$1',[descriptor.file_id])).rows[0].body.toString();assert.equal(bytes,`group_key,product_name,currency,amount_minor\r\n"gross_sales:${csvProduct}","'=Synthetic, ""CSV"" package","TRY","100"\r\n`);
 const metadata=(await trackJob(exported.job_id)).report_file;
 assert.equal(metadata.report_kind,'sales');
 assert.deepEqual(metadata.interval,interval);
 assert.equal(metadata.filename,'report-'+exported.job_id+'.csv');
 assert.equal(metadata.expires_at,descriptor.expires_at);
 assert(Math.abs(Date.parse(metadata.expires_at)-Date.parse(metadata.ready_at)-7*86400000)<10000);
 assert.deepEqual([metadata.exported_rows,metadata.skipped_rows,metadata.deleted_at],[1,0,null]);
 const reportCsv=async(report,detail,columns)=>{
  const queued=await api('report_export_start_v1',{report,filters:{interval,center_ids:[center],detail,currency:'TRY'},format:'csv',columns});
  assert.equal((await trackJob(queued.job_id)).report_file.ready_at,null);
  await worker.drain();
  const file=await api('report_file_get_v1',{job_id:queued.job_id});
  const info=(await trackJob(queued.job_id)).report_file;
  assert.equal(info.detail,detail??null);
  assert.equal(info.currency,'TRY');
  const body=(await db.query('select body from private.p06_export_files where file_id=$1',[file.file_id])).rows[0].body.toString();
  assert.equal(body.split('\r\n').length-2,info.exported_rows);
  return body;
 };
 assert.match(await reportCsv('sales','weekly_sales'),/"package_sales".*"TRY","1","100"/);
 assert.match(await reportCsv('session_metrics',undefined,['group_key','session_id','count','basis_count']),/^group_key,session_id,count,basis_count\r\n/);
 assert.match(await reportCsv('collections_debts','debtors',['display_name','last_payment_at','credits']),/^display_name,last_payment_at,credits\r\n/);
 await api('student_activate_v1',{person_id:csvBuyer});
 // The same instant belongs to different business weeks on the two sides of the Atlantic.
 const datedSale=key();
 for(const [saleId,instant] of [[datedSale,'2026-03-30T00:15Z'],[key(),'2026-03-30T00:30Z']]){
  await db.query(`insert into core.sales(id,org_id,center_id,person_id,product_version_id,net_minor,currency,
   valid_from,state,terms_hash,start_date,end_date,timezone,paid_days,created_at)
   values($1,$2,$3,$4,$5,111,'TRY','2026-03-29','active',$6,'2026-03-29','2026-04-29','UTC',31,$7)`,
  [saleId,org,center,csvBuyer,csvProduct,'d'.repeat(64),instant]);
 }
 const dailyFilter={interval:{starts_at:'2026-03-29T00:00:00Z',ends_at:'2026-03-30T00:30:00Z'},
  center_ids:[center],person_ids:[csvBuyer],currency:'TRY'};
 const weekly=async()=> (await api('report_get_v1',{report:'sales',filters:dailyFilter,page:{limit:10}})).rows.items
  .map(row=>[row.period_start,row.count,row.amount_minor]);
 const originalZone=(await db.query('select timezone from core.centers where id=$1',[center])).rows[0].timezone;
 try{
  await db.query("update core.centers set timezone='America/New_York' where id=$1",[center]);
  assert.deepEqual(await weekly(),[['2026-03-23',1,'111']]);
  await db.query("update core.centers set timezone='Europe/Berlin' where id=$1",[center]);
  await db.query('update core.sales set net_minor=118 where org_id=$1 and id=$2',[org,datedSale]);
  assert.deepEqual(await weekly(),[['2026-03-30',1,'118']]);
  const job=await api('report_export_start_v1',{report:'sales',filters:dailyFilter,format:'csv',
   columns:['group_key','currency','count','amount_minor']});
  await worker.drain();
  const file=await api('report_file_get_v1',{job_id:job.job_id});
  const {rows:[{body}]}=await db.query('select body from private.p06_export_files where file_id=$1',[file.file_id]);
  assert.equal(body.toString(),'group_key,currency,count,amount_minor\r\n"gross_sales:2026-03-30","TRY","1","118"\r\n');
 }finally{await db.query('update core.centers set timezone=$2 where id=$1',[center,originalZone]);}
 await api('collection_record_v1',{
  person_id:csvBuyer,amount_minor:'25',currency:'TRY',occurred_at:'2026-01-12T12:00:00Z',
  debt_ids:[],payment:{method:'cash'}
 });
 const collectionExport=await api('report_export_start_v1',{
  report:'collection_breakdown',filters:{interval,center_ids:[center],breakdown:'person'},
  format:'csv',columns:['group_key','currency','count','amount_minor']
 });
 await worker.drain();
 assert.equal((await api('job_status_get_v1',{job_id:collectionExport.job_id})).state,'succeeded');
 const collectionFile=await api('report_file_get_v1',{job_id:collectionExport.job_id});
 const {rows:[{body:collectionCsv}]}=await db.query(
  'select body from private.p06_export_files where file_id=$1',[collectionFile.file_id]
 );
 assert.equal(collectionCsv.toString(),'group_key,currency,count,amount_minor\r\n"collections","TRY","1","25"\r\n');
 await db.query("insert into core.debts(id,org_id,center_id,person_id,sale_id,amount_minor,currency,due_at,state) values($1,$2,$3,$4,$5,118,'TRY','2026-04-01','open')",[key(),org,center,csvBuyer,datedSale]);
 assert.match(await reportCsv('collections_debts','debtors'),/"Synthetic CSV export buyer".*"TRY","118".*"2026-01-12/);
 const discipline=(await must(f.owner,'discipline_save_v1',{org_id:org,name:'CSV lesson',state:'active'},key())).primary_id;
 await api('center_discipline_set_v1',{discipline_id:discipline,state:'active'});
 await db.query(`insert into core.sessions(id,org_id,center_id,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state)
  values($1,$2,$3,$4,'group','2026-02-01','2026-02-01T01:00:00Z',8,8,'occurred','closed')`,[key(),org,center,discipline]);
 assert.match(await reportCsv('session_metrics',undefined,['group_key','session_id','count','basis_count']),/"occupancy","[^"]+","0","8"/);
 const summaryCsv=await reportCsv('sales','sales_occupancy');
 assert.match(summaryCsv,/"package_sales".*"TRY","1","100"/);
 assert.match(summaryCsv,/"occupancy".*"0","","8","0"/);
 assert.equal(summaryCsv.includes(csvBuyer),false);
 await db.query("update core.files set expires_at=clock_timestamp()-interval '1 second' where id=$1",[descriptor.file_id]);
 assert.equal((await trackJob(exported.job_id)).report_file.deleted_at,null);
 assert.equal((await call(f.owner,'report_file_get_v1',{org_id:org,center_id:center,job_id:exported.job_id},key())).result.error.code,'OPERATION_RESULT_EXPIRED');
 await db.query("select private.p06_export_purge($1,'expired')",[descriptor.file_id]);
 assert(Date.parse((await trackJob(exported.job_id)).report_file.deleted_at)>=Date.parse(metadata.ready_at));
 const earningPerson=(await api('person_create_v1',{display_name:'Synthetic CSV instructor',contacts:[]})).primary_id;
 const {rows:[receipt]}=await db.query('select id from core.operation_receipts where org_id=$1 order by id limit 1',[org]);
 const chain=[key(),key(),key()];
 for(const [i,amount] of [100,30,10].entries()){
  await db.query("insert into core.earnings(id,org_id,center_id,person_id,amount_minor,currency,basis,operation_id,direction,previous_id,created_at) values($1,$2,$3,$4,$5,'TRY',$6,$7,$8,$9,$10)",
   [chain[i],org,center,earningPerson,amount,{source:'event_fee',currency:'TRY',quantity:1,excluded_blocked:0},receipt.id,
    i===1?'subtract':'add',i?chain[i-1]:null,i?'2027-02-01T00:00:00Z':'2026-05-01T00:00:00Z']);
 }
 const earningFilter={interval,center_ids:[center],person_ids:[earningPerson],currency:'TRY'};
 const hidden=await call(f.owner,'report_get_v1',{org_id:org,center_id:center,report:'earnings',filters:earningFilter,page:{limit:10}});
 assert.equal(hidden.result.error?.code,'NOT_FOUND');
 const teacher=await authUser('csv-earning-instructor'),teacherAccount=await must(teacher,'account_get_v1');
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,teacherAccount.id,earningPerson]);
 await api('role_assign_v1',{person_id:earningPerson,role:'instructor',scope:{center_id:center}});
 const screen=await api('report_get_v1',{report:'earnings',filters:earningFilter,page:{limit:10}});
 assert.deepEqual(screen.rows.items.map(x=>[x.group_key,x.currency,x.amount_minor]),[['earning_accrual','TRY','80']]);
 const earningsExport=await api('report_export_start_v1',{report:'earnings',filters:earningFilter,format:'csv',columns:['group_key','currency','amount_minor']});
 await worker.drain();
 const earningsFile=await api('report_file_get_v1',{job_id:earningsExport.job_id});
 const {rows:[{body:earningsCsv}]}=await db.query('select body from private.p06_export_files where file_id=$1',[earningsFile.file_id]);
 assert.equal(earningsCsv.toString(),'group_key,currency,amount_minor\r\n"earning_accrual","TRY","80"\r\n');
});
test('W1-BE-34 center audit keeps per-subject financial gates and tracking rechecks original account grants',async t=>{
 const {lifecycleFixture}=await import('./crm-lifecycle-fixture.mjs');const f=await lifecycleFixture(t),{db,org,center,api,person}=f;
 await db.query("update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F28','F31','F33','F06','F19']) x) where id=$1",[f.plan]);await db.query('insert into private.p06_configuration values($1,2097152,5000,16777216)',[org]);
 const buyer=await person('Synthetic audit buyer');await api('student_activate_v1',{person_id:buyer});const cash=await api('collection_record_v1',{person_id:buyer,amount_minor:'20',currency:'TRY',occurred_at:new Date().toISOString(),payment:{method:'cash'}});
 const staff=await authUser('tracking-auditor'),account=await must(staff,'account_get_v1'),actor=await person('Synthetic limited auditor');await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,account.id,actor]);await api('role_assign_v1',{person_id:actor,role:'staff',scope:{center_id:center}});
 const grant=async(permission,enabled)=>db.query('insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,$5,$6) on conflict(org_id,center_id,person_id,permission) do update set enabled=excluded.enabled,version=core.permission_overrides.version+1',[key(),org,center,actor,permission,enabled]);
 await grant('report.read',true);const audit=extra=>api('audit_list_v1',{page:{limit:200},...extra},key(),staff);
 const worker=await reportWorker(t,await connect(),org),exportFor=(actor,body={})=>auditFile(worker,actor,org,center,body);
 const tryExport=(actor,body={})=>call(actor,'audit_center_export_v1',{org_id:org,center_id:center,...body},key());
 assert.equal((await tryExport(staff)).result.error.code,'FORBIDDEN');
 await grant('report.export',true);
 const hidden=await exportFor(staff,{query:cash.primary_id});
 assert.equal(hidden.row_count,0);assert(!hidden.csv.includes(cash.primary_id));
 const owner=await api('audit_list_v1',{page:{limit:200}});assert(owner.items.some(x=>x.subject.id===cash.primary_id));assert(!(await audit()).items.some(x=>x.subject.id===cash.primary_id));
 const cashRow=owner.items.find(x=>x.subject.id===cash.primary_id);assert.equal(cashRow.subject_title,'Synthetic audit buyer');assert.equal(cashRow.subject_person_display,'Synthetic audit buyer');assert.equal(owner.total_count,owner.items.length);
 assert.equal(cashRow.actor_session.active,true);assert.equal(typeof cashRow.actor_session.started_at,'string');assert(cashRow.actor_session.device===null||typeof cashRow.actor_session.device==='string');
 const sessionLink=(await db.query("select s.user_id=c.auth_user_id same_actor from private.audit_event_sessions l join auth.sessions s on s.id=l.session_id join core.accounts c on c.id=l.account_id where l.audit_event_id=$1",[cashRow.id])).rows;assert.deepEqual(sessionLink,[{same_actor:true}]);
 assert(!(await api('audit_list_v1',{query:'tahsilat',page:{limit:200}})).items.some(x=>x.subject.id===cash.primary_id));const named=await api('audit_list_v1',{query:'tahsilat',query_actions:['collection_record_v1'],page:{limit:200}});assert(named.items.some(x=>x.subject.id===cash.primary_id));assert(named.items.every(x=>x.action==='collection_record_v1'));assert.equal(named.total_count,named.items.length);
 assert.equal((await call(f.owner,'audit_list_v1',{org_id:org,center_id:center,query_actions:['collection_record_v1'],page:{}})).result.error.code,'VALIDATION_FAILED');assert.equal((await call(f.owner,'audit_list_v1',{org_id:org,center_id:center,page:{sort:'starts_at_asc'}})).result.error.code,'VALIDATION_FAILED');
 const newest=await api('audit_list_v1',{page:{limit:1,sort:'created_at_desc'}});assert.equal(newest.total_count,owner.items.length);assert.equal(newest.items[0].id,owner.items.at(-1).id);const older=await api('audit_list_v1',{page:{limit:1,sort:'created_at_desc',cursor:newest.next_cursor}});assert.equal(older.items[0].id,owner.items.at(-2).id);
 assert.equal((await call(f.owner,'audit_list_v1',{org_id:org,center_id:center,page:{limit:1,cursor:newest.next_cursor}})).result.ok,false);
 const ownTracking=await api('tracking_directory_get_v1',{page:{limit:200}}),latestTracking=await api('tracking_directory_get_v1',{page:{limit:1,sort:'created_at_desc'}});assert.equal(latestTracking.total_count,ownTracking.items.length);assert.equal(ownTracking.total_count,ownTracking.items.length);assert.equal(latestTracking.items[0].id,ownTracking.items.at(-1).id);
 await grant('finance.read',true);assert((await audit()).items.some(x=>x.subject.id===cash.primary_id));const searched=await audit({query:cash.primary_id});assert(searched.items.some(x=>x.subject.id===cash.primary_id));await grant('finance.read',false);assert.equal((await audit({query:cash.primary_id})).items.length,0);
 const full=await exportFor(f.owner);
 assert.equal(full.row_count,owner.items.length);
 assert(full.csv.includes(cash.primary_id));assert(!full.csv.includes('actor_account_id'));
 const effect=await person('=Synthetic, "formula"');
 await api('student_activate_v1',{person_id:effect});
 const csv=await exportFor(f.owner,{query:effect});
 assert(csv.csv.includes(`"'=Synthetic, ""formula"""`));assert(csv.csv.includes(effect));
 const outOfPeriod=await exportFor(f.owner,{interval:{starts_at:'2020-01-01T00:00:00Z',ends_at:'2020-01-02T00:00:00Z'}});
 assert.equal(outOfPeriod.row_count,0);
 await db.query('update private.p06_configuration set max_export_bytes=1 where org_id=$1',[org]);
 const {job_id:oversized}=(await tryExport(f.owner)).result.data;
 for(let n=0;n<3;n++){await db.query("update core.outbox_jobs set next_attempt_at=now() where id=$1 and state='retry_wait'",[oversized]);await worker.drain(['PLAN_LIMIT_REACHED']);}
 const tooLarge=(await api('tracking_directory_get_v1',{kind:'audit_export',query:oversized,page:{}})).items[0];assert.deepEqual([tooLarge.state,tooLarge.attempts,tooLarge.safe_error_code,tooLarge.can_retry,tooLarge.report_file.filename],['failed',3,'PLAN_LIMIT_REACHED',true,null]);
 await db.query('update private.p06_configuration set max_export_bytes=16777216 where org_id=$1',[org]);
 // report.read shows the center's rows; money rows still need finance.read.
 const staffTracking=async()=>(await api('tracking_directory_get_v1',{page:{limit:200}},key(),staff)).items,seenByStaff=await staffTracking(),withoutFinance=seenByStaff.filter(x=>x.operation!=='audit_center_export_v1');
 // An export leaves its own record; the one the staff member took is theirs.
 assert.deepEqual([...new Set(seenByStaff.filter(x=>x.own).map(x=>x.operation))],['audit_center_export_v1']);assert(seenByStaff.some(x=>x.operation==='audit_center_export_v1'&&!x.own));
 assert(withoutFinance.some(x=>x.operation==='student_activate_v1'&&x.subject_person_display==='Synthetic audit buyer'));assert(withoutFinance.every(x=>!x.own&&!x.can_apply&&!x.can_retry));
 assert(!withoutFinance.some(x=>x.subject?.id===cash.primary_id));assert(!JSON.stringify(withoutFinance).includes(cash.primary_id));
 await grant('finance.read',true);assert((await staffTracking()).some(x=>x.subject?.id===cash.primary_id));await grant('report.export',true);
 const interval={starts_at:new Date(Date.now()-86400000).toISOString(),ends_at:new Date(Date.now()+86400000).toISOString()},job=await api('report_export_start_v1',{report:'collections_debts',filters:{interval,center_ids:[center]},format:'csv'},key(),staff);
 const own=await api('tracking_directory_get_v1',{kind:'job',page:{}},key(),staff);assert(own.items.some(x=>x.id===job.job_id));assert.equal(own.summary.running,1);
 const seenByOwner=(await api('tracking_directory_get_v1',{kind:'job',page:{}})).items.find(x=>x.id===job.job_id);
 assert.equal(seenByOwner.own,false);assert.equal(seenByOwner.actor_display,'tracking-auditor');assert.equal(seenByOwner.can_retry,false);assert.equal(own.items.find(x=>x.id===job.job_id).own,true);
 const trackingFor=async id=>(await api('tracking_directory_get_v1',{kind:'job',query:id,page:{}},key(),staff)).items[0];
 const privateExport=await call(staff,'report_export_start_v1',{org_id:org,center_id:center,report:'collections_debts',
  filters:{interval,center_ids:[center],detail:'debtors'},format:'csv'},key());
 assert.equal(privateExport.result.error.code,'FORBIDDEN');
 assert.equal((await trackingFor(job.job_id)).report_file.filename,null);
 await db.query("update core.outbox_jobs set state='retry_wait',attempts=1 where id=$1",[job.job_id]);
 await db.query("update core.report_jobs set state='retry_wait' where id=$1",[job.job_id]);
 assert.equal((await trackingFor(job.job_id)).retry_mode,'automatic');
 await db.query("update core.outbox_jobs set state='failed',attempts=3 where id=$1",[job.job_id]);
 await db.query("update core.report_jobs set state='failed' where id=$1",[job.job_id]);
 assert.equal((await trackingFor(job.job_id)).retry_mode,'report_export');
 assert.equal((await trackingFor(job.job_id)).can_retry,true);
 const failedForOwner=(await api('tracking_directory_get_v1',{kind:'job',query:job.job_id,page:{}})).items[0];assert.equal(failedForOwner.state,'failed');assert.equal(failedForOwner.own,false);assert.equal(failedForOwner.can_retry,true);
 const retry=await api('report_export_start_v1',{retry_job_id:job.job_id},key(),staff);
 assert.notEqual(retry.job_id,job.job_id);
 assert.equal((await trackingFor(job.job_id)).retry_mode,'none');
 await grant('report.export',false);const removed=await api('tracking_directory_get_v1',{kind:'job',page:{}},key(),staff);assert.equal(removed.items.length,0);assert.equal(removed.summary.running,0);
 assert.equal((await tryExport(staff)).result.error.code,'FORBIDDEN');
 const second=(await must(f.owner,'center_create_v1',{org_id:org,name:'Foreign audit center',timezone:'UTC'},key())).primary_id;assert.equal((await call(staff,'audit_list_v1',{org_id:org,center_id:second,page:{}})).result.ok,false);const foreignTracking=await api('tracking_directory_get_v1',{center_id:second,page:{}},key(),staff);assert.deepEqual(foreignTracking.items,[]);assert.equal(foreignTracking.summary.total,0);
 assert.equal((await tryExport(staff,{center_id:second})).result.ok,false);
 const noSecret=JSON.stringify(own);for(const field of ['token','operation_key','payload_hash','lease_hash','account_id','request'])assert(!noSecret.includes('"'+field+'"'));
 const noted=key(),financeNote=key();await db.query("insert into core.audit_events(id,org_id,action,subject_table,subject_id,reason,created_at) values($1,$2,'person_update_v1','people',$3,'Synthetic visible reason',now()),($4,$2,'collection_correct_apply_v1','cash_movements',$5,'Synthetic finance reason',now())",[noted,org,buyer,financeNote,cash.primary_id]);
 await grant('finance.read',false);const staffReasons=await audit({query:'Synthetic audit buyer'});assert.equal(staffReasons.items.find(x=>x.id===noted).reason,'Synthetic visible reason');assert(!staffReasons.items.some(x=>x.id===financeNote));
 assert.equal(staffReasons.items.find(x=>x.id===noted).actor_session,null);
 assert.equal((await api('audit_list_v1',{query:'Synthetic audit buyer',page:{limit:200}})).items.find(x=>x.id===financeNote).reason,'Synthetic finance reason');
 assert.match(cashRow.record_code,/^[0-9A-F]{8}$/);assert.equal(cashRow.record_code,cashRow.id.replaceAll('-','').slice(-8).toUpperCase());
 assert((await api('audit_list_v1',{query:'#'+cashRow.record_code.slice(-4).toLowerCase(),page:{limit:200}})).items.some(x=>x.id===cashRow.id));
 const listed=await api('audit_list_v1',{page:{limit:200}});assert.deepEqual(listed.retention,{recorded:'until_organization_erasure',attempt_days:90});assert(listed.items.every(x=>x.result==='recorded'));
 const refused=(await call(f.owner,'student_activate_v1',{org_id:org,center_id:center,person_id:buyer},key())).result;assert.equal(refused.ok,false);
 const attempts=await api('audit_list_v1',{outcome:'rejected',page:{limit:200}});const attempt=attempts.items.find(x=>x.id===refused.error.trace_id);
 assert.equal(attempt.action,'student_activate_v1');assert.equal(attempt.result,'rejected');assert.equal(attempt.error_code,refused.error.code);assert.equal(attempt.diff,null);
 assert.deepEqual(attempt.subject,{type:'people',id:buyer});assert.equal(attempt.actor_session.active,true);assert.equal(attempt.operation_id,null);
 assert.equal(attempt.request_fields,null);
 const refusedPay=(await call(f.owner,'collection_record_v1',{org_id:org,center_id:center,person_id:key(),amount_minor:'4321',currency:'TRY',occurred_at:'2026-01-12T12:00:00Z',payment:{method:'cash'}},key())).result;assert.equal(refusedPay.ok,false);
 const payAttempt=(await api('audit_list_v1',{outcome:'rejected',page:{limit:200}})).items.find(x=>x.id===refusedPay.error.trace_id);
 assert.deepEqual(payAttempt.request_fields,[{path:'amount_minor',value:'4321'},{path:'currency',value:'TRY'},{path:'occurred_at',value:'2026-01-12T12:00:00Z'}]);assert.deepEqual(payAttempt.subject,{type:'centers',id:center});
 assert(!JSON.stringify((await db.query('select request_fields from private.audit_attempts where id=$1',[payAttempt.id])).rows[0]).includes('cash'));
 assert.equal((await api('audit_list_v1',{page:{limit:200}})).total_count,listed.total_count);assert((await api('audit_list_v1',{outcome:'all',page:{limit:200}})).items.some(x=>x.id===attempt.id));
 const stored=(await db.query('select to_jsonb(t) row from private.audit_attempts t where t.id=$1',[attempt.id])).rows[0].row;assert(!('request' in stored));assert.equal(stored.center_id,center);
 await db.query("update private.audit_attempts set created_at=now()-interval '91 days' where id=$1",[attempt.id]);assert(!(await api('audit_list_v1',{outcome:'rejected',page:{limit:200}})).items.some(x=>x.id===attempt.id));
 const strangerUser=await authUser('audit-attempt-stranger');const strangerTry=(await call(strangerUser,'student_activate_v1',{org_id:org,center_id:center,person_id:buyer},key())).result;assert.equal(strangerTry.ok,false);
 assert.equal((await db.query('select count(*)::int n from private.audit_attempts where id=$1',[strangerTry.error.trace_id])).rows[0].n,0);
 assert.equal((await call(f.owner,'student_activate_v1',{org_id:org,center_id:center,person_id:buyer},key())).result.ok,false);
 assert.equal((await db.query('select count(*)::int n from private.audit_attempts where id=$1',[attempt.id])).rows[0].n,0);
 const centerSettings=await api('settings_get_v1',{scope:'center'});await api('settings_update_v1',{scope:'center',expected_version:centerSettings.version,patch:{description:'Synthetic audit settings'}});
 const settingsRow=(await api('audit_list_v1',{query:'settings_update_v1',page:{limit:200}})).items.find(x=>x.action==='settings_update_v1');
 assert.equal(settingsRow.subject.type,'accounts');assert(settingsRow.settings_sections.length>=1);assert(settingsRow.settings_sections.every(x=>typeof x==='string'));
});

test('XREQ-092 native finance groups refunds and corrections and applies the approved collection action once',async t=>{
 const f=await preparationFixture({schedule:true,studentUser:true,studentMembership:true});
 const {db,org,center,api,scoped,student,studentPerson,owner}=f;
 t.after(()=>db.end());
 await db.query("update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F06','F19','F33']) x) where id=$1",[f.plan]);
 const product=(await api('product_publish_v1',{terms:{
  name:'Finance acceptance package',kind:'credits',booking_mode:'flexible',credits:1,price_minor:'100',currency:'TRY',
  freeze:{enabled:false,extends_validity:false},refund:{method:'none'},
  scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:f.discipline,usage_targets:['lesson']}]
 }})).primary_id;
 const occurred_at=new Date().toISOString(),sale=key(),debt=key();
 await db.query(`insert into core.sales(id,org_id,center_id,person_id,product_version_id,net_minor,currency,
  valid_from,state,terms_hash,start_date,end_date,timezone,paid_days)
  values($1,$2,$3,$4,$5,100,'TRY',$6::date,'active',$7,$6::date,$6::date+30,'UTC',31)`,
  [sale,org,center,studentPerson,product,occurred_at.slice(0,10),'a'.repeat(64)]);
 await db.query(`insert into core.debts(id,org_id,center_id,person_id,sale_id,amount_minor,currency,due_at,state)
  values($1,$2,$3,$4,$5,100,'TRY',$6,'open')`,[debt,org,center,studentPerson,sale,occurred_at]);
 const collect=async (amount_minor,payment)=>api('collection_record_v1',{
  person_id:studentPerson,amount_minor,currency:'TRY',occurred_at,...(payment?{payment}:{})
 });
 const manual=(cash_movement_id,direction,amount_minor)=>api('collection_correct_preview_v1',{
  cash_movement_id,correction:{direction,amount_minor,currency:'TRY',occurred_at},reason:'Amount verification'
 });
 const request=(id,action,payment)=>({
  cash_movement_id:id,action,occurred_at,reason:'Collection verification',...(payment?{payment}:{})
 });
 const preview=async (id,action,payment)=>{
  const result=await api('collection_correct_preview_v1',request(id,action,payment));
  assert(validators.success_collection_correct_preview_v1({ok:true,data:result,trace_id:key()}),
   JSON.stringify(validators.success_collection_correct_preview_v1.errors));
  return result;
 };
 const applyBody=p=>({preview:{id:p.id,token:p.token}});
 const apply=(p,operationKey=key())=>api('collection_correct_apply_v1',applyBody(p),owner,operationKey);
 const denied=async (user,op,body,operationKey)=>{
  const {result}=await call(user,op,scoped(body),operationKey);
  assert.equal(result.ok,false,JSON.stringify(result));
  return result.error.code;
 };
 const finance=()=>api('finance_get_v1',{person_id:studentPerson,currency:'TRY',page:{limit:100}});
 const originalPayment={method:'cash',reference:'Recorded cash'};
 const bankPayment={method:'bank_transfer',reference:'Recorded transfer'};
 const cardPayment={method:'card_pos',reference:'Recorded terminal'};
 const root=(await collect('150',originalPayment)).primary_id;
 const decrease=await apply(await manual(root,'decrease','10'));
 const increase=await apply(await manual(root,'increase','5'));
 assert.equal((await finance()).credit_available_minor,'45');
 const shaped={client_api_version:1,request_id:key(),org_id:org,center_id:center,...request(root,'cancel')};
 assert(validators.request_collection_correct_preview_v1(shaped));
 assert.equal(validators.request_collection_correct_preview_v1({...shaped,correction:{direction:'decrease',currency:'TRY',amount_minor:'10',occurred_at}}),false);
 assert.equal(validators.request_collection_correct_preview_v1({...shaped,action:'change_method',payment:{method:'card_pos',reference:' '}}),false);
 assert.equal(await denied(student,'collection_correct_preview_v1',request(root,'cancel')),'FORBIDDEN');
 const otherCenter=(await must(owner,'center_create_v1',{org_id:org,name:'Other finance center',timezone:'UTC'},key())).primary_id;
 assert.equal(await denied(owner,'collection_correct_preview_v1',{...request(root,'cancel'),center_id:otherCenter}),'NOT_FOUND');

 const cancelQuote=await preview(root,'cancel');
 assert.deepEqual(cancelQuote.collection_action,{
  action:'cancel',cash_movement_id:root,currency:'TRY',remaining_minor:'145',current_payment:originalPayment,new_payment:null,
  refund_delta_minor:'0',debt_allocation_delta_minor:'-100',member_credit_delta_minor:'-45'
 });
 const changeQuote=await preview(root,'change_method',bankPayment);
 const concurrentQuote=await preview(root,'change_method',cardPayment);
 assert.deepEqual(changeQuote.blockers,[]);
 assert.deepEqual(changeQuote.collection_action,{
  action:'change_method',cash_movement_id:root,currency:'TRY',remaining_minor:'145',current_payment:originalPayment,new_payment:bankPayment,
  refund_delta_minor:'0',debt_allocation_delta_minor:'0',member_credit_delta_minor:'0'
 });
 assert.deepEqual(changeQuote.effects.map(e=>[e.action,e.amount_minor]),[['reverse','145'],['create','145']]);
 const changeKey=key(),changed=await apply(changeQuote,changeKey);
 assert.deepEqual(changed.related.map(r=>r.type),['cash_movements','cash_movements']);
 assert.equal(changed.related[0].id,root);
 assert.equal((await apply(changeQuote,changeKey)).replayed,true);
 assert.equal(await denied(owner,'collection_correct_apply_v1',applyBody(concurrentQuote),key()),'PREVIEW_STALE');
 assert.equal(await denied(owner,'collection_correct_apply_v1',applyBody(cancelQuote),key()),'PREVIEW_STALE');
 const afterChange=await finance();
 assert.deepEqual(afterChange.debts.map(d=>d.remaining_minor),['0']);
 assert.equal(afterChange.credit_available_minor,'45');
 assert.deepEqual(afterChange.movements.items.find(m=>m.id===root).payment,originalPayment);
 assert.deepEqual(afterChange.movements.items.find(m=>m.id===root).current_payment,bankPayment);
 assert.deepEqual(afterChange.movements.items.filter(m=>[changed.primary_id,changed.related[1].id].includes(m.id)).map(
  m=>[m.id,m.kind,m.amount_minor,m.previous_id,m.payment]
 ),[
  [changed.primary_id,'correction_out','145',root,originalPayment],
  [changed.related[1].id,'correction_in','145',root,bankPayment],
 ]);
 const sameMethod=await preview(root,'change_method',{method:'bank_transfer',reference:'Different reference'});
 assert.deepEqual(sameMethod.blockers.map(b=>b.code),['INVALID_STATE_TRANSITION']);

 const nowCancelable=await preview(root,'cancel');
 const refund=await api('student_credit_refund_v1',{
  person_id:studentPerson,amount_minor:'1',currency:'TRY',occurred_at,reason:'Credit used before confirmation'
 });
 assert.equal(await denied(owner,'collection_correct_apply_v1',applyBody(nowCancelable),key()),'PREVIEW_STALE');
 const blocked=await preview(root,'cancel');
 assert.deepEqual(blocked.blockers.map(b=>b.code),['INSUFFICIENT_STUDENT_CREDIT']);
 assert.equal(await denied(owner,'collection_correct_apply_v1',applyBody(blocked),key()),'INSUFFICIENT_STUDENT_CREDIT');
 assert.equal((await finance()).credit_available_minor,'44');

 const older=(await collect('1')).primary_id;
 assert.equal((await finance()).movements.items.find(m=>m.id===older).current_payment,null);
 const cancelKey=key(),done=await apply(await preview(root,'cancel'),cancelKey);
 assert.deepEqual(done.related,[{type:'cash_movements',id:root}]);
 assert.equal((await finance()).credit_available_minor,'0');
 assert.deepEqual((await finance()).debts.map(d=>d.remaining_minor),['100']);
 const emptied=await preview(root,'cancel');
 assert.equal(emptied.collection_action.remaining_minor,'0');
 assert.deepEqual(emptied.blockers.map(b=>b.code),['INVALID_STATE_TRANSITION']);

 const interval={starts_at:new Date(Date.now()-86400000).toISOString(),ends_at:new Date(Date.now()+86400000).toISOString()};
 const [{display_name}]=await f.rows('select display_name from core.people where org_id=$1 and id=$2',[org,studentPerson]);
 const list={view:'movements',interval,kind:'refund_and_correction',query:display_name.toUpperCase()};
 const directory=async page=>{
  const result=await api('finance_directory_get_v1',{...list,...page});
  assert(validators.success_finance_directory_get_v1({ok:true,data:result,trace_id:key()}),
   JSON.stringify(validators.success_finance_directory_get_v1.errors));
  return result;
 };
 const collected=await directory({kind:'collection',page:{limit:200}});
 assert.equal(collected.items.find(m=>m.id===root).cancelled,true);
 assert.equal(collected.items.find(m=>m.id===older).cancelled,false);
 assert.equal((await finance()).movements.items.find(m=>m.id===root).cancelled,true);
 const first=await directory({page:{limit:1}});
 assert(first.next_cursor);
 assert.deepEqual(first.items.map(m=>m.id),[decrease.primary_id]);
 assert.equal(await denied(owner,'finance_directory_get_v1',{...list,method:'cash',page:{limit:1,cursor:first.next_cursor}}),'VALIDATION_FAILED');
 const rest=await directory({page:{limit:200,cursor:first.next_cursor}});
 assert.deepEqual(rest.items.map(m=>[m.id,m.kind,m.method,m.collection_id]),[
  [increase.primary_id,'correction_in','cash',root],
  [changed.primary_id,'correction_out','cash',root],
  [changed.related[1].id,'correction_in','bank_transfer',root],
  [refund.primary_id,'refund',null,undefined],
  [done.primary_id,'correction_out','bank_transfer',root]
 ]);
 const onlyBankFirst=await directory({method:'bank_transfer',page:{limit:1}});
 assert.deepEqual(onlyBankFirst.items.map(m=>m.id),[changed.related[1].id]);
 assert.deepEqual((await directory({method:'bank_transfer',page:{limit:1,cursor:onlyBankFirst.next_cursor}})).items.map(m=>m.id),[done.primary_id]);
 assert.deepEqual((await directory({query:'missing member',page:{limit:1}})).items,[]);

 const competing=await Promise.all([preview(older,'change_method',bankPayment),preview(older,'change_method',cardPayment)]);
 const results=await Promise.all(competing.map(p=>call(owner,'collection_correct_apply_v1',scoped(applyBody(p)),key())));
 const [winner]=results.filter(r=>r.result.ok);
 assert.equal(results.filter(r=>r.result.ok).length,1);
 assert.deepEqual(results.filter(r=>!r.result.ok).map(r=>r.result.error.code),['PREVIEW_STALE']);
 const [outgoing,incoming]=(await db.query(
  'select kind,amount_minor,payment,operation_id from core.cash_movements where org_id=$1 and previous_id=$2 order by created_at,id',
  [org,older]
 )).rows;
 assert.equal(outgoing.kind,'correction_out');
 assert.equal(outgoing.payment,null);
 assert.equal(incoming.kind,'correction_in');
 assert.equal(incoming.amount_minor,outgoing.amount_minor);
 assert.equal(outgoing.operation_id,winner.result.data.operation_id);
 assert.equal(incoming.operation_id,winner.result.data.operation_id);
 assert.deepEqual((await finance()).movements.items.find(m=>m.id===older).current_payment,incoming.payment);

 // A device clock may run up to five minutes ahead.
 const ahead=ms=>new Date(Date.now()+ms).toISOString();
 const late=(await collect('20',originalPayment)).primary_id;
 for(const body of [
  {...request(late,'change_method',bankPayment)},
  {cash_movement_id:late,correction:{direction:'decrease',amount_minor:'5',currency:'TRY'},reason:'Amount verification'},
  {...request(late,'cancel')}
 ]){
  const at=ms=>body.correction?{...body,correction:{...body.correction,occurred_at:ahead(ms)}}:{...body,occurred_at:ahead(ms)};
  assert.equal(await denied(owner,'collection_correct_preview_v1',at(360000)),'VALIDATION_FAILED');
  await apply(await api('collection_correct_preview_v1',at(30000)));
 }

});
test('XREQ-096 directory shares equal authorization decisions, narrows before them and never queues readers',async t=>{
 const {default:fs}=await import('node:fs'),{connect}=await import('../scripts/db.mjs');
 const f=await preparationFixture({schedule:true,session:true}),{db,org,center,api}=f;t.after(()=>db.end());
 await db.query("update core.saas_plan_versions set name='business' where id=$1",[f.plan]);
 const lesson=(await db.query('select id from core.sessions where org_id=$1 order by starts_at limit 1',[org])).rows[0].id;
 const staff=await authUser('tracking-cost-staff'),account=await must(staff,'account_get_v1');
 const person=(await api('person_create_v1',{display_name:'Synthetic tracking staff',contacts:[]})).primary_id;
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,account.id,person]);
 await api('role_assign_v1',{person_id:person,role:'staff',scope:{center_id:center}});
 // The comparison starts from staff without any grant.
 await db.query('delete from core.permission_overrides where org_id=$1 and person_id=$2',[org,person]);
 const ownerAccount=(await db.query('select id from core.accounts where auth_user_id=$1',[f.owner.id])).rows[0].id;

 // Each shared operation is stored with a real target, with unknown targets and for both people.
 const contract=JSON.parse(fs.readFileSync('../../packages/api-contracts/schema/contract.json')),operations=new Map(contract['x-contract'].operations.map(x=>[x.name,x]));
 const properties=name=>contract.$defs[operations.get(name).request.$ref.split('/').at(-1)].properties;
 const known={person_id:person,session_id:lesson,class_id:f.classId,room_id:f.room,discipline_id:f.discipline};
 const shared=(await db.query("select name from private.runtime_operations where private.tracking_authorization_scope(name,'{\"probe\":1}',true,false)<>'{\"probe\":1}'::jsonb order by name")).rows.map(x=>x.name);
 assert(shared.length>=25);
 const stored=[];
 for(const operation of shared)for(const target of [known,{},{...known,person_id:f.person}]){
  const request={client_api_version:1,request_id:key(),org_id:org,center_id:center,operation_key:key()};
  for(const [name,schema] of Object.entries(properties(operation)))if(schema.$ref==='#/$defs/FtkUuid'&&!(name in request))request[name]=target[name]??key();
  if(operation==='session_create_v1')request.capacity={total:5};
  if(operation==='program_preview_v1')request.schedule={capacity:{total:5}};
  if(operation==='sale_preview_v1')delete request.document_purchase_id;
  stored.push({operation,request});
 }
 for(const [user,actor] of [[f.owner,ownerAccount],[staff,account.id]])for(const {operation,request} of stored){
  const id=key();
  await db.query("insert into core.operation_receipts(id,org_id,actor_account_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at) values($1,$2,$3,$4,$5,$6,'synthetic','succeeded',now()+interval '1 day')",[id,org,actor,user.id,operation,id]);
  await db.query("insert into private.p06_contexts(receipt_id,org_id,account_id,operation,request,subject) values($1,$2,$3,$4,$5,'people')",[id,org,actor,operation,request]);
 }
 const native=async(client,sql,values)=>{await client.query("select set_config('request.jwt.claim.role','service_role',true)");return (await client.query(sql,values)).rows;};
 const inTransaction=async(client,work)=>{await client.query('begin');try{return await work();}finally{await client.query('rollback');}};
 const directIds=(user,actor,manager)=>inTransaction(db,()=>native(db,`select c.receipt_id id,c.operation,exists(select 1 from core.audit_events a where a.org_id=c.org_id and a.operation_id=c.receipt_id) audited,private.tracking_authorization_scope(c.operation,c.request,$6,false) scope,
   private.tracking_original_allowed(c.operation,c.request,$3,$4,$5) allowed from private.p06_contexts c where c.org_id=$1 and c.account_id=$2 and c.request->>'center_id'=$7`,[org,actor,user.id,user.session_id,Array.from({length:64},key),manager,center]));
 const listed=async(user,body={})=>{const items=[];let cursor;do{const page=await api('tracking_directory_get_v1',{...body,page:{limit:200,...(cursor?{cursor}:{})}},user);items.push(...page.items);cursor=page.next_cursor;}while(cursor);return items;};
 const compare=async(user,actor,manager)=>{
  const direct=await directIds(user,actor,manager),decisions=new Map();
  for(const row of direct){const group=row.operation+JSON.stringify(row.scope);if(decisions.has(group))assert.equal(row.allowed,decisions.get(group),row.operation);else decisions.set(group,row.allowed);}
  // Recorded work follows the reader's own scope; what was never recorded still needs the original permission.
  const own=(await listed(user,{kind:'operation'})).filter(x=>x.own),ids=own.map(x=>x.id).sort();
  if(!manager)assert.deepEqual(ids,direct.filter(x=>x.allowed).map(x=>x.id).sort());
  assert.deepEqual(own.filter(x=>x.audit_event_id===null).map(x=>x.id).sort(),direct.filter(x=>x.allowed&&!x.audited).map(x=>x.id).sort());
  assert(direct.filter(x=>x.allowed).every(x=>ids.includes(x.id)));
  return {direct,ids,decisions};
 };
 const owner=await compare(f.owner,ownerAccount,true);assert(owner.ids.length>=stored.length-3);assert(owner.decisions.size<owner.direct.length/2);
 const attempts=async()=>(await db.query('select count(*)::int n from private.audit_attempts where org_id=$1',[org])).rows[0].n,before=await attempts();
 const ungranted=await compare(staff,account.id,false);assert(ungranted.ids.length<ungranted.direct.length);
 assert.equal(await attempts(),before);
 await db.query("insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,'person.manage',true)",[key(),org,center,person]);
 const granted=await compare(staff,account.id,false);assert(granted.ids.length>ungranted.ids.length);
 assert.equal(await attempts(),before);

 // Narrowing returns exactly the matching rows of the whole directory; the summary keeps its scope.
 const all=await listed(f.owner),whole=await api('tracking_directory_get_v1',{page:{limit:1}});
 assert.equal(whole.total_count,all.length);assert.equal(whole.summary.total,all.length);
 const byQuery=await listed(f.owner,{query:'person_'});assert.deepEqual(byQuery.map(x=>x.id),all.filter(x=>x.operation.includes('person_')).map(x=>x.id));
 // JavaScript dates keep milliseconds; a whole-millisecond boundary compares exactly like the stored microseconds.
 const middle=new Date(all[Math.floor(all.length/2)].created_at).toISOString(),interval={starts_at:'2000-01-01T00:00:00Z',ends_at:middle};
 assert.deepEqual((await listed(f.owner,{interval})).map(x=>x.id),all.filter(x=>Date.parse(x.created_at)<Date.parse(middle)).map(x=>x.id));
 const jobs=await api('tracking_directory_get_v1',{kind:'job',page:{limit:1}});assert.deepEqual(jobs.summary,whole.summary);
 const narrow=await api('tracking_directory_get_v1',{kind:'preview',summary_scope:'kind',page:{limit:1}});
 assert.equal(narrow.summary.total,whole.summary.previews);assert.equal(narrow.summary.previews,whole.summary.previews);assert.equal(narrow.summary.operations,0);assert.equal(narrow.total_count,whole.summary.previews);
 assert.deepEqual((await api('tracking_directory_get_v1',{summary_scope:'kind',page:{limit:1}})).summary,whole.summary);

 // Another open read holds the organization and settings rows; every reader must still finish.
 const reads=[['tracking_directory_get_v1',{page:{limit:1}}],['audit_list_v1',{page:{limit:1}}],['finance_directory_get_v1',{view:'movements',interval:{starts_at:'2026-01-01T00:00:00Z',ends_at:'2026-02-01T00:00:00Z'},page:{limit:1}}],['document_directory_get_v1',{view:'documents',page:{limit:1}}],
  ['import_directory_get_v1',{page:{limit:1}}],['products_management_list_v1',{page:{limit:1}}],['management_work_list_v1',{page:{limit:1}}],['disciplines_list_v1',{page:{limit:1}}],['notifications_list_v1',{unread_only:false,page:{limit:1}}],
  ['management_state_get_v1',{operation:'room_save_v1',selector:{operation:'room_save_v1',key:{room_id:f.room}},page:{limit:1}}]];
 await must(f.owner,'settings_update_v1',{scope:'center',org_id:org,center_id:center,expected_version:(await f.read('center')).version,patch:{program_duration_minutes:50}},key());
 const other=await connect();
 try{await inTransaction(other,async()=>{
  const invoke=(client,[operation,body])=>native(client,`select api_v1.${operation}($1,$2,$3,$4,'{}') r`,[{client_api_version:1,request_id:key(),org_id:org,center_id:center,...body},f.owner.id,f.owner.session_id,Array.from({length:64},key)]);
  assert.equal((await invoke(other,reads[0]))[0].r.ok,true);
  for(const read of reads)await inTransaction(db,async()=>{
   await db.query("set local lock_timeout='500ms'");
   const [{r}]=await invoke(db,read);assert.equal(r.ok,true,read[0]+JSON.stringify(r.error));
  });
  // A writer still waits for the open read.
  await inTransaction(db,async()=>{await db.query("set local lock_timeout='200ms'");await assert.rejects(db.query('select 1 from core.organizations where id=$1 for update',[org]),{code:'55P03'});});
 });}finally{await other.end();}
});
test('XREQ-096 page reads return in one request what each read returns alone and keep every decision separate',async t=>{
 const {default:fs}=await import('node:fs'),{performance}=await import('node:perf_hooks');
 const f=await preparationFixture({schedule:true,session:true}),{db,org,center}=f;t.after(()=>db.end());
 await db.query("update core.saas_plan_versions set name='business',features=$2 where id=$1",[f.plan,Array.from({length:33},(_,i)=>'F'+String(i+1).padStart(2,'0'))]);
 const lesson=(await db.query('select id from core.sessions where org_id=$1 order by starts_at limit 1',[org])).rows[0].id;
 const base=()=>({client_api_version:1,request_id:key()}),page={limit:20},scoped={org_id:org,center_id:center};
 const interval={starts_at:new Date(Date.now()-86400000).toISOString(),ends_at:new Date(Date.now()+7*86400000).toISOString()};
 const reads=[
  ['account_get_v1',{}],['organizations_list_v1',{page}],['centers_list_v1',{org_id:org,page}],['roles_list_v1',{...scoped,page}],
  ['subscription_get_v1',{org_id:org}],['settings_get_v1',{scope:'center',...scoped}],['settings_catalog_get_v1',{scope:'center',...scoped}],
  ['policies_get_v1',{...scoped,keys:['reservation_window']}],['disciplines_list_v1',{org_id:org,page}],['people_list_v1',{...scoped,page}],
  ['person_get_v1',{...scoped,person_id:f.person}],['calendar_get_v1',{...scoped,interval,page}],['session_get_v1',{...scoped,session_id:lesson}],
  ['reservation_list_v1',{...scoped,session_id:lesson,page}],['attendance_get_v1',{...scoped,session_id:lesson}],['products_list_v1',{...scoped,page}],
  ['products_management_list_v1',{...scoped,page}],['finance_get_v1',{...scoped,person_id:f.person,currency:'TRY',page}],
  ['management_state_get_v1',{...scoped,operation:'room_save_v1',selector:{operation:'room_save_v1',key:{room_id:f.room}}}],
  ['notifications_list_v1',{org_id:org,unread_only:false,page}]
 ].map(([operation,body])=>({operation,request:{...base(),...body}}));
 const contract=JSON.parse(fs.readFileSync('../../packages/api-contracts/schema/contract.json'));
 const published=contract.$defs.PageRead.oneOf.map(x=>x.properties.operation.const).sort();
 assert.deepEqual(reads.map(x=>x.operation).sort(),published);
 for(const {operation,request} of reads)assert(validators['request_'+operation](request),operation);
 const names=contract['x-contract'].runtime.implemented_operations;
 assert.deepEqual((await db.query('select x from unnest($1::text[]) x where private.is_page_read_operation(x) order by x',[names])).rows.map(x=>x.x).sort(),published);
 // Only the trace and the moment a read was taken may differ.
 const moment=value=>JSON.parse(JSON.stringify(value,(name,x)=>name==='as_of'&&!Number.isNaN(Date.parse(x))?'read-time':x));
 const plain=envelope=>{const {trace_id:_trace,...rest}=moment(envelope);if(rest.error){const {trace_id:_error,...error}=rest.error;return {...rest,error};}return rest;};
 const alone=async(user,list)=>{const out=[];for(const {operation,request} of list)out.push({operation,result:plain((await call(user,operation,request)).result)});return out;};
 const together=async(user,list)=>{const data=await must(user,'page_reads_get_v1',{reads:list});return data.results;};
 const same=async(user,list)=>{const batch=await together(user,list);assert.deepEqual(batch.map(x=>({operation:x.operation,result:plain(x.result)})),await alone(user,list));return batch;};

 // Subscription reads list the platform plan catalog, which other suites extend in the same database.
 // Only a mismatch that spans such a change is compared again.
 const catalog=async()=>(await db.query('select md5(string_agg(p::text,chr(10) order by p.id)) hash from core.saas_plan_versions p')).rows[0].hash;
 const steady=async(user,list)=>{for(let attempt=1;;attempt++){const before=await catalog();try{return await same(user,list);}catch(error){if(attempt===5||before===await catalog())throw error;}}};
 const owner=await steady(f.owner,reads);
 for(const item of owner)assert.equal(item.result.ok,true,item.operation+' '+JSON.stringify(item.result.error));
 assert.equal(new Set(owner.map(x=>x.result.trace_id)).size,reads.length);

 // A person without a role keeps each original refusal; readable items still answer.
 const outsider=await authUser('page-reads-outsider'),refused=await steady(outsider,reads);
 assert.equal(refused.find(x=>x.operation==='account_get_v1').result.ok,true);
 for(const operation of ['people_list_v1','subscription_get_v1','finance_get_v1','management_state_get_v1'])assert.equal(refused.find(x=>x.operation===operation).result.ok,false,operation);
 const missing=await steady(f.owner,[reads[0],{operation:'session_get_v1',request:{...base(),...scoped,session_id:key()}},reads[12]]);
 assert.deepEqual(missing.map(x=>x.result.ok),[true,false,true]);

 // The page surface stays closed: no writes, heavy directories, nesting or booking simulation.
 const rejected=async(list,user=f.owner)=>(await call(user,'page_reads_get_v1',{reads:list})).result.error?.code;
 for(const list of [[],Array(21).fill(reads[0]),[{operation:'tracking_directory_get_v1',request:{...base(),...scoped,page}}],
  [{operation:'room_save_v1',request:{...base(),...scoped,operation_key:key()}}],[{operation:'page_reads_get_v1',request:{...base(),reads:[reads[0]]}}],
  [{operation:'account_get_v1',request:{...base(),actor_id:key()}}]])assert.equal(await rejected(list),'VALIDATION_FAILED');
 const rpc=async(list,ids=Array.from({length:641},key))=>{await db.query('begin');try{await db.query("select set_config('request.jwt.claim.role','service_role',true)");
  return (await db.query('select private.page_reads_get($1,$2,$3,$4,$5) result',[{client_api_version:1,request_id:key(),reads:list},f.owner.id,f.owner.session_id,ids,{verified_aal:'aal1'}])).rows[0].result;}finally{await db.query('rollback');}};
 for(const operation of ['room_save_v1','tracking_directory_get_v1','page_reads_get_v1',null])assert.equal((await rpc([{operation,request:{...base(),...scoped}}])).error.code,'VALIDATION_FAILED');
 assert.equal((await rpc([{operation:'management_state_get_v1',request:{...base(),...scoped,operation:'waitlist_join_v1'}}])).error.code,'VALIDATION_FAILED');
 assert.deepEqual(await rpc(reads,Array.from({length:64},key)),{_internal_retry:'uuid_bank_exhausted',required_uuid_count:641});

 // Without the service role the inner reads refuse, and a revoked session refuses all of them.
 await db.query('begin');
 try{await db.query("select set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claims','',true)");
  const direct=(await db.query('select private.page_reads_get($1,$2,$3,$4,null) result',[{reads:reads.slice(0,2)},f.owner.id,f.owner.session_id,Array.from({length:65},key)])).rows[0].result;
  assert.deepEqual(direct.data.results.map(x=>x.result.error.code),['FORBIDDEN','FORBIDDEN']);
 }finally{await db.query('rollback');}
 for(const role of ['anon','authenticated'])assert.equal((await db.query("select has_function_privilege($1,'api_v1.page_reads_get_v1(jsonb,uuid,uuid,uuid[],jsonb)','execute') allowed",[role])).rows[0].allowed,false);
 await db.query('delete from auth.sessions where id=$1',[outsider.session_id]);
 const revoked=(await call(outsider,'page_reads_get_v1',{reads:reads.slice(0,2)})).result;
 assert(revoked.ok===false||revoked.data.results.every(x=>x.result.ok===false));

 const opening=[0,1,2,3,4,5,6,12,13].map(i=>reads[i]),median=xs=>xs.sort((a,b)=>a-b)[Math.floor(xs.length/2)],timed=async work=>{const s=performance.now();await work();return performance.now()-s;};
 const separate=[],single=[];for(let i=0;i<5;i++){separate.push(await timed(()=>Promise.all(opening.map(x=>call(f.owner,x.operation,x.request)))));single.push(await timed(()=>together(f.owner,opening)));}
 t.diagnostic(`nine page reads: separate ${median(separate).toFixed(0)} ms, together ${median(single).toFixed(0)} ms`);
});
test('XREQ-098 both audit lists show the whole center by role with its people and subjects, and never lend another person’s work',async t=>{
 const {lifecycleFixture}=await import('./crm-lifecycle-fixture.mjs');
 const f=await lifecycleFixture(t),{db,org,center,api,person}=f;
 await db.query("update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F28','F31','F33','F06','F19']) x) where id=$1",[f.plan]);
 await db.query('insert into private.p06_configuration values($1,2097152,5000,16777216)',[org]);
 // A linked person carries the account's own profile name.
 const user=async slug=>{
  const account=await authUser(slug),{id}=await must(account,'account_get_v1'),personId=await person(slug);
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,id,personId]);
  return {...account,account_id:id,person_id:personId};
 };
 const manager=await user('xreq098-manager'),orgManager=await user('xreq098-org');
 const staff=await user('xreq098-staff'),member=await user('xreq098-member'),neighbour=await user('xreq098-other');
 await api('center_manager_assign_v1',{person_id:manager.person_id});
 await must(f.owner,'org_manager_assign_v1',{org_id:org,person_id:orgManager.person_id},key());
 await api('role_assign_v1',{person_id:staff.person_id,role:'staff',scope:{center_id:center}});
 await api('student_activate_v1',{person_id:member.person_id});
 const other=(await must(f.owner,'center_create_v1',{org_id:org,name:'Synthetic neighbour center',timezone:'UTC'},key())).primary_id;
 await api('center_manager_assign_v1',{center_id:other,person_id:neighbour.person_id});
 const read=async(as,extra={})=>{const items=[];let cursor,page;do{page=await api('tracking_directory_get_v1',{...extra,page:{limit:200,...(cursor?{cursor}:{})}},key(),as);items.push(...page.items);cursor=page.next_cursor;}while(cursor);assert.equal(page.total_count,items.length);return {items,summary:page.summary};};
 const audit=async(as,extra={})=>(await api('audit_list_v1',{...extra,page:{limit:200}},key(),as)).items;
 const grant=async(permission,enabled)=>db.query('insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,$5,$6) on conflict(org_id,center_id,person_id,permission) do update set enabled=excluded.enabled,version=core.permission_overrides.version+1',[key(),org,center,staff.person_id,permission,enabled]);

 const room=await api('room_save_v1',{name:'Synthetic audit room',capacity:8,state:'active'});
 const cash=await api('collection_record_v1',{person_id:member.person_id,amount_minor:'7300',currency:'TRY',occurred_at:new Date().toISOString(),payment:{method:'cash'}});
 const discipline=(await must(f.owner,'discipline_save_v1',{org_id:org,name:'Synthetic unused discipline',state:'active'},key())).primary_id;
 const correction=()=>api('collection_correct_preview_v1',{cash_movement_id:cash.primary_id,correction:{direction:'decrease',amount_minor:'300',currency:'TRY',occurred_at:new Date().toISOString()},reason:'Synthetic correction'}),preview=await correction();
 const exported=await api('report_export_start_v1',{report:'collections_debts',filters:{interval:{starts_at:new Date(Date.now()-86400000).toISOString(),ends_at:new Date(Date.now()+86400000).toISOString()},center_ids:[center]},format:'csv'});
 const ownerName=(await db.query('select display_name from core.people where id=$1',[f.ownerPerson])).rows[0].display_name;

 // The manager sees what the owner did: who, on what, and the matching audit record.
 const seen=await read(manager),roomRow=seen.items.find(x=>x.operation==='room_save_v1'),cashRow=seen.items.find(x=>x.operation==='collection_record_v1');
 assert.deepEqual(roomRow.subject,{type:'rooms',id:room.primary_id});assert.equal(roomRow.subject_title,'Synthetic audit room');assert.equal(roomRow.actor_display,ownerName);assert.equal(roomRow.actor_state,'active');
 assert.equal(roomRow.scope,'center');assert.equal(roomRow.own,false);assert.equal(roomRow.recorded_state,'succeeded');
 assert.deepEqual(cashRow.subject,{type:'cash_movements',id:cash.primary_id});assert.equal(cashRow.subject_person_display,'xreq098-member');
 const recorded=await audit(manager),roomEvent=recorded.find(x=>x.id===roomRow.audit_event_id);
 for(const field of ['actor_display','actor_state','scope','subject_title','subject_person_display','subject_deleted'])assert.deepEqual(roomEvent[field],roomRow[field],field);
 assert.equal(roomEvent.operation_id,roomRow.id);assert.deepEqual(roomEvent.subject,roomRow.subject);
 const jobRow=seen.items.find(x=>x.id===exported.job_id);assert.equal(jobRow.own,false);assert.equal(jobRow.actor_display,ownerName);assert.equal(jobRow.subject.type,'report_jobs');
 assert.equal(seen.summary.total,seen.items.length);

 // Seeing a preview never allows applying it.
 const previewRow=seen.items.find(x=>x.id===preview.id);assert.equal(previewRow.state,'current');assert.equal(previewRow.can_apply,false);assert.equal(previewRow.subject_person_display,'xreq098-member');
 assert.equal((await read(f.owner)).items.find(x=>x.id===preview.id).can_apply,true);
 assert.equal((await call(manager,'collection_correct_apply_v1',{org_id:org,center_id:center,preview:{id:preview.id,token:preview.token}},key())).result.ok,false);
 assert(!JSON.stringify(seen.items).includes(preview.token));

 // Organization records belong to organization readers and are marked as such.
 for(const reader of [f.owner,orgManager]){
  const rows=(await audit(reader)).filter(x=>x.action==='org_manager_assign_v1');assert.equal(rows.length,1);assert.equal(rows[0].scope,'organization');assert.equal(rows[0].subject_person_display,'xreq098-org');
  assert((await audit(reader)).some(x=>x.subject.id===discipline&&x.scope==='organization'));
 }
 assert(!recorded.some(x=>x.scope==='organization'));assert(!recorded.some(x=>x.subject.id===discipline));assert(!seen.items.some(x=>x.scope==='organization'));
 await api('center_discipline_set_v1',{discipline_id:discipline,state:'active'});
 assert((await audit(manager)).some(x=>x.action==='discipline_save_v1'&&x.subject.id===discipline&&x.scope==='shared'));

 // A failed report that the plan no longer covers stays a readable row without a retry.
 await db.query("update core.outbox_jobs set state='failed',attempts=3 where id=$1",[exported.job_id]);await db.query("update core.report_jobs set state='failed' where id=$1",[exported.job_id]);
 assert.equal((await read(f.owner)).items.find(x=>x.id===exported.job_id).can_retry,true);
 await db.query("update core.saas_plan_versions set features=array_remove(features,'F28') where id=$1",[f.plan]);
 for(const reader of [f.owner,manager]){const row=(await read(reader)).items.find(x=>x.id===exported.job_id);assert.equal(row.state,'failed');assert.equal(row.retry_mode,'none');assert.equal(row.can_retry,false);}
 await db.query("update core.saas_plan_versions set features=features||array['F28'] where id=$1",[f.plan]);

 // Staff see what their grants cover; members and other centers see nothing of this work.
 assert.equal((await read(staff)).items.length,0);
 await grant('report.read',true);
 const limited=(await read(staff)).items;assert(limited.some(x=>x.id===roomRow.id));assert(limited.every(x=>!x.can_apply&&!x.can_retry&&x.scope==='center'));
 for(const hidden of [cashRow.id,preview.id,exported.job_id])assert(!limited.some(x=>x.id===hidden));assert(!JSON.stringify(limited).includes(cash.primary_id));
 await grant('finance.read',true);assert((await read(staff)).items.some(x=>x.id===cashRow.id));
 for(const outsider of [member,neighbour]){const own=await read(outsider);assert.deepEqual(own.items,[]);assert.equal(own.summary.total,0);}
 const elsewhere=(await read(neighbour,{center_id:other})).items;assert(elsewhere.length>0);assert(!elsewhere.some(x=>[roomRow.id,cashRow.id,preview.id,exported.job_id].includes(x.id)));

 // Search follows the shown names, the short code and the screen's own operation labels.
 const found=async(query,extra={})=>(await read(manager,{query,...extra})).items.map(x=>x.id);
 assert((await found('Synthetic audit room')).includes(roomRow.id));assert((await found('XREQ098-member')).includes(cashRow.id));
 assert((await found(ownerName)).includes(roomRow.id));
 assert.deepEqual(await found('OP-'+roomRow.id.replaceAll('-','').slice(-8).toUpperCase()),[roomRow.id]);
 assert.deepEqual(await found('salon kaydı',{query_actions:['room_save_v1']}),[roomRow.id]);assert.deepEqual(await found('salon kaydı'),[]);
 assert.equal((await call(manager,'tracking_directory_get_v1',{org_id:org,center_id:center,query_actions:['room_save_v1'],page:{}})).result.error.code,'VALIDATION_FAILED');

 // An expired result and a deleted subject keep the row readable.
 await db.query("update core.operation_receipts set result_expires_at=now()-interval '1 minute' where id=$1",[roomRow.id]);
 const expired=(await read(manager)).items.find(x=>x.id===roomRow.id);assert.equal(expired.state,'result_expired');assert.equal(expired.recorded_state,'succeeded');assert.equal(expired.result_reference,null);assert.deepEqual(expired.subject,roomRow.subject);assert.equal(expired.subject_title,'Synthetic audit room');
 await db.query('delete from core.rooms where org_id=$1 and id=$2',[org,room.primary_id]);
 const orphan=(await read(manager)).items.find(x=>x.id===roomRow.id);assert.equal(orphan.subject_deleted,true);assert.equal(orphan.subject_title,null);assert.deepEqual(orphan.subject,roomRow.subject);
 assert.equal((await audit(manager)).find(x=>x.id===roomRow.audit_event_id).subject_deleted,true);

 // A refused apply is named from the preview it asked for, also for the center's manager.
 const fresh=await correction(),apply={preview:{id:fresh.id,token:fresh.token}};await api('collection_correct_apply_v1',apply);
 const refused=(await call(f.owner,'collection_correct_apply_v1',{org_id:org,center_id:center,...apply},key())).result;assert.equal(refused.ok,false);
 const attempt=(await audit(manager,{outcome:'rejected'})).find(x=>x.id===refused.error.trace_id);
 assert.deepEqual(attempt.subject,{type:'cash_movements',id:cash.primary_id});assert.equal(attempt.subject_person_display,'xreq098-member');assert.equal(attempt.actor_display,ownerName);
 assert(attempt.request_fields.some(x=>x.path.endsWith('amount_minor')&&x.value==='300'));
 assert.equal((await read(manager)).items.find(x=>x.id===fresh.id).recorded_state,'applied');
 // Without finance.read the refusal keeps its record but not its money.
 const attemptFor=async()=>(await audit(staff,{outcome:'rejected'})).find(x=>x.id===attempt.id);
 assert((await attemptFor()).request_fields.some(x=>x.path.endsWith('amount_minor')));
 await grant('finance.read',false);const masked=await attemptFor();assert.equal(masked.subject_person_display,null);
 assert(!(masked.request_fields??[]).some(x=>/minor|currency/.test(x.path)));assert(!JSON.stringify(masked).includes(cash.primary_id));
 // Personal and platform commands stay out of the attempts too.
 await db.query("insert into private.audit_attempts(id,org_id,center_id,actor_account_id,actor_person_id,action,error_code) values($1,$2,$3,$4,$5,'notifications_read_set_v1','FORBIDDEN')",[key(),org,center,staff.account_id,staff.person_id]);
 assert(!(await audit(f.owner,{outcome:'all'})).some(x=>x.action==='notifications_read_set_v1'));
});
test('XREQ-098 every recorded operation tells its old and new values, its amount and what it touched',async t=>{
 const {preparationFixture}=await import('./starter-preparation-fixture.mjs');
 const f=await preparationFixture({schedule:true,session:true,studentUser:true,studentMembership:true}),{db,rows,org,center,room,discipline,person,studentPerson,api,owner}=f;t.after(()=>db.end());
 await db.query("update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F28','F31','F33','F06','F19','F20','F16']) x) where id=$1",[f.plan]);
 const all=async(op,extra={},as=owner)=>{const items=[];let cursor;do{const page=await api(op,{...extra,page:{limit:200,...(cursor?{cursor}:{})}},as);items.push(...page.items);cursor=page.next_cursor;}while(cursor);return items;};
 const audit=(extra,as)=>all('audit_list_v1',extra,as),operations=(extra,as)=>all('tracking_directory_get_v1',extra,as);
 const byOperation=async(id,as)=>{const row=(await audit({outcome:'recorded'},as)).find(x=>x.operation_id===id);assert(row,'audit row '+id);return row;};
 const value=(row,field)=>{const x=(row.diff?.changes??[]).filter(c=>c.field===field);assert.equal(x.length,1,`${row.action} ${field} ${JSON.stringify(row.diff)}`);return [x[0].old_value,x[0].new_value];};
 const apply=async(op,body)=>{const p=await api(op.replace('_apply','_preview'),body);assert.deepEqual(p.blockers,[]);return api(op,{preview:{id:p.id,token:p.token}});};
 const names=Object.fromEntries((await rows('select id,display_name from core.people where org_id=$1',[org])).map(x=>[x.id,x.display_name]));

 await api('policy_publish_v1',{center_id:null,key:'reservation_window',value:{kind:'window',opens_minutes_before:20000,closes_minutes_before:0,manager_exception:false},effective_at:new Date().toISOString(),mandatory:false});
 await api('policy_publish_v1',{center_id:null,key:'student_cancel_group',value:{kind:'cancellation',terms:{cutoff_minutes:0,before_cutoff:'release',after_cutoff:'release',no_show:'release'}},effective_at:new Date().toISOString(),mandatory:false});
 await api('policy_publish_v1',{center_id:null,key:'negative_upper',value:{kind:'integer',value:10},effective_at:new Date().toISOString(),mandatory:false});
 const policy=await api('policy_publish_v1',{center_id:null,key:'negative_upper',value:{kind:'integer',value:20},effective_at:new Date().toISOString(),mandatory:false});
 assert.deepEqual(value(await byOperation(policy.operation_id),'value'),[10,20]);

 // Package: the published version is compared with the one before it.
 const terms=(credits,price_minor)=>({name:`Yoga · ${credits} lessons`,kind:'credits',booking_mode:'flexible',credits,price_minor,currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'credit_ratio'},quota:null,scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:discipline,usage_targets:['lesson']}]});
 const first=await api('product_publish_v1',{terms:terms(4,'400')}),productId=(await rows('select product_id from core.product_versions where id=$1',[first.primary_id]))[0].product_id;
 const second=await byOperation((await api('product_publish_v1',{product_id:productId,terms:terms(6,'700')})).operation_id);
 assert.deepEqual(value(second,'credits'),[4,6]);assert.deepEqual(value(second,'price_minor'),['400','700']);assert.deepEqual(value(second,'publication'),[null,'published']);

 // Sale and payment carry their amount and method.
 const sale=await apply('sale_apply_v1',{person_id:studentPerson,product_version_id:first.primary_id,start_date:f.day(0),end_date:f.day(60)}),sold=await byOperation(sale.operation_id);
 assert.deepEqual(sold.amount,{amount_minor:'400',currency:'TRY',method:null});assert.deepEqual(value(sold,'package'),[null,'Yoga · 4 lessons']);assert.deepEqual(value(sold,'remaining'),[null,4]);assert.deepEqual(value(sold,'end_date'),[null,f.day(60)]);
 const paid=await api('collection_record_v1',{person_id:studentPerson,amount_minor:'300',currency:'TRY',occurred_at:new Date().toISOString(),payment:{method:'cash'}}),payment=await byOperation(paid.operation_id);
 assert.deepEqual(payment.amount,{amount_minor:'300',currency:'TRY',method:'cash'});assert.deepEqual(value(payment,'settled_debt_minor'),[null,'300']);
 const corrected=await byOperation((await apply('collection_correct_apply_v1',{cash_movement_id:paid.primary_id,correction:{direction:'decrease',amount_minor:'100',currency:'TRY',occurred_at:new Date().toISOString()},reason:'Synthetic correction'})).operation_id);
 assert.deepEqual(value(corrected,'amount_minor'),['300','200']);assert.equal(corrected.reason,'Synthetic correction');
 const debt=(await rows('select id from core.debts where org_id=$1 and sale_id=$2',[org,sale.primary_id]))[0].id,remaining=(await rows('select private.debt_remaining($1,$2)::text v',[org,debt]))[0].v;
 const adjusted=await byOperation((await api('debt_adjust_v1',{debt_id:debt,amount_minor:'50',direction:'decrease',reason:'Synthetic discount'})).operation_id);
 assert.deepEqual(value(adjusted,'remaining_minor'),[remaining,String(Number(remaining)-50)]);
 await api('collection_record_v1',{person_id:studentPerson,amount_minor:String(Number(remaining)-50),currency:'TRY',occurred_at:new Date().toISOString(),payment:{method:'bank_transfer',reference:'SYNTHETIC BANK'}});

 // Lesson: a changed time, a booking and a cancellation with its effects.
 const agreement={person_id:person,format:'group',discipline_id:discipline,valid:{starts_at:'2020-01-01T00:00:00Z',ends_at:'2030-01-01T00:00:00Z'},terms:{model:'session_fixed',currency:'TRY',room_fee:{kind:'free',order:'before_instructor_share'},components:[{kind:'session_fixed',amount_minor:'9000'}]},reason:'Synthetic agreement'};
 const agreed=await byOperation((await api('instructor_agreement_publish_v1',agreement)).operation_id);assert.deepEqual(value(agreed,'rate_minor'),[null,'9000']);assert.equal(agreed.subject_person_display,names[person]);
 const session=(day,total)=>api('session_create_v1',{discipline_id:discipline,format:'group',interval:{starts_at:f.day(day)+'T09:00:00Z',ends_at:f.day(day)+'T10:00:00Z'},resources:[{kind:'room',id:room}],assignments:[{person_id:person,duty:'instructor'}],capacity:{total}}),later=await session(3,5),
  lesson={id:(await session(4,10)).primary_id,starts_at:new Date(f.day(4)+'T09:00:00Z'),ends_at:new Date(f.day(4)+'T10:00:00Z')},created=await byOperation(later.operation_id);
 assert.deepEqual(value(created,'room'),[null,'Only room']);assert.deepEqual(value(created,'offered_instructor'),[null,names[person]]);
 const program=(await audit({})).find(x=>x.action==='program_apply_v1');assert.equal(program.effects.sessions_created,1);assert.deepEqual(value(program,'local_start'),[null,'09:00']);
 const booked=await byOperation((await api('reservation_create_v1',{person_id:studentPerson,session_id:lesson.id,source_sale_id:sale.primary_id,mode:'flexible'})).operation_id);
 assert.deepEqual(value(booked,'package'),[null,'Yoga · 4 lessons']);assert.deepEqual(value(booked,'mode'),[null,'flexible']);
 const kept=(await api('reservation_create_v1',{person_id:studentPerson,session_id:later.primary_id,source_sale_id:sale.primary_id,mode:'flexible'})).primary_id;
 const cancelled=await byOperation((await api('reservation_cancel_v1',{reservation_id:kept,expected_version:1,reason:'Synthetic change'})).operation_id);
 assert.deepEqual(value(cancelled,'state'),['active','cancelled']);assert.deepEqual(value(cancelled,'entitlement_state'),['reserved','released']);
 const interval={starts_at:new Date(+lesson.starts_at+3600000).toISOString(),ends_at:new Date(+lesson.ends_at+3600000).toISOString()};
 const moved=await byOperation((await apply('session_change_apply_v1',{session_id:lesson.id,patch:{interval,capacity:{total:7}},scope:'single',reason:'Synthetic move'})).operation_id);
 assert.deepEqual(value(moved,'capacity'),[10,7]);assert.deepEqual(value(moved,'starts_at').map(Date.parse),[+lesson.starts_at,Date.parse(interval.starts_at)]);
 assert.equal(moved.effects.sessions_changed,1);assert.equal(moved.effects.reservations_cancelled,0);assert.equal(moved.effects.members_notified,1);
 const dropped=await byOperation((await apply('session_cancel_apply_v1',{session_id:lesson.id,reason:'Synthetic cancellation'})).operation_id);
 assert.deepEqual(value(dropped,'state'),['planned','cancelled']);assert.equal(dropped.effects.reservations_cancelled,1);assert.equal(dropped.effects.credits_returned,1);assert.equal(dropped.effects.members_notified,1);

 // Center records: old beside new, and only what changed.
 const roomVersion=(await rows('select version::int v from core.rooms where id=$1',[room]))[0].v;
 const resized=await byOperation((await api('room_save_v1',{room_id:room,expected_version:roomVersion,name:'Only room',capacity:12})).operation_id);
 assert.deepEqual(value(resized,'capacity'),[10,12]);assert(!resized.diff.changes.some(x=>x.field==='name'));
 const setting=await f.change('center',{program_duration_minutes:50,contact_phone:'+900000000000'}),settings=await byOperation(setting.operation_id);
 assert.deepEqual(value(settings,'program_duration_minutes'),[45,50]);assert.deepEqual(value(settings,'contact_phone'),[null,null]);
 const helper=(await api('person_create_v1',{display_name:'Synthetic audit staff',contacts:[]})).primary_id;
 const staff=await authUser('xreq098-money'),account=await must(staff,'account_get_v1');
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,account.id,helper]);
 await api('role_assign_v1',{person_id:helper,role:'staff',scope:{center_id:center}});
 const allow=async(permission,enabled)=>api('permission_set_v1',{person_id:helper,expected_version:(await rows('select version::int v from core.people where id=$1',[helper]))[0].v,permission,enabled});
 await allow('person.manage',true);const revoked=await byOperation((await allow('person.manage',false)).operation_id);
 assert.deepEqual(value(revoked,'permission'),[true,false]);assert.equal(revoked.diff.changes.find(x=>x.field==='permission').label,'person.manage');
 const leaver=(await api('person_create_v1',{display_name:'Synthetic leaver',contacts:[]})).primary_id;await api('student_activate_v1',{person_id:leaver});
 // A person's change names the field, never the content; a later name is shown as it is now.
 const personVersion=(await rows('select version::int v from core.people where id=$1',[leaver]))[0].v;
 const renamed=await byOperation((await api('person_update_v1',{person_id:leaver,expected_version:personVersion,patch:{display_name:'Synthetic private rename'}})).operation_id);
 assert.deepEqual(value(renamed,'person.display_name'),[null,null]);
 const stored=await rows('select diff::text d from core.audit_events where org_id=$1',[org]);assert(!stored.some(x=>x.d?.includes('Synthetic private rename')));assert(!stored.some(x=>x.d?.includes('+900000000000')));
 const left=await byOperation((await api('student_deactivate_v1',{person_id:leaver,reason:'Synthetic leave'})).operation_id);
 assert.deepEqual(value(left,'state'),['active','inactive']);

 // A record the request reaches by its natural key still shows the value it had.
 await api('center_manager_assign_v1',{person_id:helper});const duty=(await rows("select version::int v from core.role_assignments where org_id=$1 and person_id=$2 and role='center_manager' and state='active'",[org,helper]))[0].v;
 const ended=await byOperation((await api('center_manager_revoke_v1',{person_id:helper,expected_version:duty,reason:'Synthetic revoke'})).operation_id);
 assert.deepEqual(value(ended,'state'),['active','inactive']);assert(!ended.diff.changes.some(x=>x.field==='role'));
 await api('org_manager_assign_v1',{person_id:helper});const wide=(await rows("select version::int v from core.role_assignments where org_id=$1 and person_id=$2 and role='org_manager' and state='active'",[org,helper]))[0].v;
 const narrowed=await byOperation((await api('org_manager_revoke_v1',{center_id:null,person_id:helper,expected_version:wide,reason:'Synthetic revoke'})).operation_id,owner);
 assert.deepEqual(value(narrowed,'state'),['active','inactive']);
 // A follow-up's result is free text: the row names the field and never keeps the words.
 const lead=(await api('lead_save_v1',{person_id:(await api('person_create_v1',{display_name:'Synthetic candidate',contacts:[]})).primary_id,source:'Synthetic arbitrary origin',interest:'Synthetic interest'})).primary_id;
 const task=(await api('crm_activity_save_v1',{lead_id:lead,kind:'followup',due_at:new Date(Date.now()-60000).toISOString(),note:'Synthetic private note'})).primary_id,taskVersion=(await rows('select version::int v from core.crm_activities where id=$1',[task]))[0].v;
 const spoken=await byOperation((await api('crm_activity_save_v1',{lead_id:lead,activity_id:task,expected_version:taskVersion,kind:'outcome',outcome:'Synthetic private words',note:'Synthetic private note'})).operation_id);
 assert.deepEqual(value(spoken,'outcome'),[null,null]);
 const kept098=JSON.stringify(await rows('select diff from core.audit_events where org_id=$1',[org]));for(const words of ['Synthetic private words','Synthetic private note','Synthetic arbitrary origin'])assert(!kept098.includes(words),words);
 // After a merge the row still names the person who was merged away.
 const twin=(await api('person_create_v1',{display_name:'Synthetic twin away',contacts:[]})).primary_id,stays=(await api('person_create_v1',{display_name:'Synthetic twin stays',contacts:[]})).primary_id;
 const joined=await byOperation((await apply('person_merge_apply_v1',{source_id:twin,target_id:stays})).operation_id);
 assert.deepEqual(value(joined,'merged_person'),[null,'Synthetic twin away']);assert.equal(joined.subject_person_display,'Synthetic twin stays');

 // The operations list says the same as the audit list.
 const recorded=await audit({}),listed=(await operations({kind:'operation'})).filter(x=>x.audit_event_id);assert(listed.length>20);
 for(const row of listed){const event=recorded.find(x=>x.id===row.audit_event_id);assert(event,row.operation);for(const field of ['amount','effects','reason'])assert.deepEqual(row[field],event[field],row.operation+' '+field);
  const shown=event.diff?.changes.filter(x=>!['version','progress_count','total_count'].includes(x.field)&&!(x.field==='state'&&x.old_value===null))??[];for(const change of shown)assert(row.diff?.changes.some(x=>JSON.stringify(x)===JSON.stringify(change)),row.operation+' '+change.field);}

 // A record written before its facts were kept still tells what its own before and after hold.
 const older=key();await db.query("insert into core.audit_events(id,org_id,actor_account_id,actor_person_id,action,subject_table,subject_id,diff) select $1,org_id,actor_account_id,actor_person_id,action,subject_table,subject_id,diff-'facts' from core.audit_events where id=$2",[older,resized.id]);
 const saved=(await audit({})).find(x=>x.id===older);assert.deepEqual(value(saved,'capacity'),[10,12]);assert.equal(saved.diff.changes.length,resized.diff.changes.length);

 // Staff without finance.read keep the row but not its money.
 const grant=async(permission)=>db.query('insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,$5,true)',[key(),org,center,helper,permission]);
 await grant('report.read');const limited=await audit({},staff);assert(limited.some(x=>x.id===resized.id));assert(limited.some(x=>x.id===moved.id));
 for(const row of limited){assert.equal(row.amount,null);assert(!(row.diff?.changes??[]).some(x=>x.field!=='price_minor'&&/minor$|bps$|payment_method/.test(x.field)),row.action);}
 await grant('finance.read');assert.deepEqual((await byOperation(paid.operation_id,staff)).amount,payment.amount);
 // The list asks once per table; each subject keeps the answer it gets alone, for its own and another center.
 const elsewhere=(await must(f.owner,'center_create_v1',{org_id:org,name:'Synthetic scope center',timezone:'UTC'},key())).primary_id;
 const scopes=(await db.query(`with subjects as (select subject_table t,subject_id i from core.audit_events where org_id=$1
   union select c.relname,x.i from pg_class c join pg_namespace n on n.oid=c.relnamespace and n.nspname='core',(select gen_random_uuid() i) x where c.relkind='r'),
  many as (select c.center,g.t,x.subject_id i,x.relation,x.gate from (select t,array_agg(i) ids from subjects group by t) g cross join unnest($2::uuid[]) c(center) cross join lateral private.audit_subject_scopes($1,c.center,g.t,g.ids) x),
  alone as (select c.center,s.t,s.i,x.relation,x.gate from subjects s cross join unnest($2::uuid[]) c(center) cross join lateral private.audit_subject_scope($1,c.center,s.t,s.i) x)
  select (select count(*)::int from ((table many except all table alone) union all (table alone except all table many)) d) different,
   (select count(distinct t)::int from many where relation='center') tables,(select array_agg(distinct relation order by relation) from many) relations`,[org,[center,elsewhere]])).rows[0];
 assert.equal(scopes.different,0);assert(scopes.tables>10);assert.deepEqual(scopes.relations,['center','missing','organization','shared']);
 await db.query('begin');try{
  await db.query("set local track_functions='all'");
  const seen=(await db.query("select count(distinct x.subject_id)::int subjects,count(distinct x.subject_table)::int tables from core.organizations o cross join lateral private.audit_visible_events(o.id,$2,o.owner_person_id,array(select e.id from core.audit_events e where e.org_id=o.id),false) x where o.id=$1",[org,center])).rows[0];
  const calls=Object.fromEntries((await db.query("select funcname,calls::int from pg_stat_xact_user_functions where schemaname='private' and funcname=any(array['audit_subject_scope','audit_subject_scopes'])")).rows.map(x=>[x.funcname,x.calls]));
  assert(seen.subjects>30);assert(calls.audit_subject_scopes<=seen.tables+3);assert(calls.audit_subject_scope<seen.subjects/2,JSON.stringify([seen,calls]));
 }finally{await db.query('rollback');}
});
test('XREQ-098 previews tell what they would change in every state and each card lists the rows it counts',async t=>{
 const {preparationFixture}=await import('./starter-preparation-fixture.mjs');
 const f=await preparationFixture({schedule:true,studentUser:true,studentMembership:true}),{db,rows,org,center,room,discipline,person,studentPerson,api,owner}=f;t.after(()=>db.end());
 await db.query("update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F28','F31','F33','F06','F19','F20','F16','F17','F21']) x) where id=$1",[f.plan]);
 await db.query('insert into private.p06_configuration values($1,2097152,5000,16777216) on conflict do nothing',[org]);
 const read=async(extra={},as)=>{const items=[];let cursor,page;do{page=await api('tracking_directory_get_v1',{...extra,page:{limit:200,...(cursor?{cursor}:{})}},as);items.push(...page.items);cursor=page.next_cursor;}while(cursor);assert.equal(page.total_count,items.length);return {items,summary:page.summary};};
 const row=async(id,as)=>{const found=(await read({kind:'preview'},as)).items.find(x=>x.id===id);assert(found,'preview row '+id);return found;};
 const value=(item,field)=>{const x=(item.diff?.changes??[]).filter(c=>c.field===field);assert.equal(x.length,1,`${item.operation} ${field} ${JSON.stringify(item.diff)}`);return [x[0].old_value,x[0].new_value];};
 const apply=async p=>api(p.op.replace('_preview','_apply'),{preview:{id:p.id,token:p.token}});
 const preview=async(op,body)=>{const out=await api(op,body),p=out.preview??out;if(p.blockers)assert.deepEqual(p.blockers,[]);return {...p,op};};
 const names=Object.fromEntries((await rows('select id,display_name from core.people where org_id=$1',[org])).map(x=>[x.id,x.display_name]));
 const policy=(policyKey,rule)=>api('policy_publish_v1',{center_id:null,key:policyKey,value:rule,effective_at:new Date().toISOString(),mandatory:false});
 await policy('reservation_window',{kind:'window',opens_minutes_before:20000,closes_minutes_before:0,manager_exception:false});
 await policy('student_cancel_group',{kind:'cancellation',terms:{cutoff_minutes:0,before_cutoff:'release',after_cutoff:'release',no_show:'release'}});
 await policy('negative_upper',{kind:'integer',value:10});
 await api('instructor_agreement_publish_v1',{person_id:person,format:'group',discipline_id:discipline,valid:{starts_at:'2020-01-01T00:00:00Z',ends_at:'2030-01-01T00:00:00Z'},terms:{model:'session_fixed',currency:'TRY',room_fee:{kind:'free',order:'before_instructor_share'},components:[{kind:'session_fixed',amount_minor:'9000'}]},reason:'Synthetic agreement'});
 const terms=(name,credits,price_minor)=>({name,kind:'credits',booking_mode:'flexible',credits,price_minor,currency:'TRY',freeze:{enabled:true,extends_validity:true,max_days:30},refund:{method:'credit_ratio'},quota:null,scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:discipline,usage_targets:['lesson']}]});
 const small=(await api('product_publish_v1',{terms:terms('Four lessons',4,'400')})).primary_id,large=(await api('product_publish_v1',{terms:terms('Eight lessons',8,'900')})).primary_id;

 // A sale waits for approval, is applied, and names the operation that applied it.
 const offer=await preview('sale_preview_v1',{person_id:studentPerson,product_version_id:small,start_date:f.day(0),end_date:f.day(60)}),waiting=await row(offer.id);
 assert.equal(waiting.state,'current');assert.equal(waiting.subject_person_display,names[studentPerson]);assert.deepEqual(waiting.amount,{amount_minor:'400',currency:'TRY',method:null});
 assert.deepEqual(value(waiting,'package'),[null,'Four lessons']);assert.deepEqual(value(waiting,'credits'),[null,4]);assert.deepEqual(value(waiting,'start_date'),[null,f.day(0)]);assert.deepEqual(value(waiting,'end_date'),[null,f.day(60)]);
 assert.deepEqual(waiting.blockers,{count:0,codes:[]});assert.equal(waiting.applied_operation_id,null);
 const sale=await apply(offer),sold=await row(offer.id);
 assert.equal(sold.state,'applied');assert.equal(sold.applied_operation_id,sale.operation_id);assert.deepEqual(sold.diff,waiting.diff);assert((await read({kind:'operation'})).items.some(x=>x.id===sold.applied_operation_id&&x.operation==='sale_apply_v1'));

 // Expiry erases the stored request copy; the row keeps what it told, without the token.
 const paid=await api('collection_record_v1',{person_id:studentPerson,amount_minor:'300',currency:'TRY',occurred_at:new Date().toISOString(),payment:{method:'cash'}});
 const correction=await preview('collection_correct_preview_v1',{cash_movement_id:paid.primary_id,correction:{direction:'decrease',amount_minor:'100',currency:'TRY',occurred_at:new Date().toISOString()},reason:'Synthetic correction'}),before=await row(correction.id);
 assert.deepEqual(value(before,'amount_minor'),['300','200']);assert.deepEqual(value(before,'correction'),[null,'decrease']);assert.deepEqual(before.amount,{amount_minor:'100',currency:'TRY',method:'cash'});assert.equal(before.reason,'Synthetic correction');
 const method=await row((await preview('collection_correct_preview_v1',{cash_movement_id:paid.primary_id,action:'change_method',occurred_at:new Date().toISOString(),payment:{method:'bank_transfer',reference:'SYNTHETIC BANK'},reason:'Synthetic method'})).id);
 assert.deepEqual(value(method,'payment_method'),['cash','bank_transfer']);assert.deepEqual(method.amount,{amount_minor:'300',currency:'TRY',method:'bank_transfer'});assert(!JSON.stringify(method).includes('SYNTHETIC BANK'));
 await db.query('delete from private.p06_previews where preview_id=$1',[correction.id]);
 await db.query("update core.previews set record=jsonb_set(record,'{expires_at}',to_jsonb(now()-interval '1 minute')) where id=$1",[correction.id]);
 const lapsed=await row(correction.id);assert.equal(lapsed.state,'expired');assert.equal(lapsed.can_apply,false);for(const field of ['diff','amount','reason','blockers','subject','subject_person_display','actor_display'])assert.deepEqual(lapsed[field],before[field],field);
 const stored=JSON.stringify(await rows('select record from core.previews where org_id=$1',[org]));for(const hidden of [correction.token,offer.token,'SYNTHETIC BANK',names[studentPerson]])assert(!stored.includes(hidden));

 // Package decisions stand beside the package they replace.
 const freeze=await preview('freeze_preview_v1',{sale_id:sale.primary_id,dates:{start_date:f.day(10),end_date:f.day(17)},reason:'Synthetic freeze'}),frozen=await row(freeze.id);
 assert.deepEqual(value(frozen,'freeze_start_date'),[null,f.day(10)]);assert.deepEqual(value(frozen,'freeze_end_date'),[null,f.day(17)]);assert.deepEqual(value(frozen,'end_date'),[f.day(60),f.day(67)]);
 const freezeId=(await apply(freeze)).primary_id;assert.equal((await rows('select end_date::text d from core.sales where id=$1',[sale.primary_id]))[0].d,f.day(67));
 const shorter=await row((await preview('freeze_end_preview_v1',{freeze_id:freezeId,end_date:f.day(12),reason:'Synthetic early end'})).id);
 assert.deepEqual(value(shorter,'freeze_end_date'),[f.day(17),f.day(12)]);assert.deepEqual(value(shorter,'end_date'),[f.day(67),f.day(62)]);
 const undone=await preview('freeze_cancel_preview_v1',{freeze_id:freezeId,reason:'Synthetic freeze cancel'}),undoing=await row(undone.id);
 assert.deepEqual(value(undoing,'state'),['scheduled','cancelled']);assert.deepEqual(value(undoing,'end_date'),[f.day(67),f.day(60)]);assert.deepEqual(value(undoing,'freeze_start_date'),[f.day(10),f.day(10)]);await apply(undone);
 const renewed=await row((await preview('sale_renew_preview_v1',{previous_sale_id:sale.primary_id,product_version_id:large,start_date:f.day(60),end_date:f.day(90)})).id);
 assert.deepEqual(value(renewed,'package'),['Four lessons','Eight lessons']);assert.deepEqual(value(renewed,'end_date'),[f.day(60),f.day(90)]);assert.deepEqual(renewed.amount,{amount_minor:'900',currency:'TRY',method:null});

 // Lessons: day and time, the affected bookings and who will be told.
 const lesson=async(day,hour)=>(await api('session_create_v1',{discipline_id:discipline,format:'group',interval:{starts_at:f.day(day)+`T${hour}:00:00Z`,ends_at:f.day(day)+`T${hour}:45:00Z`},resources:[{kind:'room',id:room}],assignments:[{person_id:person,duty:'instructor'}],capacity:{total:10}})).primary_id,lessonId=await lesson(4,'09');
 const plan=await f.preview('15'),planned=await row(plan.id);
 assert.equal(planned.subject_title,'Preparation Yoga');assert.deepEqual(value(planned,'local_start'),[null,'15:00']);assert.deepEqual(value(planned,'instructor'),[null,names[person]]);assert.equal(planned.effects.sessions_created,plan.effects.length);
 await api('collection_record_v1',{person_id:studentPerson,amount_minor:'100',currency:'TRY',occurred_at:new Date().toISOString(),payment:{method:'cash'}});
 await api('reservation_create_v1',{person_id:studentPerson,session_id:lessonId,source_sale_id:sale.primary_id,mode:'flexible'});
 const interval={starts_at:f.day(4)+'T11:00:00Z',ends_at:f.day(4)+'T11:45:00Z'};
 const move=await preview('session_change_preview_v1',{session_id:lessonId,patch:{interval,capacity:{total:7}},scope:'single',reason:'Synthetic move'}),moving=await row(move.id);
 assert.deepEqual(value(moving,'starts_at').map(Date.parse),[Date.parse(f.day(4)+'T09:00:00Z'),Date.parse(interval.starts_at)]);assert.deepEqual(value(moving,'capacity'),[10,7]);
 assert.deepEqual(moving.effects,{sessions_changed:1,reservations_affected:1,members_notified:1});
 await apply(move);const settled=await row(move.id);assert.deepEqual(settled.diff,moving.diff);assert.equal(settled.state,'applied');
 const drop=await preview('session_cancel_preview_v1',{session_id:lessonId,reason:'Synthetic cancellation'}),dropping=await row(drop.id);
 assert.deepEqual(value(dropping,'state'),['planned','cancelled']);assert.deepEqual(dropping.effects,{sessions_cancelled:1,reservations_cancelled:1,credits_returned:1,members_notified:1});
 const terminated=await row((await preview('sale_terminate_preview_v1',{sale_id:sale.primary_id,reason:'Synthetic termination'})).id);
 assert.deepEqual(value(terminated,'state'),['active','terminated']);assert.deepEqual(value(terminated,'package'),['Four lessons','Four lessons']);assert.equal(terminated.effects.reservations_kept,1);
 const impact=await row((await preview('reservation_impact_preview_v1',{change:{kind:'credit_adjust',sale_id:sale.primary_id,quantity:2,direction:'increase'},reason:'Synthetic credits'})).id);
 assert.deepEqual(value(impact,'change_kind'),[null,'credit_adjust']);assert.deepEqual(value(impact,'remaining'),[4,6]);

 // A decrease names the bookings it may touch, and a document its publication.
 const decrease={change:{kind:'credit_adjust',sale_id:sale.primary_id,quantity:4,direction:'decrease'},reason:'Synthetic decrease'},raw=await api('reservation_impact_preview_v1',decrease);
 assert(raw.affected.length>0);assert.equal((await row(raw.preview.id)).effects.reservations_affected,raw.affected.length);
 await f.change('organization',{personal_negative_limits_enabled:true});
 const limit=(await api('reservation_impact_preview_v1',{change:{kind:'negative_limit',person_id:studentPerson,discipline_id:discipline,allowed_negative_credits:2},reason:'Synthetic limit'})).preview,limiting=await row(limit.id);
 assert.deepEqual(value(limiting,'limit_count'),[null,2]);
 const limits=await api('negative_limits_get_v1',{person_id:studentPerson,discipline_id:discipline});
 const decided=await api('negative_limit_set_v1',{person_id:studentPerson,discipline_id:discipline,allowed_negative_credits:2,reason:'Synthetic limit',expected_version:limits.version,impact_approval:{id:limit.id,token:limit.token},accepted_reservation_ids:[]});

 // People and settings.
 const twin=(await api('person_create_v1',{display_name:'Synthetic twin away',contacts:[]})).primary_id,stays=(await api('person_create_v1',{display_name:'Synthetic twin stays',contacts:[]})).primary_id;
 const merge=await preview('person_merge_preview_v1',{source_id:twin,target_id:stays}),merging=await row(merge.id);
 assert.equal(merging.subject_person_display,'Synthetic twin stays');assert.deepEqual(value(merging,'merged_person'),[null,'Synthetic twin away']);assert.deepEqual(value(merging,'decision'),[null,'merge']);
 await f.change('center',{program_duration_minutes:75});
 const reset=await api('settings_reset_preview_v1',{...f.q('center'),fields:['program_duration_minutes']}),resetting=await row(reset.id);
 assert.equal(reset.before.program_duration_minutes,75);assert.equal(reset.after.program_duration_minutes,50);
 assert.equal(resetting.state,'current');assert.deepEqual(value(resetting,'program_duration_minutes'),[null,null]);assert.equal(resetting.settings_sections.length,1);assert.equal(resetting.can_apply,false);
 const done=await api('settings_reset_apply_v1',{...f.q('center'),preview:{id:reset.id,token:reset.token},expected_version:reset.version});
 const applied=await row(reset.id);assert.equal(applied.state,'applied');assert.equal(applied.applied_operation_id,done.operation_id);assert.deepEqual((await read({kind:'operation'})).items.find(x=>x.id===done.operation_id).settings_sections,resetting.settings_sections);

 // An import that failed before its rows, a waiting job and a run are counted where they are listed.
 const {createHash}=await import('node:crypto'),{context}=await import('./api-client.mjs');
 const imported=async state=>{const csv='source_key,display_name,email\r\na,Synthetic row,row@example.invalid\r\n',checksum=createHash('sha256').update(csv).digest('hex');
  const file=await api('import_upload_prepare_v1',{filename:state+'.csv',mime:'text/csv',bytes:Buffer.byteLength(csv),checksum});
  const upload=await fetch(new URL(file.upload_url,context().env.API_URL),{method:'PUT',headers:{apikey:context().env.ANON_KEY,'content-type':'text/csv'},body:csv});assert.equal(upload.ok,true);await api('file_upload_complete_v1',{file_id:file.file_id,checksum});
  const job=(await api('import_preview_v1',{file_id:file.file_id,mapping:{columns:['source_key','display_name','email'].map(x=>({source_column:x,target:x}))},source_namespace:'xreq098-'+state})).job_id;
  await db.query('update core.import_jobs set state=$2 where id=$1',[job,state]);await db.query('update core.outbox_jobs set state=$2 where id=$1',[job,state]);return job;};
 const failed=await imported('failed'),retrying=await imported('retry_wait'),pending=await imported('pending');
 const whole=await read(),cards=Object.fromEntries(await Promise.all(['attention','running','retry','completed'].map(async card=>[card,(await read({card})).items])));
 for(const [card,items] of Object.entries(cards)){assert.equal(whole.summary.cards[card],items.length,card);assert(items.length>0,card);}
 assert(cards.attention.some(x=>x.id===failed));assert.deepEqual(cards.retry.map(x=>x.id),[retrying]);assert(cards.running.some(x=>x.id===pending));assert(cards.completed.some(x=>x.id===sale.operation_id));assert(!cards.attention.some(x=>x.id===correction.id));
 // An applied preview and its operation are one completed row, as the screen shows them; the list still returns both.
 const joined=whole.items.filter(x=>x.kind==='preview'&&x.applied_operation_id);assert(joined.length>=3);
 for(const x of joined){assert(cards.completed.some(y=>y.id===x.applied_operation_id),x.operation);assert(!cards.completed.some(y=>y.id===x.id),x.operation);}
 // A preview whose operation the search leaves out is still counted and listed.
 const alone=await read({card:'completed',query:offer.id});assert.deepEqual(alone.items.map(x=>x.id),[offer.id]);
 const newest=await api('tracking_directory_get_v1',{card:'completed',page:{limit:2,sort:'created_at_desc'}});assert.equal(newest.total_count,cards.completed.length);assert.deepEqual(newest.items.map(x=>x.id),cards.completed.toReversed().slice(0,2).map(x=>x.id));
 assert.equal((await call(owner,'tracking_directory_get_v1',{org_id:org,center_id:center,card:'unknown',page:{}})).result.error.code,'VALIDATION_FAILED');

 // XREQ-104: the tracked set is work that goes on after it is started. Previews in every state and finished operations are not in it.
 const legacy=await preview('sale_preview_v1',{person_id:studentPerson,product_version_id:small,start_date:f.day(61),end_date:f.day(90)}),early=await apply(legacy);
 await db.query('update core.previews set record=null where id=$1',[legacy.id]);// as stored before previews kept a record
 const everything=(await read()).items,operations=everything.filter(x=>x.kind==='operation');
 const running=[];for(const state of ['pending','running','retry_wait','failed','succeeded']){const {job_id}=await api('report_export_start_v1',{report:'collections_debts',filters:{interval:{starts_at:f.day(-1)+'T00:00:00Z',ends_at:f.day(1)+'T00:00:00Z'},center_ids:[center]},format:'csv'});
  await db.query('update core.outbox_jobs set state=$2 where id=$1',[job_id,state]);await db.query('update core.report_jobs set state=$2 where id=$1',[job_id,state]);running.push(job_id);}
 const notices=(await api('tracking_directory_get_v1',{kind:'notification_dispatch',page:{}})).items.map(x=>x.id);assert.equal(notices.length,1);
 const trackedSet=[...notices,...running];
 const tracked=async(extra={},as)=>read({kind:'tracked',summary_scope:'kind',...extra},as),list=await tracked(),ids=x=>x.items.map(y=>y.id);
 assert.deepEqual(ids(list),trackedSet);assert.equal(list.summary.total,trackedSet.length);assert.deepEqual((await read({kind:'tracked'})).summary,list.summary);
 for(const operation of ['reservation_create_v1','person_create_v1','collection_record_v1','session_create_v1','settings_update_v1']){assert(operations.some(x=>x.operation===operation),operation);assert(!list.items.some(x=>x.operation===operation),operation);}
 assert(everything.some(x=>x.kind==='preview'&&x.state==='current'));assert(everything.some(x=>x.kind==='preview'&&x.state==='expired'));
 for(const id of [sale.operation_id,early.operation_id,failed,retrying,pending,drop.id,offer.id,reset.id,limit.id,legacy.id,move.id,done.operation_id,undone.id,decided.operation_id])assert(!ids(list).includes(id)&&everything.some(x=>x.id===id),id);
 // A row is the same row as in the whole directory, and each card counts the rows it lists.
 assert.deepEqual(list.items.find(x=>x.id===running[4]),(await read({kind:'job'})).items.find(x=>x.id===running[4]));
 for(const card of ['attention','running','retry','completed']){const only=await tracked({card});assert.equal(only.items.length,list.summary.cards[card],card);assert(only.items.length>0,card);assert(only.items.every(x=>trackedSet.includes(x.id)),card);}
 // Search, period and paging narrow the same set.
 for(const query of [offer.id,sale.operation_id,'reservation_create','sale_'])assert.deepEqual(ids(await tracked({query})),[],query);
 const found=await tracked({query:'report_build'});assert.deepEqual(ids(found),running);assert.equal(found.summary.total,5);assert.deepEqual(ids(await tracked({query:notices[0]})),notices);
 const between=list.items.find(x=>x.id===running[0]).created_at,earlier=await tracked({interval:{starts_at:'2000-01-01T00:00:00Z',ends_at:between}});assert.deepEqual(ids(earlier),notices);assert.equal(earlier.summary.total,1);
 const firstPage=await api('tracking_directory_get_v1',{kind:'tracked',page:{limit:3,sort:'created_at_desc'}});assert.equal(firstPage.total_count,trackedSet.length);assert.deepEqual(firstPage.items.map(x=>x.id),trackedSet.toReversed().slice(0,3));
 // The whole directory still returns single writes and both rows of applied work.
 for(const id of [offer.id,legacy.id,sale.operation_id])assert(everything.some(x=>x.id===id));

 // The exported file explains each row and the export itself is on record.
 const worker=await reportWorker(t,await connect(),org),exportFile=body=>auditFile(worker,owner,org,center,body);await db.query("update core.outbox_jobs set state='succeeded' where org_id=$1 and id=any($2)",[org,running]);await db.query("update core.outbox_jobs set state='failed',attempts=3 where id=any($1)",[[failed,retrying,pending]]);
 const exported=await exportFile({interval:{starts_at:f.day(-1)+'T00:00:00Z',ends_at:f.day(2)+'T00:00:00Z'}}),{lines}=exported;
 assert.equal(lines[0],'"Kayıt no","Zaman","Modül","İşlem","İşlemi yapan","Konu türü","Konu no","Konu","Sonuç","İşlem durumu","Kişi","Gerekçe","Kayıt kodu","Değişiklikler","Hata"');
 assert(lines.some(x=>x.includes('"Seans değişikliği"')&&x.includes('Kontenjan: 10 → 7')&&x.includes('Synthetic move')));assert(!/device|location/.test(lines[0]));
 const taken=(await api('audit_list_v1',{page:{limit:200,sort:'created_at_desc'}})).items.find(x=>x.action==='audit_center_export_v1');
 assert.equal(taken.effects.rows_exported,exported.row_count);assert.equal(value({...taken,operation:taken.action},'period_starts_at')[1],f.day(-1)+'T00:00:00Z');assert(!exported.csv.includes(taken.id));
 const line=(await read({kind:'operation'})).items.find(x=>x.id===taken.operation_id);assert.equal(line.operation,'audit_center_export_v1');assert.equal(line.state,'succeeded');assert.equal(line.audit_event_id,taken.id);const finished=(await api('tracking_directory_get_v1',{kind:'audit_export',page:{}})).items[0];assert.deepEqual([finished.id,finished.audit_event_id,finished.state,finished.report_file.exported_rows,finished.report_file.filename],[exported.job_id,taken.id,'succeeded',exported.row_count,`audit-${exported.job_id}.csv`]);assert.deepEqual(taken.tracking_items,[{kind:'audit_export',id:exported.job_id}]);
 const refused=(await call(owner,'student_activate_v1',{org_id:org,center_id:center,person_id:key()},key())).result;assert.equal(refused.ok,false);
 const rejected=await exportFile({outcome:'rejected'});assert.equal(refused.error.code,'NOT_FOUND');assert(rejected.lines.some(x=>x.includes(refused.error.trace_id)&&x.includes('"Reddedildi"')&&x.endsWith('"Kayıt bulunamadı"')));

 // A record without a known name leaves its title out, in the list and in the file, never a table code.
 const gone=(await api('room_save_v1',{name:'Synthetic gone room',capacity:3})).primary_id;await db.query('delete from core.rooms where org_id=$1 and id=$2',[org,gone]);
 const nameless=(await api('audit_list_v1',{page:{limit:200,sort:'created_at_desc'}})).items.find(x=>x.subject.id===gone);assert.equal(nameless.subject.type,'rooms');assert(!('subject_title' in nameless));
 assert((await exportFile({query:gone})).lines.some(x=>x.includes(`"Salon","${gone}","",`)));

 // Staff without finance.read see no money.
 const staff=await authUser('xreq098-preview-staff'),account=await must(staff,'account_get_v1'),helper=(await api('person_create_v1',{display_name:'Synthetic preview staff',contacts:[]})).primary_id;
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,account.id,helper]);await api('role_assign_v1',{person_id:helper,role:'staff',scope:{center_id:center}});
 await db.query("insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,'report.read',true)",[key(),org,center,helper]);
 const limited=(await read({kind:'preview'},staff)).items;assert(limited.some(x=>x.id===move.id));assert(!limited.some(x=>[offer.id,correction.id,reset.id].includes(x.id)));
 for(const item of limited){assert.equal(item.amount,null);assert(!(item.diff?.changes??[]).some(x=>/minor$|bps$|payment_method|currency/.test(x.field)),item.operation);}

 // Staff who do not manage the center follow none of its running work, not even as a count.
 const theirs=(await read({},staff)).items,theirTracked=await tracked({},staff);for(const id of [decided.operation_id,limit.id])assert(theirs.some(x=>x.id===id));
 assert.deepEqual(theirTracked.items.filter(x=>x.kind!=='job'),[]);for(const item of theirTracked.items)assert(theirs.some(x=>x.id===item.id),item.operation);assert.equal(theirTracked.summary.total,theirTracked.items.length);

 // Reception reads a member's negative limit; the member, another member and an instructor do not,
 // not even with a stored report.read choice.
 const told=limited.find(x=>x.id===limit.id);assert.deepEqual([told.state,told.subject_person_display,value(told,'limit_count')[1],told.applied_operation_id],['applied',names[studentPerson],2,decided.operation_id]);
 const recorded=(await api('audit_list_v1',{page:{limit:200,sort:'created_at_desc'}},staff)).items.find(x=>x.operation_id===decided.operation_id);
 assert.equal(recorded.subject_person_display,names[studentPerson]);assert.equal(value({...recorded,operation:recorded.action},'limit_count')[1],2);
 for(const role of ['instructor','student']){
  const user=await authUser('xreq098-limit-'+role),linked=await must(user,'account_get_v1'),other=(await api('person_create_v1',{display_name:'Synthetic limit '+role,contacts:[]})).primary_id;
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,linked.id,other]);
  if(role==='instructor')await api('role_assign_v1',{person_id:other,role,scope:{center_id:center}});else await api('student_activate_v1',{person_id:other});
  await db.query("insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,'report.read',true)",[key(),org,center,other]);
  assert.deepEqual((await read({},user)).items,[],role);
  assert.equal((await call(user,'audit_list_v1',{org_id:org,center_id:center,page:{}})).result.error.code,'FORBIDDEN',role);
 }
 assert(!(await read({},f.student)).items.some(x=>[limit.id,decided.operation_id].includes(x.id)));

 // A new preview command must say what it would change before it can ship.
 const [{body}]=await rows("select prosrc body from pg_proc where oid='private.audit_preview_details(text,uuid,uuid,jsonb,jsonb)'::regprocedure");
 const known=await rows("select name from private.runtime_operations where name like '%\\_preview\\_v1' and private.audit_operation_visibility(name)='shown' and name<>'settings_reset_preview_v1'");assert(known.length>=20);
 for(const {name} of known)assert(body.includes(`'${name}'`),name);
});

test('XREQ-096/098 every record type is named and an unknown one never fails the directory and many settings changes stay cheap',async t=>{
 const {default:fs}=await import('node:fs'),{preparationFixture}=await import('./starter-preparation-fixture.mjs');
 const f=await preparationFixture({schedule:true}),{db,rows,org,center,discipline,person,api,owner}=f;t.after(()=>db.end());
 await db.query("update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F28','F31','F33','F06','F20','F30']) x) where id=$1",[f.plan]);
 const contract=JSON.parse(fs.readFileSync('../../packages/api-contracts/schema/contract.json')),entityTypes=contract.$defs.EntityType.enum,ownTypes=contract.$defs.AuditSubject.properties.type.anyOf[1].enum;
 // The directory decides by the core tables; they are exactly the types the contract lists.
 assert.deepEqual((await rows("select tablename from pg_tables where schemaname='core' order by tablename")).map(x=>x.tablename),[...entityTypes].sort());
 // Every record type an operation names in the database is one the contract lists.
 const named=(await rows("select distinct m[1] t from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join lateral regexp_matches(p.prosrc,'(?:''subject'',|\\msubject:=)''([a-z_]+)''','g') m where n.nspname='private'")).map(x=>x.t);
 assert(named.length>20);assert.deepEqual(named.filter(x=>!entityTypes.includes(x)&&!ownTypes.includes(x)&&x!=='product_version_id'),[]);
 const page=async(body={})=>api('tracking_directory_get_v1',{kind:'operation',...body,page:{limit:200}}),row=async id=>{const found=(await page()).items.find(x=>x.id===id);assert(found,'row '+id);return found;};

 const agreement=(await api('instructor_agreement_publish_v1',{person_id:person,format:'group',discipline_id:discipline,valid:{starts_at:'2030-01-01T00:00:00Z',ends_at:'2031-01-01T00:00:00Z'},terms:{model:'session_fixed',currency:'TRY',room_fee:{kind:'free',order:'before_instructor_share'},components:[{kind:'session_fixed',amount_minor:'20000'}]},reason:'Synthetic agreement'})).primary_id;
 const template=await api('content_catalog_save_v1',{scope_key:'center:'+org+':'+center,code:'instructor.agreement',channel:'document',language:'tr',version:1,source_version:agreement,action:'publish',content:{name:'Synthetic source',language:'tr',template_id:'synthetic',template_version:'1',text:'Synthetic terms\n{{facts}}'}});
 const templated=await row(template.operation_id);
 for(const shown of [templated.result_reference,templated.subject])assert.deepEqual(shown,{type:'content_templates',id:template.primary_id});assert.equal(templated.subject_title,'instructor.agreement');
 const terms={name:'Synthetic draft package',kind:'credits',booking_mode:'flexible',credits:4,price_minor:'400',currency:'TRY',freeze:{enabled:false,extends_validity:false},refund:{method:'credit_ratio'},quota:null,scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:discipline,class_id:null,event_id:null,usage_targets:['lesson']}]};
 const draft=await api('product_publish_v1',{draft:{action:'save'},terms}),drafted=await row(draft.operation_id);
 for(const shown of [drafted.result_reference,drafted.subject])assert.deepEqual(shown,{type:'product_drafts',id:draft.primary_id});
 assert.equal(drafted.subject_title,terms.name);assert.equal(drafted.scope,'center');
 const entry=(await api('audit_list_v1',{page:{limit:200}})).items.find(x=>x.id===drafted.audit_event_id);assert(entry);assert.deepEqual(entry.subject,drafted.subject);assert.equal(entry.subject_title,terms.name);
 // An unpublished name is for the managers who can open the draft, not for staff who read reports.
 const reader=await authUser('draft-report-reader'),readerAccount=await must(reader,'account_get_v1'),readerPerson=(await api('person_create_v1',{display_name:'Synthetic report reader',contacts:[]})).primary_id;
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,readerAccount.id,readerPerson]);
 await api('role_assign_v1',{person_id:readerPerson,role:'staff',scope:{center_id:center}});
 await db.query("insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,'report.read',true)",[key(),org,center,readerPerson]);
 for(const operation of ['tracking_directory_get_v1','audit_list_v1']){
  const {items}=await must(reader,operation,{org_id:org,center_id:center,page:{limit:200}});assert(items.length>0);
  assert(!items.some(x=>x.id===drafted.id||x.id===drafted.audit_event_id));assert(!JSON.stringify(items).includes(terms.name));
 }
 // A draft of an existing package is shown as that package, also when it is saved again or discarded.
 const version=(await api('product_publish_v1',{terms:{...terms,name:'Synthetic live package'}})).primary_id,[{product}]=await rows('select product_id product from core.product_versions where id=$1',[version]);
 const second=await api('product_publish_v1',{product_id:product,draft:{action:'save'},terms}),again=await api('product_publish_v1',{product_id:product,draft:{action:'save',id:second.primary_id,expected_version:1},terms});
 const discarded=await api('product_publish_v1',{draft:{action:'discard',id:second.primary_id,expected_version:2},terms});
 for(const {operation_id} of [second,again,discarded]){const shown=await row(operation_id);assert.deepEqual(shown.result_reference,{type:'product_drafts',id:second.primary_id});assert.deepEqual(shown.subject,{type:'products',id:product});assert.equal(shown.subject_title,'Synthetic live package');assert.equal(shown.subject_deleted,false);assert.deepEqual(shown.diff.changes,[{field:'publication',old_value:null,new_value:'draft'}]);}
 // A discarded draft without a package stays listed as a removed record.
 await api('product_publish_v1',{draft:{action:'discard',id:draft.primary_id,expected_version:1},terms});
 const removed=await row(draft.operation_id);assert.deepEqual(removed.subject,drafted.subject);assert.equal(removed.subject_deleted,true);

 // Every type is stored once without an audit record, so the row can only show the stored type.
 const [{account,manager}]=await rows('select l.account_id account,l.person_id manager from core.account_links l join core.accounts a on a.id=l.account_id where l.org_id=$1 and a.auth_user_id=$2',[org,owner.id]);
 const outside=[...ownTypes,'settlement_requests','instructor_offers','synthetic_unknown_type'],stored=new Map();
 for(const type of [...entityTypes,...outside]){
  const id=key(),target=key();stored.set(id,{type,target});
  await db.query("insert into core.operation_receipts(id,org_id,actor_account_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at,business_reference) values($1,$2,$3,$4,'person_create_v1',$5,'synthetic','succeeded',now()+interval '1 day',$6)",[id,org,account,owner.id,key(),target]);
  await db.query("insert into private.p06_contexts(receipt_id,org_id,account_id,operation,request,subject) values($1,$2,$3,'person_create_v1',$4,$5)",[id,org,account,{org_id:org,center_id:center},type]);
 }
 const listed=(await page()).items.filter(x=>stored.has(x.id));assert.equal(listed.length,stored.size);
 for(const item of listed){
  const {type,target}=stored.get(item.id),known=entityTypes.includes(type)||ownTypes.includes(type),reference={type,id:target};
  assert.deepEqual(item.result_reference,known?reference:null,type);assert.deepEqual(item.subject,known?reference:null,type);
 }

 // A center that changed its settings hundreds of times still reads far below the eight second limit.
 const settingsRows=async()=>[(await page({query:'settings_update'})).total_count,(await api('audit_list_v1',{query:'settings_update',page:{limit:1}})).total_count],before=await settingsRows();
 const changes=1500;
 await db.query(`with made as materialized (select ids.id,ids.event_id,ids.history_id,(ids.n-1)::int n from unnest($5::uuid[],$7::uuid[],$8::uuid[]) with ordinality ids(id,event_id,history_id,n)),
  receipts as (insert into core.operation_receipts(id,org_id,actor_account_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at,business_reference) select id,$1,$2,$3,'settings_update_v1',id::text,'synthetic','succeeded',now()+interval '1 day',$2 from made),
  contexts as (insert into private.p06_contexts(receipt_id,org_id,account_id,operation,request,subject) select id,$1,$2,'settings_update_v1',jsonb_build_object('scope','center','org_id',$1::uuid,'center_id',$6::uuid),'accounts' from made),
  events as (insert into core.audit_events(id,org_id,actor_person_id,operation_id,action,subject_table,subject_id,diff) select event_id,$1,$4,id,'settings_update_v1','accounts',$2,'{}' from made)
  insert into private.frontend_settings_history(id,scope_key,actor_account_id,before_values,after_values,reason,operation_id) select history_id,'center:'||$1::uuid||':'||$6::uuid,$2,'{}',case when n>0 then '{"program_duration_minutes":50}' else '{}' end::jsonb,'synthetic',id from made`,[org,account,owner.id,manager,Array.from({length:changes},key),center,Array.from({length:changes},key),Array.from({length:changes},key)]);
 const reads=await Promise.all([page({query:'settings_update'}),page(),api('audit_list_v1',{query:'settings_update',page:{limit:200}})]);
 assert.deepEqual([reads[0].total_count,reads[2].total_count],before.map(n=>n+changes));
 // A change that touched nothing names no section; every other row names the one it changed.
 let cursor;const sections=[];do{const next=await api('tracking_directory_get_v1',{kind:'operation',query:'settings_update',page:{limit:200,...(cursor?{cursor}:{})}});sections.push(...next.items.map(x=>x.settings_sections.length));cursor=next.next_cursor;}while(cursor);
 assert.equal(sections.filter(n=>n===0).length,1);assert.equal(sections.filter(n=>n===1).length,before[0]+changes-1);
 await db.query('begin');
 try{
  await db.query("select set_config('request.jwt.claim.role','service_role',true)");await db.query("set local statement_timeout='2s'");
  const [{r}]=await rows("select api_v1.tracking_directory_get_v1($1,$2,$3,$4,'{}') r",[{client_api_version:1,request_id:key(),org_id:org,center_id:center,page:{limit:200}},owner.id,owner.session_id,Array.from({length:64},key)]);
  assert.equal(r.ok,true,JSON.stringify(r.error));
 }finally{await db.query('rollback');}
});
test('XREQ-100 the audit list reads names and details for the returned page only and still answers with the same rows, order and count',async t=>{
 const {lifecycleFixture}=await import('./crm-lifecycle-fixture.mjs');const f=await lifecycleFixture(t),{db,org,center,api,person}=f;
 for(let i=0;i<6;i++)await person('Synthetic page member '+i);
 const read=(page,extra={})=>api('audit_list_v1',{...extra,page}),all=await read({limit:200});
 assert(all.items.length>8);assert.equal(all.total_count,all.items.length);assert.equal(all.next_cursor,null);
 for(const extra of [{},{query:'Synthetic page member'}])for(const sort of ['created_at_asc','created_at_desc']){
  const whole=await read({limit:200,sort},extra),seen=[];let cursor;
  do{const page=await read({limit:3,sort,...(cursor?{cursor}:{})},extra);assert.equal(page.total_count,whole.total_count);seen.push(...page.items);cursor=page.next_cursor;}while(cursor);
  assert(seen.length>=6);assert.deepEqual(seen,whole.items);
  if(!extra.query)assert.deepEqual(sort==='created_at_asc'?seen:[...seen].reverse(),all.items);
 }
 const {id:actor}=(await db.query('select owner_person_id id from core.organizations where id=$1',[org])).rows[0];
 const cost=async body=>{
  await db.query('begin');try{
   await db.query("select set_config('request.jwt.claim.role','service_role',true)");await db.query("set local track_functions='all'");
   // Counters of an earlier transaction can still be pending in this session.
   const counted=async()=>Object.fromEntries((await db.query("select funcname,calls::int from pg_stat_xact_user_functions where schemaname='private' and funcname in ('audit_subject_label','audit_event_details','audit_detail_changes','audit_subject_context','audit_actor_state')")).rows.map(r=>[r.funcname,r.calls]));
   const before=await counted(),total=Number((await db.query('select private.audit_discovery($1,$2,$3,$4,null) value',[body,org,center,actor])).rows[0].value.total_count);
   const calls=Object.fromEntries(Object.entries(await counted()).map(([name,n])=>[name,n-(before[name]??0)]));
   return{total,calls};
  }finally{await db.query('rollback');}
 };
 const first=await cost({page:{limit:2}});assert.equal(first.total,all.total_count);assert.deepEqual(Object.keys(first.calls).sort(),['audit_actor_state','audit_detail_changes','audit_event_details','audit_subject_context','audit_subject_label']);
 for(const [name,calls] of Object.entries(first.calls))assert(calls<=2,name+' ran '+calls+' times for a page of two');
 const held=await read({limit:2});await person('Synthetic page late member');
 assert.equal((await call(f.owner,'audit_list_v1',{org_id:org,center_id:center,page:{limit:2,cursor:held.next_cursor}})).result.error.code,'VERSION_CONFLICT');
 const later=await cost({page:{limit:2}});assert(later.total>first.total);for(const [name,calls] of Object.entries(later.calls))assert(calls<=2,name+' ran '+calls+' times after the list grew');
});

test('XREQ-102 an import and an export are one audit row each and the row tells how the job ended',async t=>{
 const {createHash}=await import('node:crypto'),{context}=await import('./api-client.mjs');
 const f=await preparationFixture({roomOnly:true}),{db,org,center,api}=f,worker=await reportWorker(t,db,org);
 await db.query("update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F28','F31','F33','F06','F19','F16']) x) where id=$1",[f.plan]);
 await db.query("insert into private.p06_configuration values($1,2097152,5000,16777216) on conflict do nothing",[org]);
 await db.query("insert into private.p05_upload_configuration values($1,1024,array['text/plain']) on conflict do nothing",[org]);
 const audit=async(extra={})=>(await api('audit_list_v1',{...extra,page:{limit:200}})).items,put=async(file,body,type)=>{
  const sent=await fetch(new URL(file.upload_url,context().env.API_URL),{method:'PUT',headers:{apikey:context().env.ANON_KEY,'content-type':type},body});assert.equal(sent.ok,true);
  await api('file_upload_complete_v1',{file_id:file.file_id,checksum:createHash('sha256').update(body).digest('hex')});
 };
 const mapping={columns:['source_key','display_name','email'].map(x=>({source_column:x,target:x}))};
 const prepared=async(rows,name)=>{
  const csv='source_key,display_name,email\r\n'+rows.join('\r\n')+'\r\n',file=await api('import_upload_prepare_v1',{filename:name+'.csv',mime:'text/csv',bytes:Buffer.byteLength(csv),checksum:createHash('sha256').update(csv).digest('hex')});
  await put(file,csv,'text/csv');const {job_id}=await api('import_preview_v1',{file_id:file.file_id,mapping,source_namespace:'xreq102-'+name});await worker.drain();
  const preview=await api('preview_get_v1',{preview_id:(await api('job_status_get_v1',{job_id})).result_reference.id});return {file,job_id,apply:()=>api('import_apply_v1',{preview:{id:preview.id,token:preview.token}})};
 };
 const before=(await audit()).length,added=async()=>(await audit()).slice(before);
 // Nothing is imported until the preview is applied.
 const mixed=await prepared(['a,Synthetic good,good@example.invalid','b,Synthetic bad,no-address'],'mixed');assert.deepEqual(await added(),[]);
 await mixed.apply();let row=await added();
 assert.deepEqual(row.map(x=>[x.action,x.subject.id,x.job_result,x.effects,x.contains_personal_data]),[['import_apply_v1',mixed.job_id,null,null,null]]);
 await worker.drain();row=await added();
 assert.deepEqual(row.map(x=>[x.action,x.subject.id,x.job_result,x.effects.rows_applied,x.effects.rows_skipped,x.effects.rows_failed]),[['import_apply_v1',mixed.job_id,'partial',1,1,0]]);
 const clean=await prepared(['c,Synthetic whole,whole@example.invalid'],'clean');await clean.apply();await worker.drain();
 assert.deepEqual((await added()).map(x=>[x.subject.id,x.job_result]),[[mixed.job_id,'partial'],[clean.job_id,'complete']]);
 const stopped=await prepared(['d,Synthetic stopped,stopped@example.invalid'],'stopped');await stopped.apply();
 await db.query("update core.import_jobs set state='failed' where id=$1",[stopped.job_id]);await db.query("update core.outbox_jobs set state='failed' where id=$1",[stopped.job_id]);
 const failed=(await added()).at(-1);assert.deepEqual([failed.subject.id,failed.job_result,failed.effects.rows_applied],[stopped.job_id,'not_applied',0]);
 assert.equal((await audit()).length,before+3);
 // The stored records are untouched.
 const kept=(await db.query("select action,count(*)::int n from core.audit_events where org_id=$1 and action in ('import_upload_prepare_v1','file_upload_complete_v1','import_rows_process_v1') group by 1",[org])).rows;assert.equal(kept.length,3);assert(kept.every(x=>x.n>=3));

 // XREQ-103: an upload alone changes nothing; only a publication is listed.
 const contents='Synthetic document',document=await api('document_upload_prepare_v1',{name:'Synthetic document',mime:'text/plain',bytes:Buffer.byteLength(contents)});await put(document,contents,'text/plain');
 assert.deepEqual((await added()).slice(3).map(x=>x.action),[]);
 const publication={file_id:document.file_id,version_label:'one',scope:{kind:'center',center_id:center},requirements:[{gate:'sale',scope:{center_ids:[center]},renewed_acceptance:true}]};
 const published=await api('document_version_publish_v1',publication);
 assert.deepEqual((await added()).slice(3).map(x=>[x.action,x.operation_id]),[['document_version_publish_v1',published.operation_id]]);
 // One applied import is one row and one count in the tracked list: its job.
 const work=(await api('tracking_directory_get_v1',{kind:'tracked',page:{limit:200}}));
 assert.deepEqual(work.items.map(x=>[x.kind,x.id]).sort(),[mixed,clean,stopped].map(x=>['job',x.job_id]).sort());assert.equal(work.summary.cards.completed,2);
 for(const card of ['attention','running','retry','completed'])assert.equal((await api('tracking_directory_get_v1',{kind:'tracked',card,page:{limit:200}})).items.length,work.summary.cards[card],card);

 await api('collection_record_v1',{person_id:(await api('person_create_v1',{display_name:'Synthetic payer',contacts:[]})).primary_id,amount_minor:'300',currency:'TRY',occurred_at:new Date().toISOString(),payment:{method:'cash'}});
 const interval={starts_at:f.day(-30)+'T00:00:00Z',ends_at:f.day(1)+'T00:00:00Z'},start=(report,filters={},extra={})=>api('report_export_start_v1',{report,filters:{interval,center_ids:[center],...filters},format:'csv',...extra});
 const exported=await start('collections_debts'),listed=async id=>(await audit()).filter(x=>x.subject.id===id).map(x=>[x.action,x.job_result,x.contains_personal_data]);
 assert.deepEqual(await listed(exported.job_id),[['report_export_start_v1',null,true]]);
 await worker.drain();assert.deepEqual(await listed(exported.job_id),[['report_export_start_v1','complete',true]]);
 const broken=await start('earnings');await db.query("update core.report_jobs set state='failed' where id=$1",[broken.job_id]);await db.query("update core.outbox_jobs set state='failed' where id=$1",[broken.job_id]);
 assert.deepEqual(await listed(broken.job_id),[['report_export_start_v1','failed',true]]);
 for(const [report,filters,extra,personal] of [['collections_debts',{},{group_by:'center'},false],['collections_debts',{},{columns:['currency','amount_minor']},false],['collections_debts',{detail:'debtors',currency:'TRY'},{},true],
  ['sales',{breakdown:'person'},{columns:['group_key','amount_minor']},true],['sales',{breakdown:'product'},{},false],['sales',{detail:'weekly_sales',currency:'TRY'},{},false],['collection_breakdown',{breakdown:'person'},{},true],['collection_breakdown',{breakdown:'product'},{},false],
  ['session_metrics',{},{},false],['session_metrics',{detail:'instructors',currency:'TRY'},{},true],['session_metrics',{detail:'attendance'},{},false],['occupancy',{},{},false],['crm_conversion',{},{},false],['resource_usage',{},{columns:['group_key','count']},true],['instructor_balances',{},{},true],['renewal',{},{},true]]){
  const {job_id}=await start(report,filters,extra);assert.deepEqual(await listed(job_id),[['report_export_start_v1',null,personal]],report+JSON.stringify([filters,extra]));
 }
 await worker.drain();
 // The answer matches the files: a file told to be impersonal never names a person column.
 const files=(await db.query("select c.request,convert_from(x.body,'UTF8') body from private.p06_jobs c join private.p06_export_files x on x.job_id=c.job_id where c.org_id=$1",[org])).rows;assert(files.length>=10);assert(files.some(x=>x.body.trim().split('\r\n').length>1));
 for(const {request,body} of files){
  const [{personal}]=(await db.query('select private.report_export_personal($1) personal',[request])).rows,lines=body.trim().split('\r\n').map(x=>x.split(',')),people=lines[0].map((name,n)=>/person_id|display_name|subscriber_number/.test(name)?n:-1).filter(n=>n>=0);
  if(!personal)assert(lines.slice(1).every(x=>people.every(n=>!x[n]||x[n]==='""')),JSON.stringify(request));
 }
 await api('audit_center_export_v1',{});let taken=(await audit()).at(-1);assert.deepEqual([taken.action,taken.contains_personal_data,taken.job_result],['audit_center_export_v1',true,null]);
 await worker.drain();taken=(await audit()).at(-1);assert.deepEqual([taken.job_result,taken.tracking_items[0].kind],['complete','audit_export']);
 for(const item of (await audit()).filter(x=>!/^(import_apply|report_export_start|audit_center_export)_v1$/.test(x.action)))assert.deepEqual([item.job_result,item.contains_personal_data],[null,null],item.action);
 const refused=(await call(f.owner,'student_activate_v1',{org_id:org,center_id:center,person_id:key()},key())).result;assert.equal(refused.ok,false);
 const attempt=(await audit({outcome:'rejected'})).find(x=>x.id===refused.error.trace_id);assert.deepEqual([attempt.job_result,attempt.contains_personal_data],[null,null]);
});

test('XREQ-102 applied corrections leave the tracked list, account changes and rows of deleted subjects stay in the audit list',async t=>{
 const f=await preparationFixture({schedule:true,studentUser:true,studentMembership:true}),{db,rows,org,center,discipline,studentPerson,api,owner,student}=f;t.after(()=>db.end());
 await db.query("update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F28','F31','F33','F06','F19','F20','F16','F17','F21']) x) where id=$1",[f.plan]);
 await db.query('insert into private.p06_configuration values($1,2097152,5000,16777216) on conflict do nothing',[org]);
 const tracked=async(extra={})=>{const page=await api('tracking_directory_get_v1',{kind:'tracked',...extra,page:{limit:200}});assert.equal(page.next_cursor,null);assert.equal(page.total_count,page.items.length);return page;};
 const audit=async(as=owner,extra={},at=center)=>{const out=await must(as,'audit_list_v1',{org_id:org,center_id:at,...extra,page:{limit:200}});assert.equal(out.total_count,out.items.length);return out.items;};
 const counted=async()=>{const list=await tracked();for(const card of ['attention','running','retry','completed'])assert.equal((await tracked({card})).items.length,list.summary.cards[card],card);assert.equal(list.summary.total,list.items.length);return list.items;};
 const preview=async(op,body)=>{const out=await api(op,body);return out.preview??out;},apply=(op,p)=>api(op,{preview:{id:p.id,token:p.token}});
 const terms={name:'Synthetic four lessons',kind:'credits',booking_mode:'flexible',credits:4,price_minor:'400',currency:'TRY',freeze:{enabled:true,extends_validity:true,max_days:30},refund:{method:'credit_ratio'},quota:null,scopes:[{scope_kind:'center_discipline',center_id:center,discipline_id:discipline,usage_targets:['lesson']}]};
 const product=await api('product_publish_v1',{terms}),offer=await preview('sale_preview_v1',{person_id:studentPerson,product_version_id:product.primary_id,start_date:f.day(0),end_date:f.day(60)}),sale=await apply('sale_apply_v1',offer);

 // XREQ-104: neither a waiting, a lapsed nor an applied correction is work that goes on; the audit list keeps what was applied.
 const at=()=>new Date().toISOString(),none=async()=>assert.deepEqual((await counted()).map(x=>x.id),[]);await none();
 const freeze=await preview('freeze_preview_v1',{sale_id:sale.primary_id,dates:{start_date:f.day(10),end_date:f.day(17)},reason:'Synthetic freeze'});await none();
 const frozen=await apply('freeze_apply_v1',freeze);await none();
 const lapsing=await preview('freeze_end_preview_v1',{freeze_id:frozen.primary_id,end_date:f.day(12),reason:'Synthetic early end'});
 await db.query("update core.previews set record=jsonb_set(record,'{expires_at}',to_jsonb(now()-interval '1 minute')) where id=$1",[lapsing.id]);await db.query("update private.p06_previews set expires_at=now()-interval '1 minute' where preview_id=$1",[lapsing.id]);await none();
 const ended=await apply('freeze_end_apply_v1',await preview('freeze_end_preview_v1',{freeze_id:frozen.primary_id,end_date:f.day(12),reason:'Synthetic early end'}));
 const paid=await api('collection_record_v1',{person_id:studentPerson,amount_minor:'300',currency:'TRY',occurred_at:at(),payment:{method:'cash'}});
 const lowered=await apply('collection_correct_apply_v1',await preview('collection_correct_preview_v1',{cash_movement_id:paid.primary_id,correction:{direction:'decrease',amount_minor:'100',currency:'TRY',occurred_at:at()},reason:'Synthetic correction'}));
 const other=await api('collection_record_v1',{person_id:studentPerson,amount_minor:'500',currency:'TRY',occurred_at:at(),payment:{method:'cash'}});
 const drop=await preview('collection_correct_preview_v1',{cash_movement_id:other.primary_id,action:'cancel',occurred_at:at(),reason:'Synthetic cancel'}),dropped=await apply('collection_correct_apply_v1',drop);
 const refund=await apply('sale_refund_apply_v1',await preview('sale_refund_preview_v1',{sale_id:sale.primary_id,reason:'Synthetic refund'}));await none();
 const written=Object.fromEntries((await audit()).map(x=>[x.operation_id,x]));
 for(const [done,action,reason] of [[frozen,'freeze_apply_v1','Synthetic freeze'],[ended,'freeze_end_apply_v1','Synthetic early end'],[lowered,'collection_correct_apply_v1','Synthetic correction'],[dropped,'collection_correct_apply_v1','Synthetic cancel'],[refund,'sale_refund_apply_v1','Synthetic refund']]){
  const row=written[done.operation_id];assert.deepEqual([row.action,row.reason,row.tracking_items,row.notification_dispatch,row.automation_run],[action,reason,[],null,null],action);assert(row.diff.changes.length>0,action);
 }
 for(const query of [freeze.id,frozen.operation_id,sale.operation_id,product.operation_id])assert.deepEqual((await tracked({query})).items,[]);
 // The other kinds still return the finished work.
 const whole=(await api('tracking_directory_get_v1',{page:{limit:200}})).items;for(const id of [freeze.id,frozen.operation_id,drop.id,dropped.operation_id])assert(whole.some(x=>x.id===id));

 // Calendar links and the member's own name, read by the manager of the member's center only.
 const user=async slug=>{const account=await authUser(slug),{id}=await must(account,'account_get_v1'),person_id=(await api('person_create_v1',{display_name:'Synthetic '+slug,contacts:[]})).primary_id;
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,id,person_id]);return {...account,person_id};};
 const manager=await user('xreq102-manager'),neighbour=await user('xreq102-neighbour');await api('center_manager_assign_v1',{person_id:manager.person_id});
 const elsewhere=(await must(owner,'center_create_v1',{org_id:org,name:'Synthetic neighbour',timezone:'UTC'},key())).primary_id;await must(owner,'center_manager_assign_v1',{org_id:org,center_id:elsewhere,person_id:neighbour.person_id},key());
 const link=await must(student,'calendar_link_create_v1',{organization_scope:{org_id:org},kinds:['lessons']},key()),turned=await must(student,'calendar_link_rotate_v1',{organization_scope:{org_id:org},link_id:link.link.id,expected_version:link.link.version},key());
 await must(student,'calendar_link_revoke_v1',{link_id:link.link.id,expected_version:turned.link.version},key());
 const studio=await must(owner,'calendar_link_create_v1',{organization_scope:{org_id:org,center_id:center},kinds:['studio_program']},key());
 const version=async()=>(await must(student,'management_state_get_v1',{operation:'account_profile_update_v1',selector:{operation:'account_profile_update_v1',key:{}},page:{}})).items[0].versions[0].version;
 const rename=async body=>must(student,'account_profile_update_v1',{expected_version:await version(),...body},key());
 await rename({display_name:'Synthetic first name'});await rename({display_name:'Synthetic second name'});
 const account=(await must(student,'account_get_v1')).id;
 // A phone or photo change is not a name change.
 await db.query(`insert into private.p07_account_events(id,account_id,operation_id,created_at,diff) select $1,e.account_id,q.id,clock_timestamp(),jsonb_build_object('before',e.diff->'after','after',(e.diff->'after')||'{"unverified_phone":"+15550001234"}') from private.p07_account_events e
  cross join lateral (select o.id from core.operation_receipts o where o.actor_account_id=e.account_id and o.operation='calendar_link_create_v1' limit 1) q where e.account_id=$2 order by e.created_at desc limit 1`,[key(),account]);
 const accountRow=x=>/^(calendar_link_|account_profile_)/.test(x.action),seen=(await audit(manager)).filter(accountRow);
 assert.deepEqual(seen.map(x=>x.action),['calendar_link_create_v1','calendar_link_rotate_v1','calendar_link_revoke_v1','calendar_link_create_v1','account_profile_update_v1','account_profile_update_v1']);
 const [created,,revoked,program,,renamed]=seen;
 assert.deepEqual([created.subject,created.module,created.result,created.operation_id,created.actor_session,created.scope],[{type:'people',id:studentPerson},'M02','recorded',null,null,'center']);assert.equal(created.subject_person_display,created.actor_display);
 assert.deepEqual(revoked.diff,{changes:[{field:'state',old_value:'active',new_value:'revoked'}]});assert.equal(program.subject.id,f.person);
 assert.deepEqual(renamed.diff,{changes:[{field:'display_name',old_value:'Synthetic first name',new_value:'Synthetic second name'}]});
 const told=JSON.stringify(seen);for(const secret of [link,turned,studio].flatMap(x=>[x.subscription_url,new URL(x.subscription_url).pathname.split('/').at(-1).replace('.ics',''),x.link.id]).concat(account,'+15550001234'))assert(!told.includes(secret));
 assert.deepEqual((await audit(neighbour,{},elsewhere)).filter(accountRow),[]);assert.deepEqual((await audit(owner)).filter(accountRow),seen);
 // The new rows follow the same search, period, module, order, page and file rules.
 assert.deepEqual((await audit(manager,{query:'calendar_link_revoke'})).map(x=>x.id),[revoked.id]);assert.deepEqual((await audit(manager,{query:revoked.record_code})).map(x=>x.id),[revoked.id]);
 assert.deepEqual((await audit(manager,{module:'X'})).filter(accountRow),[]);assert.deepEqual((await audit(manager,{module:'M02'})).filter(accountRow),seen);
 assert.deepEqual((await audit(manager,{interval:{starts_at:'2020-01-01T00:00:00Z',ends_at:'2020-01-02T00:00:00Z'}})),[]);assert.deepEqual((await audit(manager,{outcome:'rejected'})).filter(accountRow),[]);
 const paged=[];let cursor;do{const page=await api('audit_list_v1',{page:{limit:7,sort:'created_at_desc',...(cursor?{cursor}:{})}},manager);paged.push(...page.items);cursor=page.next_cursor;}while(cursor);assert.deepEqual(paged.toReversed(),await audit(manager));
 const file=(await auditFile(await reportWorker(t,await connect(),org),owner,org,center,{query:'account_profile_update_v1'})).csv;assert(file.includes('Ad soyad: Synthetic first name → Synthetic second name'));assert(!file.includes(account));
 assert(!(await api('tracking_directory_get_v1',{page:{limit:200}})).items.some(accountRow));
 // XREQ-104: a name taken while linked stays on record after the link ends; a later one is no longer this organization's.
 await db.query("update core.account_links set state='revoked' where org_id=$1 and account_id=$2",[org,account]);await rename({display_name:'Synthetic private name'});
 const kept=(await audit(manager)).filter(accountRow);assert.deepEqual(kept.map(x=>x.id),seen.map(x=>x.id));assert.deepEqual(kept.at(-1).diff,renamed.diff);assert(!JSON.stringify(kept).includes('private name'));

 // The center of a command outlives its request copy; without a known center only organization readers see the row.
 const gone=await api('room_save_v1',{name:'Synthetic gone room',capacity:3});await db.query('delete from core.rooms where org_id=$1 and id=$2',[org,gone.primary_id]);
 const find=async(as,where)=>(await audit(as,{},where)).find(x=>x.operation_id===gone.operation_id),shown=x=>x&&[x.scope,x.subject_deleted];
 await db.query('delete from private.p06_contexts where receipt_id=$1',[gone.operation_id]);
 assert.deepEqual(shown(await find(manager)),['center',true]);assert.deepEqual(shown(await find(owner)),['center',true]);assert.equal(await find(owner,elsewhere),undefined);assert.equal(await find(neighbour,elsewhere),undefined);
 await db.query('delete from private.operation_centers where receipt_id=$1',[gone.operation_id]);
 assert.equal(await find(manager),undefined);assert.equal(await find(neighbour,elsewhere),undefined);assert.deepEqual(shown(await find(owner)),['organization',true]);
 assert(!(await api('tracking_directory_get_v1',{query:gone.operation_id,page:{}})).items.some(x=>x.scope==='organization'));
});

test('XREQ-103 a manager lists the sign-ins and security events of the center’s people and nobody else does',async t=>{
 const {context}=await import('./api-client.mjs'),{lifecycleFixture}=await import('./crm-lifecycle-fixture.mjs');
 const f=await lifecycleFixture(t),{db,org,center,api,person,owner}=f,{env}=context();
 await db.query("update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F28','F31','F33','F06','F19']) x) where id=$1",[f.plan]);
 await db.query('insert into private.p06_configuration values($1,2097152,5000,16777216) on conflict do nothing',[org]);
 const login=async user=>{
  const r=await fetch(env.API_URL+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:env.ANON_KEY,'content-type':'application/json','user-agent':'Synthetic Browser/1'},body:JSON.stringify({email:user.email,password:user.password})});assert(r.ok);
  const value=await r.json();return {...user,jwt:value.access_token,session_id:JSON.parse(Buffer.from(value.access_token.split('.')[1],'base64url')).session_id};
 };
 const user=async slug=>{
  const account=await authUser(slug),{id}=await must(account,'account_get_v1'),person_id=await person(slug);
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',clock_timestamp())",[key(),org,id,person_id]);
  return {...account,account_id:id,person_id};
 };
 const [manager,staff,member,neighbour,orgManager]=[await user('xreq103-manager'),await user('xreq103-staff'),await user('xreq103-member'),await user('xreq103-other'),await user('xreq103-org')];
 await api('center_manager_assign_v1',{person_id:manager.person_id});await must(owner,'org_manager_assign_v1',{org_id:org,person_id:orgManager.person_id},key());
 const job=await api('role_assign_v1',{person_id:staff.person_id,role:'staff',scope:{center_id:center}});await api('student_activate_v1',{person_id:member.person_id});
 const other=(await must(owner,'center_create_v1',{org_id:org,name:'Synthetic neighbour center',timezone:'UTC'},key())).primary_id;await api('center_manager_assign_v1',{center_id:other,person_id:neighbour.person_id});
 const read=async(as,extra={},at=center)=>{const out=await must(as,'audit_list_v1',{org_id:org,center_id:at,...extra,page:{limit:200}});assert.equal(out.total_count,out.items.length);return out.items;};
 const events=(as,extra={},at)=>read(as,{module:'SECURITY',...extra},at),of=(items,who)=>items.filter(x=>x.subject.id===who.person_id);

 // The session a person had before being linked is not this organization's business.
 assert.deepEqual(await events(manager),[]);
 const visit=await login(staff),started=(await db.query('select created_at,to_jsonb(created_at) exact from auth.sessions where id=$1',[visit.session_id])).rows[0];
 await db.query("select set_config('request.jwt.claim.role','service_role',false)");
 const placed=(await db.query("select private.account_session_location_record('{}',$1,$2,$3,$4) v",[staff.id,visit.session_id,Array.from({length:8},key),{session_location:{country:'TR',city:'Synthetic City',asn:64500,provider:'Synthetic ISP'}}])).rows[0].v;assert.equal(placed.ok,true);
 await must(staff,'account_session_label_v1',{session_id:visit.session_id,expected_version:0,label:'Private laptop name'},key());
 let [entry]=of(await events(manager),staff);
 assert.deepEqual([entry.action,entry.module,entry.scope,entry.result,entry.actor_display,entry.actor_state,entry.subject_person_display],['signed_in','SECURITY','center','recorded','xreq103-staff','active','xreq103-staff']);
 assert.equal(Date.parse(entry.created_at),started.created_at.getTime());assert.equal(entry.created_at,started.exact);assert.deepEqual(entry.subject,{type:'people',id:staff.person_id});
 assert.deepEqual(entry.actor_session,{device:'Synthetic Browser/1',label:null,started_at:entry.created_at,active:true,location:{country:'TR',city:'Synthetic City',asn:64500,provider:'Synthetic ISP',country_changed:false}});
 for(const field of ['diff','amount','effects','operation_id','reason','job_result','affected_session_count'])assert.equal(entry[field],null,field);

 // The sign-in outlives its session, and the session's own events keep its device.
 await must(staff,'account_sessions_revoke_v1',{mode:'selected',session_id:visit.session_id},key());
 assert.equal((await db.query('select count(*)::int n from auth.sessions where id=$1',[visit.session_id])).rows[0].n,0);
 const own=(await must(staff,'account_security_history_get_v1')).items,shown=of(await events(manager),staff);
 assert.deepEqual(shown.map(x=>[x.action,x.affected_session_count,x.actor_session.active]),[['signed_in',null,false],['session_labelled',null,false],['session_revoked',1,false]]);
 assert.deepEqual(shown.slice(1).map(x=>[x.id,x.created_at]),own.toReversed().map(x=>[x.id,x.at]));assert.equal(shown[0].id,entry.id);
 for(const x of shown){assert.equal(x.actor_session.device,'Synthetic Browser/1');assert.equal(x.actor_session.location.city,'Synthetic City');}
 const again=await login(member);await db.query("insert into private.account_security_events(id,account_id,action,affected_count) select $1,$2,'email_changed',1",[key(),member.account_id]);
 assert.deepEqual(of(await events(manager),member).map(x=>[x.action,x.actor_session?.device??null]),[['signed_in','Synthetic Browser/1'],['email_changed',null]]);
 const text=JSON.stringify(await events(manager));for(const secret of [visit.session_id,again.session_id,staff.email,member.email,'Private laptop name',staff.account_id,'"ip"','127.0.0.1'])assert(!text.includes(secret),secret);

 // Who reads whom: the center's managers, organization readers everyone, others only themselves.
 await login(orgManager);await login(neighbour);await login(manager);
 const names=items=>[...new Set(items.map(x=>x.subject_person_display))].sort();
 assert.deepEqual(names(await events(manager)),['xreq103-manager','xreq103-member','xreq103-staff']);
 for(const reader of [owner,orgManager]){const seen=await events(reader);for(const name of ['manager','member','staff','other','org'])assert(names(seen).includes('xreq103-'+name),name);assert.equal(of(seen,neighbour)[0].scope,'organization');}
 assert.deepEqual(names(await events(neighbour,{},other)),['xreq103-other']);
 for(const outsider of [member,staff,neighbour])assert.equal((await call(outsider,'audit_list_v1',{org_id:org,center_id:center,page:{}})).result.error.code,'FORBIDDEN');
 await db.query("insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,'report.read',true)",[key(),org,center,staff.person_id]);
 assert.deepEqual(names(await events(staff)),['xreq103-staff']);
 // Each event is one row, in the unfiltered list too; search, period, paging and the file work as for every other row.
 const whole=await read(manager),all=await events(manager);assert.equal(new Set(whole.map(x=>x.id)).size,whole.length);assert.deepEqual(whole.filter(x=>x.module==='SECURITY'),all);
 assert.deepEqual((await events(manager,{query:'xreq103-staff'})).map(x=>x.id),of(all,staff).map(x=>x.id));
 assert.deepEqual((await read(manager,{query:'giriş',query_actions:['signed_in']})).map(x=>x.id),all.filter(x=>x.action==='signed_in').map(x=>x.id));
 assert.deepEqual((await events(manager,{interval:{starts_at:entry.created_at,ends_at:shown[1].created_at}})).map(x=>x.id),[entry.id]);
 assert.equal((await read(manager,{module:'M02'})).some(x=>x.module==='SECURITY'),false);assert.deepEqual(await events(manager,{outcome:'rejected'}),[]);
 const paged=[];let cursor;do{const page=await must(manager,'audit_list_v1',{org_id:org,center_id:center,module:'SECURITY',page:{limit:2,...(cursor?{cursor}:{})}});paged.push(...page.items);cursor=page.next_cursor;}while(cursor);assert.deepEqual(paged,all);
 const file=await auditFile(await reportWorker(t,await connect(),org),manager,org,center,{module:'SECURITY'});assert.equal(file.row_count,all.length);assert(file.csv.includes('"Güvenlik","Giriş","xreq103-staff"'));assert(!/Synthetic (Browser|City)/.test(file.csv));

 // A role alone places a person's own records in the center.
 const created=items=>items.filter(x=>x.action==='person_create_v1').map(x=>[x.subject.id,x.scope]);
 for(const reader of [manager,owner])assert(created(await read(reader)).some(([id,scope])=>id===staff.person_id&&scope==='center'));
 assert(!created(await read(manager)).some(([id])=>id===neighbour.person_id));assert(created(await read(neighbour,{},other)).some(([id])=>id===neighbour.person_id));
 // What happened while the person worked here stays; what follows does not reach this center.
 const before=of(await events(manager),staff).map(x=>x.id),version=(await db.query('select version from core.role_assignments where id=$1',[job.primary_id])).rows[0].version;
 await db.query("update core.role_assignments set state='inactive',version=version+1 where id=$1 and version=$2",[job.primary_id,version]);await login(staff);
 assert.deepEqual(of(await events(manager),staff).map(x=>x.id),before);assert.equal(of(await events(owner),staff).length,before.length+1);
 await db.query("update core.account_links set state='revoked',version=version+1 where account_id=$1 and org_id=$2",[staff.account_id,org]);await login(staff);
 assert.equal(of(await events(owner),staff).length,before.length+1);assert.deepEqual(of(await events(manager),staff).map(x=>x.id),before);
 // Signing in while a deletion is pending leaves its record too.
 const signIns=async()=>(await db.query('select count(*)::int n from private.account_sign_ins where account_id=$1',[member.account_id])).rows[0].n,earlier=await signIns();
 await db.query("update core.accounts set state='deletion_pending' where id=$1",[member.account_id]);await login(member);assert.equal(await signIns(),earlier+1);
 // A kept event cannot be rewritten or removed.
 for(const change of ['delete from private.account_sign_ins where id=$1',"update private.account_sign_ins set at=now() where id=$1"])await assert.rejects(db.query(change,[entry.id]),/INTEGRITY_VIOLATION/);
 // Removing an account, as the delivery check does with its own, takes its sign-ins along.
 const visitor=await authUser('xreq103-visitor');await must(visitor,'account_get_v1');const recorded=async()=>(await db.query('select count(*)::int n from private.account_sign_ins s join core.accounts a on a.id=s.account_id where a.auth_user_id=$1',[visitor.id])).rows[0].n;
 const gone=(await db.query('select id from core.accounts where auth_user_id=$1',[visitor.id])).rows[0].id;assert.equal(await recorded(),1);
 await db.query('delete from private.p07_profiles where account_id=$1',[gone]);await db.query('delete from core.accounts where id=$1',[gone]);
 assert.equal((await db.query('select count(*)::int n from private.account_sign_ins where account_id=$1',[gone])).rows[0].n,0);
});

test('XREQ-103 a manager runs the failed import or export of somebody else again in their own name',async t=>{
 const {createHash}=await import('node:crypto'),{context}=await import('./api-client.mjs');
 const f=await preparationFixture({roomOnly:true}),{db,org,center,api,owner}=f,worker=await reportWorker(t,db,org);
 await db.query("update core.saas_plan_versions set name='business',features=(select array_agg(distinct x) from unnest(features||array['F28','F31','F33','F06','F19']) x) where id=$1",[f.plan]);
 await db.query("insert into private.p06_configuration values($1,2097152,5000,16777216) on conflict do nothing",[org]);
 const user=async(slug,role)=>{
  const account=await authUser(slug),{id}=await must(account,'account_get_v1'),person_id=(await api('person_create_v1',{display_name:slug,contacts:[]})).primary_id;
  await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,id,person_id]);
  if(role==='manager')await api('center_manager_assign_v1',{person_id});else await api('role_assign_v1',{person_id,role:'staff',scope:{center_id:center}});
  if(role==='staff')for(const permission of ['report.read','report.export','import.execute','finance.read'])await db.query('insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values($1,$2,$3,$4,$5,true)',[key(),org,center,person_id,permission]);
  return {...account,account_id:id,person_id};
 };
 const [manager,clerk,peer]=[await user('xreq103-lead','manager'),await user('xreq103-clerk','staff'),await user('xreq103-peer','staff')];
 const as=(who,op,body)=>must(who,op,{org_id:org,center_id:center,...body},key()),row=async(who,id)=>(await as(who,'tracking_directory_get_v1',{kind:'job',query:id,page:{}})).items[0];
 const fail=async id=>{for(const table of ['import_jobs','report_jobs','outbox_jobs'])await db.query(`update core.${table} set state='failed' where id=$1`,[id]);};
 const csv='source_key,display_name\r\na,Synthetic imported\r\nb,\r\n',checksum=createHash('sha256').update(csv).digest('hex'),mapping={columns:['source_key','display_name'].map(x=>({source_column:x,target:x}))};
 const upload=async who=>{const file=await as(who,'import_upload_prepare_v1',{filename:'clerk.csv',mime:'text/csv',bytes:Buffer.byteLength(csv),checksum});
  assert((await fetch(new URL(file.upload_url,context().env.API_URL),{method:'PUT',headers:{apikey:context().env.ANON_KEY,'content-type':'text/csv'},body:csv})).ok);await as(who,'file_upload_complete_v1',{file_id:file.file_id,checksum});return file.file_id;};
 const file_id=await upload(clerk),request={file_id,mapping,source_namespace:'xreq103'},again=(who,body=request)=>call(who,'import_preview_v1',{org_id:org,center_id:center,...body},key());
 const first=(await as(clerk,'import_preview_v1',request)).job_id;
 // Nobody takes over work that has not failed.
 let seen=await row(manager,first);assert.deepEqual([seen.own,seen.can_retry,seen.import_source.rerun_available],[false,false,false]);assert.equal((await again(manager)).result.error.code,'NOT_FOUND');
 await fail(first);seen=await row(manager,first);assert.deepEqual([seen.own,seen.can_retry,seen.import_source.rerun_available,seen.import_source.file_id,seen.actor_display],[false,true,true,file_id,'xreq103-clerk']);
 // Another member of staff reads the failed job but may not run it.
 seen=await row(peer,first);assert.deepEqual([seen.can_retry,seen.import_source.rerun_available],[false,false]);assert.equal((await again(peer)).result.error.code,'NOT_FOUND');
 const {file_id:source,mapping:columns,source_namespace}=(await row(manager,first)).import_source,rerun=(await as(manager,'import_preview_v1',{file_id:source,mapping:columns,source_namespace})).job_id;
 assert.notEqual(rerun,first);seen=await row(manager,rerun);assert.deepEqual([seen.own,seen.actor_display,seen.file_name,seen.import_source.file_id],[true,'xreq103-lead','clerk.csv',file_id]);
 await worker.drain();const preview=await as(manager,'preview_get_v1',{preview_id:(await as(manager,'job_status_get_v1',{job_id:rerun})).result_reference.id});
 // The clerk cannot approve the manager's preview.
 assert.equal((await call(clerk,'import_apply_v1',{org_id:org,center_id:center,preview:{id:preview.id,token:preview.token}},key())).result.ok,false);
 await as(manager,'import_apply_v1',{preview:{id:preview.id,token:preview.token}});await worker.drain();
 seen=await row(manager,rerun);assert.equal(seen.import_result.outcome,'partial');
 const skipped=who=>fetch(context().env.API_URL+'/functions/v1/backend-v1/import_rows_list_v1?download=skipped_csv',{method:'POST',headers:{authorization:'Bearer '+who.jwt,apikey:context().env.ANON_KEY,'content-type':'application/json'},body:JSON.stringify({client_api_version:1,request_id:key(),org_id:org,center_id:center,job_id:rerun,include_apply_summary:true,page:{limit:20}})});
 const report=await skipped(manager);assert.equal(report.status,200);assert.match(await report.text(),/skipped/);assert.equal((await skipped(clerk)).ok,false);
 const audited=(await as(manager,'audit_list_v1',{query:'import_',page:{limit:50}})).items;assert.deepEqual(audited.map(x=>[x.action,x.subject.id,x.actor_display]),[['import_apply_v1',rerun,'xreq103-lead']]);
 // The erasure inventory still finds the copies of a job whose file another account uploaded.
 assert((await db.query("select 1 from private.p06_import_copy_candidates($1,$2) c join core.import_rows r on r.id=c.copy_id where r.job_id=$3",[org,key(),rerun])).rows.length>0);

 const interval={starts_at:f.day(-30)+'T00:00:00Z',ends_at:f.day(1)+'T00:00:00Z'},exported=(await as(clerk,'report_export_start_v1',{report:'collections_debts',filters:{interval,center_ids:[center]},format:'csv'})).job_id;
 const retry=who=>call(who,'report_export_start_v1',{org_id:org,center_id:center,retry_job_id:exported},key());
 assert.equal((await row(manager,exported)).can_retry,false);assert.equal((await retry(manager)).result.error.code,'OPERATION_IN_PROGRESS');
 await fail(exported);seen=await row(manager,exported);assert.deepEqual([seen.own,seen.can_retry,seen.retry_mode],[false,true,'report_export']);assert.equal((await retry(peer)).result.error.code,'NOT_FOUND');
 const next=await retry(manager);assert.equal(next.result.ok,true,JSON.stringify(next.result));seen=await row(manager,next.result.data.job_id);assert.deepEqual([seen.own,seen.actor_display,seen.report_file.interval],[true,'xreq103-lead',interval]);
 assert.equal((await row(manager,exported)).can_retry,false);assert.equal((await retry(manager)).result.error.code,'VERSION_CONFLICT');
 // Nothing is offered once the plan no longer covers the work.
 const second=(await as(clerk,'report_export_start_v1',{report:'collections_debts',filters:{interval,center_ids:[center]},format:'csv'})).job_id;await fail(second);
 await db.query("update core.saas_plan_versions set features=array_remove(array_remove(features,'F28'),'F31') where id=$1",[f.plan]);
 for(const id of [first,second])assert.equal((await row(manager,id)).can_retry,false);
});
