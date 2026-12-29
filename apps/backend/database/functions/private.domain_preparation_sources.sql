CREATE OR REPLACE FUNCTION private.domain_preparation_sources(r jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare local jsonb;field text;origin private.center_domain_preparation_origins;result jsonb:='{}';source jsonb;
begin
 select values into local from private.frontend_settings where scope_key='center:'||(r->>'org_id')::uuid||':'||(r->>'center_id')::uuid;
 foreach field in array array['availability_templates','package_templates','program_templates','work_calendar'] loop
  select * into origin from private.center_domain_preparation_origins where center_id=(r->>'center_id')::uuid and org_id=(r->>'org_id')::uuid and private.center_domain_preparation_origins.field=field;
  source:=case when not coalesce(local?field,false) then jsonb_build_object('kind','system_default')
   when origin.active and origin.snapshot=local->field then jsonb_build_object('kind','organization_copy','organization_version',origin.organization_version)
   else jsonb_build_object('kind','center_local') end;
  result:=result||jsonb_build_object(field,source);
 end loop;return result;
end$function$;
