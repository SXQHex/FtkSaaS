CREATE OR REPLACE FUNCTION private.starter_validate_scope(org uuid, center uuid, scope jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare target uuid;kind text;
begin
 if scope is null or jsonb_typeof(scope)<>'object' or jsonb_typeof(scope->'student_person_ids') is distinct from 'array' then perform private.fail('VALIDATION_FAILED');end if;
 if not exists(select 1 from core.centers c where c.org_id=org and c.id=center and c.state='active') then perform private.fail('VALIDATION_FAILED');end if;
 if jsonb_array_length(scope->'student_person_ids')>100 or jsonb_array_length(scope->'student_person_ids')<>(select count(distinct value) from jsonb_array_elements_text(scope->'student_person_ids')) then perform private.fail('VALIDATION_FAILED');end if;
 if exists(select 1 from jsonb_array_elements_text(scope->'student_person_ids') x where not exists(select 1 from private.person_center_relationships r where r.org_id=org and r.center_id=center and r.person_id=x.value::uuid and r.kind='student' and r.state='active')) then perform private.fail('VALIDATION_FAILED');end if;
 if scope->>'room_id' is not null and not exists(select 1 from core.rooms r where r.org_id=org and r.center_id=center and r.id=(scope->>'room_id')::uuid and r.state='active') then perform private.fail('VALIDATION_FAILED');end if;
 if scope->>'discipline_id' is not null and not exists(select 1 from core.center_disciplines d join core.disciplines r on r.org_id=d.org_id and r.id=d.discipline_id where d.org_id=org and d.center_id=center and d.discipline_id=(scope->>'discipline_id')::uuid and d.state='active' and r.state='active') then perform private.fail('VALIDATION_FAILED');end if;
 if scope->>'instructor_id' is not null and not private.starter_instructor_active(org,center,(scope->>'instructor_id')::uuid) then perform private.fail('VALIDATION_FAILED');end if;
 -- A nonempty resource family requires an explicit retained resource; no hidden first-row selection.
 if exists(select 1 from (values ('room_id','rooms'),('discipline_id','disciplines'),('instructor_id','instructors')) f(id_field,family)
  where scope->>f.id_field is null and jsonb_array_length(private.downgrade_resource_rows(org,center,f.family,null))>0)
  then perform private.fail('VALIDATION_FAILED');end if;
end$function$;
