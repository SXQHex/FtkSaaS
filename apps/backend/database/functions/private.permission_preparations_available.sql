CREATE OR REPLACE FUNCTION private.permission_preparations_available(org uuid, center uuid, person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare doc private.frontend_settings;scope text;value jsonb;source jsonb;result jsonb:='[]';
begin
 if center is null or not private.is_manager(org,person,center) or not private.center_accessible(org,center) or not private.permission_preparation_licensed(org) then return result;end if;
 foreach scope in array array['center','organization'] loop
  select * into doc from private.frontend_settings where scope_key=case scope when 'center' then 'center:'||org||':'||center else 'organization:'||org end;
  for value in select * from jsonb_array_elements(coalesce(private.settings_effective_values(doc.scope_key,doc.values)->'permission_templates','[]')) loop
   begin perform private.permission_preparation_validate(value,org);exception when sqlstate 'P0001' then continue;end;
   source:=jsonb_build_object('scope',scope,'key',value->>'key','version',doc.version)||case when scope='center' then jsonb_build_object('center_id',center) else '{}'::jsonb end;
   result:=result||jsonb_build_array(jsonb_build_object('source',source,'template',value));
  end loop;
 end loop;return result;
end$function$;
