CREATE OR REPLACE FUNCTION private.capacity_check_locked_session(s core.sessions, category text, override_requested boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 room_limit bigint;
 occupied bigint;
 category_used bigint;
 category_limit bigint;
 delta jsonb := '{}';
begin
 room_limit := private.capacity_room_limit(s.org_id,s.id);
 select h.total,case category when 'male' then h.male when 'leader' then h.male when 'female' then h.female when 'follower' then h.female else 0 end
 into occupied,category_used from private.session_occupancy(s.org_id,s.id,clock_timestamp()) h;
 if room_limit is not null and occupied>=room_limit then
  perform private.fail('CAPACITY_FULL');
 end if;
 if s.category_capacities is not null then
  if category is null or not s.category_capacities ? category then perform private.fail('VALIDATION_FAILED');end if;
  category_limit := (s.category_capacities->>category)::bigint;
  if category_used>=category_limit then
   if not override_requested then perform private.fail('CAPACITY_FULL');end if;
   delta := jsonb_build_object('category',category,'category_limit',category_limit,
    'category_before',category_used,'category_excess',category_used+1-category_limit);
  end if;
 elsif category is not null then
  perform private.fail('VALIDATION_FAILED');
 end if;
 if occupied>=s.nominal then
  if not override_requested then perform private.fail('CAPACITY_FULL');end if;
  delta := delta || jsonb_build_object('total_limit',s.nominal,'total_before',occupied,'total_excess',occupied+1-s.nominal);
 end if;
 return delta || jsonb_build_object('room_limit',room_limit);
end$function$;
