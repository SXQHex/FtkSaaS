CREATE OR REPLACE FUNCTION private.program_preparation_duration(org uuid, center uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce((select (values->>'program_duration_minutes')::int from private.frontend_settings where scope_key='center:'||$1||':'||$2),50)
$function$;
