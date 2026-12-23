import assert from 'node:assert/strict';import {authUser,call,must} from './api-client.mjs';import {newUuidV7 as key} from '../scripts/uuid.mjs';

export async function centerManager({db,owner,org,center}){
 const user=await authUser('deletion-manager'),{id}=await must(user,'account_get_v1');
 const person_id=(await must(owner,'person_create_v1',{org_id:org,center_id:center,display_name:'Synthetic closing manager',contacts:[]},key())).primary_id;
 await db.query("insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values($1,$2,$3,$4,'active',now())",[key(),org,id,person_id]);
 await must(owner,'center_manager_assign_v1',{org_id:org,center_id:center,person_id},key());
 // The contact proofs of the erasure count the members' own contacts only.
 await db.query('delete from private.account_contact_projections where org_id=$1 and person_id=$2',[org,person_id]);await db.query('delete from core.person_contacts where org_id=$1 and person_id=$2',[org,person_id]);
 return user;
}
// XREQ-104: while the organization is being erased its Owner still follows that, and only that.
export async function verifyOrganizationDeletionProgress({db,owner,manager,org,center,erasure}){
 const [kept]=(await db.query('select state,next_attempt_at from private.p07_privacy_jobs where id=$1',[erasure])).rows;
 const progress=async(user=owner,kind='tracked')=>call(user,'tracking_directory_get_v1',{org_id:org,center_id:center,kind,page:{}});
 let seen=(await progress()).result;assert.equal(seen.ok,true,JSON.stringify(seen));assert.equal(seen.data.total_count,1);let [deletion]=seen.data.items;
 assert.deepEqual([deletion.kind,deletion.state,deletion.operation,deletion.can_retry,deletion.can_apply],['organization_deletion','running','organization_delete_apply_v1',false,false]);
 assert.deepEqual(deletion.organization_deletion.steps,['database','storage','exports','backups'].map(step=>({step,state:'pending'})));assert.match(deletion.organization_deletion.support_reference,/^[0-9A-F]{12}$/);
 assert.equal((await progress(manager)).result.ok,false);assert.equal((await call(owner,'audit_list_v1',{org_id:org,center_id:center,page:{}})).result.ok,false,'nothing else of a closing organization is read');
 const set=async(state,scopes,next)=>{await db.query('update private.p07_privacy_jobs set state=$2,next_attempt_at=coalesce($3,next_attempt_at) where id=$1',[erasure,state,next]);
  if(scopes)await db.query('insert into private.p07_privacy_manifests(request_id,scopes) select request_id,$2 from private.p07_privacy_jobs where id=$1 on conflict(request_id) do update set scopes=excluded.scopes',[erasure,scopes]);return (await progress()).result.data;};
 const next=new Date(Date.now()+600000).toISOString();seen=await set('retry_wait',{database:{state:'completed'},storage:{state:'pending'}},next);[deletion]=seen.items;
 assert.deepEqual([deletion.state,Date.parse(deletion.organization_deletion.next_attempt_at),deletion.progress_count,deletion.total_count,seen.summary.cards.retry],['retry_wait',Date.parse(next),1,4,1]);assert.equal(deletion.organization_deletion.steps[0].state,'completed');
 seen=await set('retry_wait',{database:{state:'completed'},storage:{state:'held'}});[deletion]=seen.items;assert.deepEqual([deletion.state,deletion.organization_deletion.reason,deletion.organization_deletion.steps[1].state,seen.summary.cards.attention],['stuck','RETENTION_HOLD','stuck',1]);
 seen=await set('failed',{});assert.deepEqual([seen.items[0].state,seen.items[0].organization_deletion.reason,seen.summary.needs_attention.deletions],['stuck','ERASURE_ATTEMPTS_EXHAUSTED',1]);
 // The worker continues from the state it left.
 await db.query('delete from private.p07_privacy_manifests where request_id=(select request_id from private.p07_privacy_jobs where id=$1)',[erasure]);
 await db.query('update private.p07_privacy_jobs set state=$2,next_attempt_at=$3 where id=$1',[erasure,kept.state,kept.next_attempt_at]);
}
