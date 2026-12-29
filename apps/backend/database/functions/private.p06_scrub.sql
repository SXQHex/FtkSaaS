CREATE OR REPLACE FUNCTION private.p06_scrub(value jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
 if jsonb_typeof(value)='object' then
  select coalesce(jsonb_object_agg(k,private.p06_scrub(v)),'{}'::jsonb) into result
   from jsonb_each(value) e(k,v)
   where k not in ('token','password','secret','bot_proof','sealed_token','authorization','tax_office','tax_identifier','logo_image','photo','gender','birth_date','preferred_role');
  return result;
 elsif jsonb_typeof(value)='array' then
  select coalesce(jsonb_agg(private.p06_scrub(v) order by n),'[]'::jsonb) into result
   from jsonb_array_elements(value) with ordinality e(v,n);
  return result;
 end if;
 return value;
end$function$;
