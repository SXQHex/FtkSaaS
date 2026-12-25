import test,{resources} from './p07-diagnostics.mjs';
import assert from 'node:assert/strict';
import {authUser,fixturePlatform,must,call,context} from './api-client.mjs';
import {newUuidV7 as id} from '../scripts/uuid.mjs';

test('XREQ-021 native self discovery remains isolated with 10000 unrelated people',async t=>{
 const db=await resources(t).connect(context().env.DB_URL),{platform,plan}=await fixturePlatform();
 const owner=await authUser('scale-owner'),student=await authUser('scale-student'),foreign=await authUser('scale-foreign');
 const account=await must(owner,'account_get_v1'),member=await must(student,'account_get_v1');await must(foreign,'account_get_v1');
 const org=(await must(platform,'organization_create_v1',{verified_account_id:account.id,name:'Synthetic people scale',initial_plan_id:plan},id())).primary_id;
 const center=(await must(owner,'center_create_v1',{org_id:org,name:'Scale center',timezone:'UTC'},id())).primary_id;
 const api=(op,body={},user=owner)=>must(user,op,{org_id:org,center_id:center,...body},id());
 const manager=(await db.query('select owner_person_id from core.organizations where id=$1',[org])).rows[0].owner_person_id;
 await api('center_manager_assign_v1',{person_id:manager});const payment=await api('saas_payment_submit_v1',{amount_minor:'1000',currency:'TRY',reference:'Synthetic scale',occurred_at:new Date().toISOString()});await api('saas_payment_verify_v1',{payment_id:payment.primary_id,accepted:true},platform);
 const person=(await api('person_create_v1',{display_name:'Scale self student',contacts:[]})).primary_id;await api('student_activate_v1',{person_id:person});
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[id(),org,member.id,person]);
 // These are valid independent people read snapshots, not student activation
 // or merge lifecycle simulations. No artificial plan quota is bypassed.
 const people=Array.from({length:10000},id);
 await db.query("insert into core.people(id,org_id,display_name,state) select p,$2,'Scale unrelated person','active' from unnest($1::uuid[]) p",[people,org]);
 const before=(await db.query('select count(*)::int people,(select count(*)::int from core.operation_receipts where org_id=$1) receipts from core.people where org_id=$1',[org])).rows[0];
 const read=(user,extra={})=>must(user,'people_list_v1',{org_id:org,center_id:center,page:{limit:25,sort:'created_at_asc'},...extra});
 const own=await read(student);assert.deepEqual(own.items.map(p=>p.id),[person]);assert.equal(own.next_cursor,null);
 assert.equal(own.items[0].display_name,member.display_name);const filtered=await read(student,{relationship:'student',query:member.display_name});assert.deepEqual(filtered.items.map(p=>p.id),[person]);
 assert.deepEqual((await read(student,{query:'unrelated'})).items,[]);
 const denied=await call(foreign,'people_list_v1',{org_id:org,center_id:center,page:{limit:25,sort:'created_at_asc'}});assert.equal(denied.result.ok,false);
 const first=await read(owner),second=await read(owner,{page:{limit:25,sort:'created_at_asc',cursor:first.next_cursor}});assert.equal(first.items.length,25);assert.equal(second.items.length,25);assert(first.next_cursor);assert.equal(new Set([...first.items,...second.items].map(p=>p.id)).size,50);
 assert.deepEqual((await db.query('select count(*)::int people,(select count(*)::int from core.operation_receipts where org_id=$1) receipts from core.people where org_id=$1',[org])).rows[0],before);
 // Snapshot of a valid alias chain; source ledger rows are intentionally absent.
 const aliases=[id(),id()];await db.query("insert into core.people(id,org_id,display_name,state,merged_into_id) values($1,$3,'Scale alias one','merged',$4),($2,$3,'Scale alias two','merged',$1)",[...aliases,org,person]);
 const members=(await db.query('select private.p07_person_members($1,$2) ids',[org,aliases[1]])).rows[0].ids;assert.deepEqual(members,[person,...aliases].sort());
 await db.query("insert into core.person_contacts(id,org_id,person_id,kind,value) values($1,$2,$3,'email','alias@example.invalid')",[id(),org,aliases[1]]);
 const targets=[aliases[1],person,aliases[0]],visibility=[false,true,false];
 const {rows:[{page,reference,foreign_family}]}=await db.query(`
  select private.people_page_projection($1,$2,$3,$4) page,
   (select jsonb_agg(private.person_projection($1,p.id,$2,($4::boolean[])[t.ord],false)
     || jsonb_build_object('_at',p.created_at) order by t.ord)
    from unnest($3::uuid[]) with ordinality t(id,ord) join core.people p on p.org_id=$1 and p.id=t.id) reference,
   private.person_members_from_root($5,$6) foreign_family`,[org,center,targets,visibility,id(),person]);
 assert.deepEqual(page,reference);
 assert.deepEqual(foreign_family,[]);
 assert.deepEqual(page.map(item=>Object.hasOwn(item,'contacts')),visibility);
 assert(page[1].contacts.some(contact=>contact.value==='alias@example.invalid'));
 // One page derives each contact's policy once, however many people it lists.
 const listed=people.slice(0,20);
 await db.query("insert into core.person_contacts(id,org_id,person_id,kind,value) select c,$1,p,'email','page-'||p||'@example.invalid' from unnest($2::uuid[],$3::uuid[]) t(c,p)",[org,listed.map(()=>id()),listed]);
 await db.query('begin');
 try{
  await db.query("set local track_functions='all'");
  const {rows:[{items}]}=await db.query('select private.people_page_projection($1,$2,$3,$4) items',[org,center,listed,listed.map(()=>true)]);
  assert.deepEqual(items.map(item=>item.contacts.length),listed.map(()=>1));
  const {rows:[{calls}]}=await db.query("select calls::int from pg_stat_xact_user_functions where schemaname='private' and funcname='person_contact_field_policy'");
  assert.equal(calls,listed.length);
 }finally{await db.query('rollback');}
 const again=await read(student);assert.deepEqual(again.items.map(p=>p.id),[person]);assert.deepEqual([...again.items[0].linked_person_ids].sort(),[person,...aliases].sort());
 const special=(await api('person_create_v1',{display_name:'Özgür %_\\ İzmir',contacts:[{kind:'email',value:'private-lookup@ftksaas.invalid'}]})).primary_id;
 await api('person_create_v1',{display_name:'Ozgur AB Izmit',contacts:[]});
 for(const query of ['özgür','%','_','\\','İzmir']){
  assert.deepEqual((await read(owner,{query})).items.map(p=>p.id),[special],query);
  assert.deepEqual((await read(student,{query})).items,[],query);
 }
 assert.deepEqual((await read(owner,{query:'private-lookup'})).items,[]);
 assert.deepEqual((await read(owner,{query:'Scale alias one'})).items,[]);
 for(const query of ['01001','+1001','100','99999999999999999999']){
  assert.deepEqual((await read(owner,{query})).items,[],query);
 }
});
