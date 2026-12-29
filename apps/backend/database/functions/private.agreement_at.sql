CREATE OR REPLACE FUNCTION private.agreement_at(org uuid, center uuid, person uuid, discipline uuid, format_name text, at_time timestamp with time zone, known_at timestamp with time zone DEFAULT 'infinity'::timestamp with time zone)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select a.id from core.instructor_agreements a
 where a.org_id=org and a.center_id=center and private.p07_same_person(org,a.person_id,person) and a.discipline_id=discipline and a.format=format_name
 and not a.session_only and a.state='active' and a.valid_from<=at_time and (a.valid_until is null or at_time<a.valid_until) and coalesce(a.published_at,a.created_at)<=known_at
 and not exists(select 1 from core.instructor_agreements n where n.org_id=org and n.supersedes_id=a.id and n.valid_from<=at_time and coalesce(n.published_at,n.created_at)<=known_at)
 order by a.valid_from desc,a.version desc,a.id limit 1
$function$;
