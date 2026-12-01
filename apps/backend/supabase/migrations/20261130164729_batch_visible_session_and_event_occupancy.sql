begin;

create index seat_offers_active_session_expiry on core.seat_offers(org_id,session_id,expires_at)
 where state='active';

-- Confirmed reservations do not expire. The lock holder supplies its own
-- decision time, while a page evaluates all of its offers at one instant.
create view private.session_occupancy_sources with (security_invoker=true) as
 select org_id,session_id,booking_category,'reservation'::text as source,null::timestamptz as expires_at
 from core.reservations where state='active'
 union all
 select org_id,session_id,booking_category,'seat',expires_at from core.seat_offers where state='active'
 union all
 select org_id,session_id,booking_category,'trial',expires_at from core.trial_offers where state='active';
revoke all on private.session_occupancy_sources from public,anon,authenticated;
grant select on private.session_occupancy_sources to service_role;

create or replace function private.session_occupancy(org uuid,sid uuid,at_time timestamptz,
 out total bigint,out reservations bigint,out offers bigint,out trials bigint,out male bigint,out female bigint)
returns record language plpgsql stable security invoker set search_path='' as $$
begin
 select count(*),count(*) filter(where source='reservation'),count(*) filter(where source='seat'),
        count(*) filter(where source='trial'),count(*) filter(where booking_category='male'),
        count(*) filter(where booking_category='female') into total,reservations,offers,trials,male,female
 from private.session_occupancy_sources
 where org_id=$1 and session_id=$2 and (source='reservation' or expires_at>$3);
end
$$;

create function private.session_capacity_value(nominal bigint,categories jsonb,held bigint,male bigint,female bigint,room bigint)
returns jsonb language sql immutable security invoker set search_path='' as $$
 select jsonb_build_object(
  'total',$1,'categories',$2,'held',$3,
  'remaining',greatest(0,$1-$3),
  'category_held',case when $2 is not null then
    jsonb_build_object('male',$4,'female',$5) end,
  'category_remaining',case when $2 is not null then jsonb_build_object(
    'male',greatest(0,($2->>'male')::bigint-$4),
    'female',greatest(0,($2->>'female')::bigint-$5)) end,
  'room_capacity',$6)
$$;
revoke all on function private.session_capacity_value(bigint,jsonb,bigint,bigint,bigint,bigint) from public,anon,authenticated;
grant execute on function private.session_capacity_value(bigint,jsonb,bigint,bigint,bigint,bigint) to service_role;

create function private.capacity_view(org uuid,sids uuid[],at_time timestamptz)
returns table(session_id uuid, capacity jsonb) language plpgsql stable security invoker set search_path='' as $$
begin
 return query
 with selected as materialized (
  select s.id,s.org_id,s.center_id,s.nominal,s.category_capacities from core.sessions s
  where s.org_id=$1 and s.id=any($2)
 ), held as (
  select h.session_id,count(*) as total,count(*) filter(where h.booking_category='male') as male,
         count(*) filter(where h.booking_category='female') as female
  from private.session_occupancy_sources h
  where h.org_id=$1 and h.session_id=any($2) and (h.source='reservation' or h.expires_at>$3)
  group by h.session_id
 ), rooms as (
  select b.session_id,case when bool_or(z.capacity is null) then null else min(z.capacity) end as capacity
  from selected s join core.resource_bookings b
   on b.org_id=s.org_id and b.center_id=s.center_id and b.session_id=s.id and b.resource_kind='room' and b.state='active'
  join core.rooms z on z.org_id=b.org_id and z.center_id=b.center_id and z.id=b.resource_id
  group by b.session_id
 )
 select s.id,private.session_capacity_value(s.nominal,s.category_capacities,coalesce(h.total,0),
  coalesce(h.male,0),coalesce(h.female,0),r.capacity)
 from selected s left join held h on h.session_id=s.id left join rooms r on r.session_id=s.id;
end
$$;

revoke all on function private.capacity_view(uuid,uuid[],timestamptz) from public,anon,authenticated;
grant execute on function private.capacity_view(uuid,uuid[],timestamptz) to service_role;

