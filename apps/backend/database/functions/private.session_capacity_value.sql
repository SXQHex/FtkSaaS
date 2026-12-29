CREATE OR REPLACE FUNCTION private.session_capacity_value(nominal bigint, categories jsonb, held bigint, male bigint, female bigint, room bigint)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object(
  'total',$1,'categories',$2,'held',$3,
  'remaining',greatest(0,least($1,$6)-$3),
  'category_held',case when $2 is not null and $2?'leader' then jsonb_build_object('leader',$4,'follower',$5)
    when $2 is not null then jsonb_build_object('male',$4,'female',$5) end,
  'category_remaining',case when $2?'leader' then jsonb_build_object(
    'leader',greatest(0,($2->>'leader')::bigint-$4),'follower',greatest(0,($2->>'follower')::bigint-$5))
    when $2 is not null then jsonb_build_object(
    'male',greatest(0,($2->>'male')::bigint-$4),
    'female',greatest(0,($2->>'female')::bigint-$5)) end,
  'room_capacity',$6)
$function$;
