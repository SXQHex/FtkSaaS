import {newUuidV7 as key} from '../scripts/uuid.mjs';

export async function occupyWaitlistSeat(db, sessionId, personId, category = null) {
 const id=key();
 const {rowCount}=await db.query(`insert into core.reservations(id,org_id,center_id,session_id,person_id,mode,state,policy_version_id,booking_category)
  select $1,s.org_id,s.center_id,s.id,$3,'flexible','active',p.id,$4
  from core.sessions s cross join lateral private.policy_at(s.org_id,s.center_id,
   case when s.format='private' then 'student_cancel_private' else 'student_cancel_group' end,clock_timestamp()) p
  where s.id=$2`,[id,sessionId,personId,category]);
 if(rowCount!==1)throw new Error('Could not occupy a fixture seat under the current cancellation policy');
 return id;
}

export async function releaseWaitlistSeat(db, id) {
 await db.query('delete from core.reservations where id=$1',[id]);
}

export async function seedWaitingEntry(db, sessionId, personId) {
 const id=key();
 await db.query(`insert into core.waitlist_entries(id,org_id,center_id,session_id,person_id,joined_at,state)
  select $1,org_id,center_id,id,$3,clock_timestamp(),'waiting' from core.sessions where id=$2`,[id,sessionId,personId]);
 return id;
}
