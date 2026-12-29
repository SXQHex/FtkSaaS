CREATE OR REPLACE FUNCTION private.decide_instructor_offer(o uuid, c uuid, who uuid, account uuid, r jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare z private.instructor_offers;s core.sessions;fact jsonb;aid uuid;first_at timestamptz;last_at timestamptz;
begin
 select * into z from private.instructor_offers where org_id=o and center_id=c and person_id=who and id=(r->>'offer_id')::uuid;
 if not found then perform private.fail('NOT_FOUND');end if;
 -- Same session order as send and schedule writes, then lock the offer.
 perform 1 from core.sessions q where q.org_id=o and q.center_id=c and q.id in
  (select (x->>'session_id')::uuid from jsonb_array_elements(z.sessions) x) order by q.id for update;
 select * into z from private.instructor_offers where id=(r->>'offer_id')::uuid for update;
 if z.state<>'pending' or z.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 if r->>'decision'='decline' then
  update private.instructor_offers set state='declined',version=version+1,decided_at=clock_timestamp(),decided_by=account where id=z.id;
  return;
 end if;
 if r->>'decision' is distinct from 'accept' then perform private.fail('VALIDATION_FAILED');end if;
 perform private.assert_resource(o,c,'person',who);
 if not exists(select from core.role_assignments ra where ra.org_id=o and ra.scope_center_id=c and ra.person_id=who and ra.state='active' and ra.role='instructor' for share)
  then perform private.fail('FORBIDDEN');end if;
 if not exists(select from core.center_disciplines cd where cd.org_id=o and cd.center_id=c and cd.discipline_id=z.discipline_id and cd.state='active')
  then perform private.fail('NOT_FOUND');end if;
 perform private.pay_terms_validate(o,z.terms);
 perform 1 from core.people where org_id=o and id=who for update;
 for fact in select x from jsonb_array_elements(z.sessions) x loop
  select * into s from core.sessions where org_id=o and center_id=c and id=(fact->>'session_id')::uuid;
  if not found or s.state<>'planned' or s.attendance_state<>'open' or s.discipline_id<>z.discipline_id or s.format<>z.format
   or (private.offer_occurrence(s)-'room_ids') is distinct from fact-'origin_class_assignment_id'-'room_ids' then perform private.fail('VERSION_CONFLICT');end if;
  first_at:=least(first_at,s.starts_at);last_at:=greatest(last_at,s.ends_at);
  perform private.assert_studio_open(o,c,s.starts_at,s.ends_at);
  perform private.assert_availability(o,c,'person',who,s.starts_at,s.ends_at);
  if exists(select from core.resource_bookings b where b.org_id=o and b.resource_kind='person' and b.resource_id=who
   and b.state='active' and b.session_id is distinct from s.id and b.starts_at<s.ends_at and b.ends_at>s.starts_at)
   or exists(select from core.session_assignments a join core.sessions q on q.org_id=o and q.id=a.session_id
    where a.org_id=o and a.person_id=who and a.state='active' and q.state<>'cancelled' and q.id<>s.id
    and q.starts_at<s.ends_at and q.ends_at>s.starts_at)
   or exists(select from jsonb_array_elements(z.sessions) other where other->>'session_id'<>s.id::text
    and (other->>'starts_at')::timestamptz<s.ends_at and (other->>'ends_at')::timestamptz>s.starts_at)
   then perform private.fail('RESOURCE_CONFLICT');end if;
 end loop;
 aid:=z.agreement_id;
 if aid is null then
  aid:=(private.ops_uuid_bank(1))[1];
  insert into core.instructor_agreements(id,org_id,center_id,person_id,discipline_id,format,valid_from,valid_until,model,terms,state,published_at,session_only)
  values(aid,o,c,who,z.discipline_id,z.format,first_at,last_at,z.terms->>'model',z.terms,'active',clock_timestamp(),true);
 end if;
 for fact in select x from jsonb_array_elements(z.sessions) x loop
  select * into strict s from core.sessions where org_id=o and center_id=c and id=(fact->>'session_id')::uuid;
  if z.replaces_person_id is not null then
   update core.session_assignments set state='inactive',version=version+1 where org_id=o and session_id=s.id and person_id=z.replaces_person_id and duty='instructor' and state='active';
   if not found then perform private.fail('VERSION_CONFLICT');end if;
   update core.resource_bookings set state='inactive',version=version+1 where org_id=o and session_id=s.id and resource_kind='person'
    and resource_id=z.replaces_person_id and state='active' and duty_assignment and not exists(
     select from core.session_assignments a where a.org_id=o and a.session_id=s.id and a.person_id=z.replaces_person_id and a.state='active');
  end if;
  update core.session_assignments set state='active',agreement_id=aid,offer_id=z.id,version=version+1,
   origin_class_assignment_id=(fact->>'origin_class_assignment_id')::uuid
   where org_id=o and session_id=s.id and id=(select q.id from core.session_assignments q where q.org_id=o and q.session_id=s.id and q.person_id=who and q.duty='instructor'
    order by (q.state='active') desc,q.created_at desc,q.id desc limit 1);
  if not found then
   insert into core.session_assignments(id,org_id,center_id,session_id,person_id,duty,agreement_id,state,origin_class_assignment_id,offer_id)
    values((private.ops_uuid_bank(1))[1],o,c,s.id,who,'instructor',aid,'active',(fact->>'origin_class_assignment_id')::uuid,z.id);
  end if;
  if not exists(select from core.resource_bookings where org_id=o and session_id=s.id and resource_kind='person' and resource_id=who and state='active') then
   insert into core.resource_bookings(id,org_id,center_id,session_id,resource_kind,resource_id,starts_at,ends_at,state,duty_assignment)
    values((private.ops_uuid_bank(1))[1],o,c,s.id,'person',who,s.starts_at,s.ends_at,'active',true);
  end if;
  update core.sessions set version=version+1 where org_id=o and id=s.id;
 end loop;
 update private.instructor_offers set state='accepted',agreement_id=aid,version=version+1,decided_at=clock_timestamp(),decided_by=account where id=z.id;
end$function$;
