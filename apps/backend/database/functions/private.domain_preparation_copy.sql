CREATE OR REPLACE FUNCTION private.domain_preparation_copy()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare doc private.frontend_settings;field text;copied jsonb:='{}';
begin
 select * into doc from private.frontend_settings where scope_key='organization:'||new.org_id;
 foreach field in array array['availability_templates','package_templates','program_templates','work_calendar'] loop
  if doc.values?field then
   copied:=copied||jsonb_build_object(field,doc.values->field);
   insert into private.center_domain_preparation_origins(center_id,field,org_id,organization_version,snapshot) values(new.id,field,new.org_id,doc.version,doc.values->field);
  end if;
 end loop;
 if copied<>'{}' then
  insert into private.frontend_settings(scope_key,scope,values) values('center:'||new.org_id||':'||new.id,'center',copied)
   on conflict(scope_key) do update set values=private.frontend_settings.values||excluded.values;
 end if;return new;
end$function$;
