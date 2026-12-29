CREATE OR REPLACE FUNCTION private.p01_request_access(op text, r jsonb, org uuid, actor uuid, center uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare target uuid;
begin
 if op='lesson_request_create_v1' then target:=(r->>'person_id')::uuid;
 else select person_id into target from core.lesson_requests where org_id=org and center_id=center and id=(r->>'lesson_request_id')::uuid;end if;
 if actor is null then perform private.fail('FORBIDDEN');end if;
 if op='lesson_request_create_v1' and r?'student_note' then
  if private.p07_same_person(org,actor,target) is not true then perform private.fail('FORBIDDEN');end if;
  if jsonb_typeof(r->'student_note') is distinct from 'string'
   or char_length(r->>'student_note') not between 1 and 1000
   or (r->>'student_note') !~ '[^[:space:]]' then perform private.fail('VALIDATION_FAILED');end if;
 end if;
 if coalesce((r->>'window_exception')::boolean,false) and not private.is_manager(org,actor,center) then perform private.fail('FORBIDDEN');end if;
 if target is null then perform private.fail('NOT_FOUND');end if;
 if op in ('lesson_request_reject_v1','lesson_request_offer_alternative_v1','lesson_request_approve_v1') then
  if not private.is_manager(org,actor,center) and not private.staff_grant(org,actor,center,'request.resolve') then perform private.fail('FORBIDDEN');end if;
 elsif target<>actor and not private.is_manager(org,actor,center) and not private.staff_grant(org,actor,center,'request.write') then perform private.fail('FORBIDDEN');end if;
 if target<>actor and not exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and kind='student') then perform private.fail('FORBIDDEN');end if;
end$function$;
