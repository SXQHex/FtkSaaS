CREATE OR REPLACE FUNCTION private.center_preparation_copy()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare template private.frontend_settings;duration int;
begin
 select * into template from private.frontend_settings where scope_key='organization:'||new.org_id;
 duration:=coalesce((template.values->>'program_duration_minutes')::int,50);
 insert into private.frontend_settings(scope_key,scope,values,version)
 values('center:'||new.org_id||':'||new.id,'center',jsonb_build_object('program_duration_minutes',duration),0);
 insert into private.center_preparation_origins(center_id,org_id,organization_version,duration_minutes)
 values(new.id,new.org_id,coalesce(template.version,0),duration);
 return new;
end$function$;
