CREATE OR REPLACE FUNCTION private.capacity_holds(org uuid, sid uuid, category text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select case when category is null then h.total when category in ('male','leader') then h.male
             when category in ('female','follower') then h.female else 0 end
 from private.session_occupancy(org,sid,clock_timestamp()) h;
$function$;
