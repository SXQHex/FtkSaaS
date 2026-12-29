CREATE OR REPLACE FUNCTION private.capacity_request(op text, r jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
 if op='session_create_v1' and not r?'capacity' or op='program_preview_v1' and r#>'{schedule,capacity}' is null then return r;end if;
 if op in ('session_create_v1','replacement_session_create_v1','session_capacity_set_v1') then r:=jsonb_set(r,'{capacity}',private.capacity_input(r->'capacity'));
 elsif op='program_preview_v1' then r:=jsonb_set(r,'{schedule,capacity}',private.capacity_input(r#>'{schedule,capacity}'));
 elsif op='session_change_preview_v1' and r#>'{patch,capacity}' is not null then r:=jsonb_set(r,'{patch,capacity}',private.capacity_input(r#>'{patch,capacity}'));end if;
 return r;
end$function$;