create or replace function private.capacity_view(org uuid,sid uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
 select private.session_capacity_value(s.nominal,s.category_capacities,h.total,h.male,h.female,(
  select case when bool_or(z.capacity is null) then null else min(z.capacity) end
  from core.resource_bookings b join core.rooms z on z.org_id=b.org_id and z.center_id=b.center_id and z.id=b.resource_id
  where b.org_id=$1 and b.session_id=s.id and b.resource_kind='room' and b.state='active'
 )) into result
 from core.sessions s cross join lateral private.session_occupancy(s.org_id,s.id,clock_timestamp()) h
 where s.org_id=$1 and s.id=$2;
 return result;
end
$$;

-- Retain the existing single-item entry point. The calendar and member page
-- pass the capacity they have already read for visible sessions.
do $member$
declare body text:=pg_get_functiondef('private.member_lesson_item(uuid,uuid,uuid,uuid,boolean)'::regprocedure);
begin
 if cardinality(string_to_array(body,'wait_enabled boolean)'))<>2 or
    cardinality(string_to_array(body,'private.capacity_view(org,sid)'))<>2 then raise exception 'Unexpected member lesson item';end if;
 execute replace(replace(body,'wait_enabled boolean)','wait_enabled boolean, page_capacity jsonb)'),
  'private.capacity_view(org,sid)','page_capacity');
end
$member$;
revoke all on function private.member_lesson_item(uuid,uuid,uuid,uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function private.member_lesson_item(uuid,uuid,uuid,uuid,boolean,jsonb) to service_role;

create or replace function private.member_lesson_item(org uuid,center uuid,actor uuid,sid uuid,wait_enabled boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
 select private.member_lesson_item($1,$2,$3,$4,$5,private.capacity_view($1,$4))
$$;

do $pages$
declare change record; definition text;
begin
 for change in select * from (values
  ('private.schedule_page(text,jsonb,uuid,uuid,uuid)'::regprocedure,
   'private.capacity_view(org,c.id)', 'h.capacity'),
  ('private.schedule_page(text,jsonb,uuid,uuid,uuid)'::regprocedure,
   'into items,has_more from page c;',
   $new$into items,has_more from page c
   left join private.capacity_view(org,array(select id from page where kind='session'),clock_timestamp()) h
    on c.kind='session' and h.session_id=c.id;$new$),
  ('private.member_lesson_discovery(jsonb,uuid,uuid,uuid,uuid)'::regprocedure,
   'private.member_lesson_item(org,center,actor,v.id,wait_enabled)', 'private.member_lesson_item(org,center,actor,v.id,wait_enabled,h.capacity)'),
  ('private.member_lesson_discovery(jsonb,uuid,uuid,uuid,uuid)'::regprocedure,
   'into items,has_more from page v;',
   $new$into items,has_more from page v join private.capacity_view(org,array(select id from page),clock_timestamp()) h
    on h.session_id=v.id;$new$)
 ) as changes(target,old_sql,new_sql)
 loop
  definition:=pg_get_functiondef(change.target);
  if cardinality(string_to_array(definition,change.old_sql))<>2 then raise exception 'Unexpected page in %',change.target;end if;
  execute replace(definition,change.old_sql,change.new_sql);
 end loop;
end
$pages$;

do $events$
declare
 definition text:=pg_get_functiondef('private.event_directory(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 old_sql text:=$old$ select coalesce(jsonb_agg(private.event_view(org,e.id)||case when summary_requested then jsonb_build_object('active_registration_count',(
  select count(*) from core.event_registrations v where v.org_id=org and v.center_id=e.center_id and v.event_id=e.id and v.state='active')) else '{}'::jsonb end order by e.starts_at,e.id),'[]') into items
 from (select * from private.event_directory_scope(r,org,center,actor) e where (status_name='all' or e.state=status_name)
  and (last_id is null or (e.starts_at,e.id)>(last_at,last_id)) order by e.starts_at,e.id limit lim+1) e;
 if jsonb_array_length(items)>lim then
  items:=items-lim;token:=$old$;
 new_sql text:=$new$ with visible as materialized (
  select e.id,e.center_id,e.starts_at from private.event_directory_scope(r,org,center,actor) e where (status_name='all' or e.state=status_name)
   and (last_id is null or (e.starts_at,e.id)>(last_at,last_id)) order by e.starts_at,e.id limit lim+1
 ), page as materialized (select * from visible order by starts_at,id limit lim), held as (
  select v.event_id,count(*) as total from page e join core.event_registrations v
   on v.org_id=org and v.center_id=e.center_id and v.event_id=e.id and v.state='active'
  where summary_requested group by v.event_id
 )
 select coalesce(jsonb_agg(private.event_view(org,e.id)||case when summary_requested then
  jsonb_build_object('active_registration_count',coalesce(h.total,0)) else '{}'::jsonb end order by e.starts_at,e.id),'[]'),
  (select count(*)>lim from visible) into items,has_more from page e left join held h on h.event_id=e.id;
 if has_more then
  token:=$new$;
begin
 if cardinality(string_to_array(definition,old_sql))<>2 or cardinality(string_to_array(definition,'items jsonb;'))<>2 then
  raise exception 'Unexpected event directory page';end if;
 execute replace(replace(definition,'items jsonb;','items jsonb;has_more boolean;'),old_sql,new_sql);
end
$events$;
commit;
