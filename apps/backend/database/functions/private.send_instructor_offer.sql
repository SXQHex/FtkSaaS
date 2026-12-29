CREATE OR REPLACE FUNCTION private.send_instructor_offer(o uuid, c uuid, who uuid, wanted jsonb, pay jsonb, template uuid, prior uuid, oid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s core.sessions; a core.instructor_agreements; facts jsonb:='[]'; discipline uuid;fmt text; nid uuid;
begin
 perform private.require_feature(o,'F20');
 perform private.assert_center(o,c);
 perform private.assert_resource(o,c,'person',who);
 if not private.starter_instructor_active(o,c,who) then perform private.fail('NOT_FOUND');end if;
 if (pay is null)=(template is null) or prior=who or jsonb_array_length(wanted)=0 then perform private.fail('VALIDATION_FAILED');end if;
 if template is not null then
  select * into a from core.instructor_agreements where org_id=o and center_id=c and id=template and person_id=who;
  if not found then perform private.fail('NOT_FOUND');end if;
  pay:=a.terms;
 end if;
 perform private.pay_terms_validate(o,pay);
 for s in select q.* from core.sessions q where q.org_id=o and q.center_id=c
  and q.id in(select (x->>'session_id')::uuid from jsonb_array_elements(wanted) x) order by q.id for update
 loop
  if s.state<>'planned' or s.attendance_state<>'open' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if exists(select from jsonb_array_elements(wanted) x where x->>'session_id'=s.id::text and (x->>'expected_version')::bigint<>s.version)
   then perform private.fail('VERSION_CONFLICT');end if;
  perform private.assert_studio_open(o,c,s.starts_at,s.ends_at);
  perform private.assert_availability(o,c,'person',who,s.starts_at,s.ends_at);
  if exists(select from core.resource_bookings b where b.org_id=o and b.resource_kind='person' and b.resource_id=who and b.state='active'
    and b.session_id is distinct from s.id and b.starts_at<s.ends_at and b.ends_at>s.starts_at)
   or exists(select from core.session_assignments duty join core.sessions q on q.org_id=o and q.id=duty.session_id
    where duty.org_id=o and duty.person_id=who and duty.state='active' and q.state<>'cancelled' and q.id<>s.id and q.starts_at<s.ends_at and q.ends_at>s.starts_at)
    then perform private.fail('RESOURCE_CONFLICT');end if;
  discipline:=coalesce(discipline,s.discipline_id);fmt:=coalesce(fmt,s.format);
  if s.discipline_id<>discipline or s.format<>fmt or a.discipline_id<>discipline or a.format<>fmt
   or (template is not null and not a.session_only and (a.valid_from>s.starts_at or a.valid_until<=s.starts_at)) then perform private.fail('VALIDATION_FAILED');end if;
  if prior is not null and not exists(select from core.session_assignments z where z.org_id=o and z.session_id=s.id
   and z.person_id=prior and z.duty='instructor' and z.state='active') then perform private.fail('VERSION_CONFLICT');end if;
  facts:=facts||jsonb_build_array(private.offer_occurrence(s)||jsonb_build_object('origin_class_assignment_id',
    (select x->'origin_class_assignment_id' from jsonb_array_elements(wanted) x where x->>'session_id'=s.id::text)));
 end loop;
 if jsonb_array_length(facts)<>jsonb_array_length(wanted) then perform private.fail('NOT_FOUND');end if;
 update private.instructor_offers z set state='superseded',version=z.version+1
 where z.org_id=o and z.center_id=c and z.state='pending' and (z.person_id=who or z.replaces_person_id=prior)
 and exists(select from jsonb_array_elements(facts) x where z.sessions @> jsonb_build_array(jsonb_build_object('session_id',x->'session_id')));
 insert into private.instructor_offers(id,org_id,center_id,person_id,discipline_id,format,terms,sessions,replaces_person_id,agreement_id)
 values(oid,o,c,who,discipline,fmt,pay,facts,prior,case when not a.session_only then template end);
 nid:=(private.ops_uuid_bank(1))[1];
 insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload)
 values(nid,o,who,'instructor_offer_send_v1',oid,jsonb_build_object('template_key','instructor_offer_send_v1','offer_id',oid,'center_id',c));
 insert into core.outbox_jobs(id,org_id,notification_id,kind,dedupe_key,state,attempts,next_attempt_at)
 values((private.ops_uuid_bank(1))[1],o,nid,'in_app','instructor-offer:'||oid,'pending',0,now());
end$function$;
