CREATE OR REPLACE FUNCTION private.lesson_row_eligibility(org uuid, v core.reservations, s core.sessions)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare l jsonb; members uuid[]:=private.p07_person_members(org,v.person_id); reason text; pol core.policy_versions; allowed boolean:=true;
begin
 if v.id is not null and (v.org_id is distinct from org or (s.id is not null and
  (s.org_id is distinct from org or s.id is distinct from v.session_id or s.center_id is distinct from v.center_id))) then
  perform private.fail('NOT_FOUND');
 end if;
 l:=private.lesson_limits_for_members(org,v.center_id,v.person_id,s.discipline_id,members);
 if (l->>'effective_limit')::bigint is not null
  and (l->>'reserved_deficit')::bigint+(l->>'consumed_deficit')::bigint>(l->>'effective_limit')::bigint
  and not private.lesson_protected(org,v.id,'credit_limit_exceeded') then
  allowed:=false; reason:='credit_limit_exceeded';
 end if;
 select * into pol from private.policy_at(org,v.center_id,'debt_participation',clock_timestamp());
 if coalesce((pol.value->>'value')::bool,false) and exists(select 1 from core.debts q
  where q.org_id=org and q.person_id=any(members) and private.debt_remaining(org,q.id)>0)
  and not private.lesson_protected(org,v.id,'debt_policy') then
  allowed:=false; reason:='debt_policy';
 end if;
 return jsonb_build_object('evaluated_for',clock_timestamp(),'limit',l->'effective_limit','reserved_deficit',l->'reserved_deficit',
  'consumed_deficit',l->'consumed_deficit','this_reservation_counted',exists(select 1 from core.credit_deficits q
  where q.org_id=org and q.reservation_id=v.id and q.state in ('reserved','consumed')),
  'eligible',allowed,'reason',reason,'policy_version_ids',l->'policy_version_ids','center_id',v.center_id,'discipline_id',s.discipline_id,
  'evidence_hash',md5(jsonb_build_object('obligation',private.lesson_obligation(org,v.id),'limits',l,'debt_policy',pol.id)::text));
end$function$;
