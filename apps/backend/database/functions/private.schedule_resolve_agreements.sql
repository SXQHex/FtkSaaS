CREATE OR REPLACE FUNCTION private.schedule_resolve_agreements(org uuid, center uuid, discipline uuid, format_name text, at_time timestamp with time zone, duties jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare d jsonb;result jsonb:='[]';agreement uuid;n int;
begin
 if private.lesson_plan(org)->>'name'='starter' then
  if exists(select from jsonb_array_elements(duties) e where e?'offer_terms') then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
  if exists(select 1 from jsonb_array_elements(duties) e group by e->>'person_id',e->>'duty' having count(*)>1) then perform private.fail('VALIDATION_FAILED');end if;
  return coalesce((select jsonb_agg(e-'agreement_id') from jsonb_array_elements(duties) e),'[]'::jsonb);
 end if;
 if exists(select 1 from jsonb_array_elements(duties) e group by e->>'person_id',e->>'duty' having count(*)>1) then perform private.fail('VALIDATION_FAILED');end if;
 for d in select e from jsonb_array_elements(duties) e loop
  perform private.assert_resource(org,center,'person',(d->>'person_id')::uuid);
  agreement:=(d->>'agreement_id')::uuid;
  if d?'offer_terms' then
   if d->>'duty'<>'instructor' or agreement is not null then perform private.fail('VALIDATION_FAILED');end if;
   perform private.pay_terms_validate(org,d->'offer_terms');
  elsif agreement is not null then
   if not exists(select 1 from core.instructor_agreements a where a.org_id=org and a.center_id=center and a.id=agreement and a.person_id=(d->>'person_id')::uuid and a.discipline_id=discipline and a.format=format_name and (a.id=private.agreement_at(org,center,(d->>'person_id')::uuid,discipline,format_name,at_time)
    or ((a.session_only or (a.valid_from<=at_time and (a.valid_until is null or at_time<a.valid_until))) and
     exists(select from core.session_assignments q where q.org_id=org and q.center_id=center and q.agreement_id=a.id and q.offer_id is not null and q.state='active')))) then raise exception using errcode='P0001',message='POLICY_NOT_CONFIGURED',
  detail=jsonb_build_object('kind','schedule_instructor_agreement','person_id',d->'person_id','discipline_id',discipline,'format',format_name,'starts_at',at_time)::text;end if;
  elsif d->>'duty'='instructor' then
   select count(*),min(a.id::text)::uuid into n,agreement from core.instructor_agreements a where a.org_id=org and a.center_id=center and a.person_id=(d->>'person_id')::uuid and a.discipline_id=discipline and a.format=format_name and a.id=private.agreement_at(org,center,(d->>'person_id')::uuid,discipline,format_name,at_time);
   if n<>1 then raise exception using errcode='P0001',message='POLICY_NOT_CONFIGURED',
  detail=jsonb_build_object('kind','schedule_instructor_agreement','person_id',d->'person_id','discipline_id',discipline,'format',format_name,'starts_at',at_time)::text;end if;
  end if;
  result:=result||jsonb_build_array(d||jsonb_build_object('agreement_id',agreement));
 end loop;
 return result;
end$function$;
