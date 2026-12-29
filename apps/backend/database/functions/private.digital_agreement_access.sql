CREATE OR REPLACE FUNCTION private.digital_agreement_access(op text, r jsonb, org uuid, center uuid, person uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare a core.instructor_agreements;
begin
 perform private.require_feature(org,'F20');perform private.assert_center(org,center);
 select * into a from core.instructor_agreements x where x.org_id=org and x.center_id=center and x.id=(r->>'agreement_id')::uuid;
 if a.id is null then perform private.fail('NOT_FOUND');end if;
 if op='instructor_agreement_accept_v1' then
  if not private.p07_same_person(org,a.person_id,person) or not private.starter_instructor_active(org,center,person) then perform private.fail('FORBIDDEN');end if;
 elsif not private.is_manager(org,person,center) and not(private.p07_same_person(org,a.person_id,person) and private.starter_instructor_active(org,center,person)) then perform private.fail('FORBIDDEN');end if;
end$function$;
