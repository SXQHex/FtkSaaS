CREATE OR REPLACE FUNCTION private.discipline_presentation_access(op text, r jsonb, org uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
begin
 perform private.discipline_deactivation_access(op,r,org);
 if not r?'presentation' then return;end if;
 if not private.discipline_presentation_valid(r->'presentation',op='center_discipline_set_v1') then perform private.fail('VALIDATION_FAILED');end if;
 if op='center_discipline_set_v1' and r->'presentation'?'description'
  and not coalesce((select (presentation->>'allow_center_description')::boolean from core.disciplines where org_id=org and disciplines.id=(r->>'discipline_id')::uuid),false) then perform private.fail('FORBIDDEN');end if;
end$function$;
