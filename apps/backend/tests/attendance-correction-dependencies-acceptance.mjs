import assert from 'node:assert/strict';
import {must,asOrganizationManager} from './api-client.mjs';

export async function verifyAttendanceCorrectionScope(fixture) {
 const {db,org,center,owner,account,person,student,target,sale,session,reservation,product,makeSession,book,scope,mut,fail,token}=fixture;
 const preview=(result='no_show')=>must(owner,'attendance_correct_preview_v1',scope({
  session_id:session,corrections:[{reservation_id:reservation,result}],reason:'Synthetic dependency check'
 }));
 const apply=p=>mut('attendance_correct_apply_v1',{preview:token(p)});
 const stale=p=>fail('attendance_correct_apply_v1',{preview:token(p)},'PREVIEW_STALE');
 const revision=async()=>(await db.query('select max(revision)::int revision from core.attendance_closures where org_id=$1 and session_id=$2',[org,session])).rows[0].revision;

 const independent=await preview('attended');
 await book((await makeSession()).primary_id,student.p);
 const before=await revision();
 // The preview counts only the credits its application moves.
 const corrected=await apply(independent),told=(await db.query("select record#>'{details,effects}' effects from core.previews where id=$1",[independent.id])).rows[0].effects;
 const moved=async kinds=>(await db.query('select coalesce(sum(quantity),0)::int n from core.entitlement_movements where org_id=$1 and operation_id=$2 and kind=any($3)',[org,corrected.operation_id,kinds])).rows[0].n;
 assert.deepEqual([told.reservations_affected,told.credits_consumed,told.credits_returned],[1,await moved(['consume']),await moved(['release'])]);
 assert.equal(await revision(),before+1);

 const shared=await preview();
 await mut('reservation_create_v1',{session_id:(await makeSession()).primary_id,person_id:target,source_sale_id:sale,mode:'flexible'});
 await stale(shared);
 assert.equal(await revision(),before+1);

 const financial=await preview();
 const dates=(await db.query('select start_date::text,end_date::text from core.sales where org_id=$1 and id=$2',[org,sale])).rows[0];
 const quote=await must(owner,'sale_preview_v1',scope({person_id:target,product_version_id:product,...dates}));
 const secondSale=(await mut('sale_apply_v1',{preview:token(quote)})).primary_id;
 assert.equal((await db.query('select count(*)::int n from core.debts where sale_id=$1',[secondSale])).rows[0].n,1);
 await stale(financial);

 const revoked=await preview();
 const role=(await db.query("select version from core.role_assignments where org_id=$1 and scope_center_id=$2 and person_id=$3 and role='center_manager' and state='active'",[org,center,person])).rows[0];
 await mut('center_manager_revoke_v1',{person_id:person,expected_version:Number(role.version),reason:'Test live correction authority'});
 try{
  await asOrganizationManager(db,org,person,async()=>{
   await fail('attendance_correct_apply_v1',{preview:token(revoked)},'FORBIDDEN');
  });
  assert.equal(await revision(),before+1);
 }finally{await mut('center_manager_assign_v1',{person_id:person});}

 // Recreate the persisted dependency fields of a token issued before the migration.
 // Keep the API-issued actor, request, token hash and expiry.
 const legacy=await preview(),expiredLegacy=await preview(),unknown=await preview();
 for(const p of [legacy,expiredLegacy,unknown]){
  await db.query("update core.previews set dependencies=private.lesson_dependencies($1,$2,$3,null,$4) where id=$5",[org,center,account.id,session,p.id]);
  await db.query("update private.preview_payloads set payload=payload-'correction_dependencies_version' where preview_id=$1",[p.id]);
 }
 await db.query("update private.preview_payloads set expires_at=clock_timestamp()-interval '1 second' where preview_id=$1",[expiredLegacy.id]);
 await stale(expiredLegacy);
 await db.query("update private.preview_payloads set payload=jsonb_set(payload,'{correction_dependencies_version}','3') where preview_id=$1",[unknown.id]);
 await stale(unknown);
 const r=await apply(legacy);
 assert.equal(r.primary_id,session);
 assert.equal(await revision(),before+2);
 await stale(legacy);
}
