CREATE OR REPLACE FUNCTION private.p04_trial_session(org uuid, center uuid, target uuid, product uuid, sid uuid, exclude_offer uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s core.sessions;a record;window jsonb;n bigint;
begin
 select * into s from core.sessions where org_id=org and center_id=center and id=sid for update;
 if not found then perform private.fail('NOT_FOUND');end if;
 if s.state<>'planned' or s.starts_at<=clock_timestamp() then perform private.fail('OFFER_UNAVAILABLE');end if;
 if not private.lesson_scope_matches(org,s.id,product) then perform private.fail('CLASS_ACCESS_DENIED');end if;
 if exists(select 1 from core.session_assignments where org_id=org and session_id=s.id and person_id=target and state='active') then perform private.fail('ASSISTANT_PARTICIPANT_CONFLICT');end if;
 if exists(select 1 from core.reservations where org_id=org and session_id=s.id and person_id=target and state='active') then perform private.fail('RESERVATION_EXISTS');end if;
 perform private.p01_wait_window(org,s);
 perform private.assert_studio_open(org,center,s.starts_at,s.ends_at);
 perform private.assert_availability(org,center,'room',b.resource_id,s.starts_at,s.ends_at)
 from core.resource_bookings b where b.org_id=org and b.session_id=s.id and b.state='active' and b.resource_kind='room';
 if coalesce((select (p.value->>'value')::bool from private.policy_at(org,center,'debt_booking',clock_timestamp()) p),false) and exists(select 1 from core.debts d where d.org_id=org and d.person_id=target and private.debt_remaining(org,d.id)>0) then perform private.fail('PARTICIPATION_BLOCKED');end if;
 select (select count(*) from core.reservations where org_id=org and session_id=s.id and state='active')+
 (select count(*) from core.seat_offers where org_id=org and session_id=s.id and state='active' and expires_at>clock_timestamp())+
 (select count(*) from core.trial_offers where org_id=org and session_id=s.id and state='active' and expires_at>clock_timestamp() and (exclude_offer is null or id<>exclude_offer)) into n;
 if n>=s.nominal then perform private.fail('CAPACITY_FULL');end if;
end$function$;
