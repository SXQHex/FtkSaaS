CREATE OR REPLACE FUNCTION private.lesson_protected(org uuid, reservation uuid, reason text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select private.lesson_future_policy_protected(org,reservation,reason) or exists(select 1 from private.reservation_protections p
 join core.reservations v on v.org_id=p.org_id and v.id=p.reservation_id
 join core.sessions s on s.org_id=v.org_id and s.id=v.session_id
 where p.org_id=org and p.reservation_id=reservation and
 (reason is null
 or (reason='credit_limit_exceeded' and p.change#>>'{_proof,reason}'='credit_limit_exceeded'
 and (private.lesson_limits(org,v.center_id,v.person_id,s.discipline_id)->>'reserved_deficit')::bigint+
 (private.lesson_limits(org,v.center_id,v.person_id,s.discipline_id)->>'consumed_deficit')::bigint<=(p.change#>>'{_proof,deficit_ceiling}')::bigint)
 or (reason='debt_policy' and p.change#>>'{_proof,reason}'='debt_policy' and not exists(
 select 1 from core.debts d where d.org_id=org and private.p07_same_person(org,d.person_id,v.person_id) and private.debt_remaining(org,d.id)>0
 and not (p.change#>'{_proof,debt_ids}') ? d.id::text))))
$function$;
