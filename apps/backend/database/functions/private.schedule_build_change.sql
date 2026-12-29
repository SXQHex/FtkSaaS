CREATE OR REPLACE FUNCTION private.schedule_build_change(org uuid, center uuid, r jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare anchor core.sessions;s core.sessions;p jsonb:=r->'patch';row_data jsonb;rows_data jsonb:='[]';tz text;delta interval;duration interval;new_local timestamp;new_start timestamptz;off int;
begin
 select * into anchor from core.sessions where org_id=org and center_id=center and id=(r->>'session_id')::uuid;
 if not found then perform private.fail('NOT_FOUND');end if;
 if length(btrim(r->>'reason'))=0 then perform private.fail('VALIDATION_FAILED');end if;
 if r->>'scope'='this_and_future' and anchor.program_id is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 select v.timezone into tz from core.program_versions v where v.org_id=org and v.center_id=center and v.id=anchor.program_id;
 if tz is null then select timezone into tz from core.centers where org_id=org and id=center;end if;
 if p ? 'interval' then
  if (p#>>'{interval,starts_at}')::timestamptz>=(p#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
  delta:=((p#>>'{interval,starts_at}')::timestamptz at time zone tz)-(anchor.starts_at at time zone tz);
  duration:=(p#>>'{interval,ends_at}')::timestamptz-(p#>>'{interval,starts_at}')::timestamptz;
 end if;
 if exists(select 1 from jsonb_array_elements(coalesce(r->'offset_choices','[]')) x group by x->>'date' having count(*)>1) then perform private.fail('VALIDATION_FAILED');end if;
 for s in select * from core.sessions where org_id=org and center_id=center and (
  id=anchor.id or (r->>'scope'='this_and_future' and program_id=anchor.program_id and (starts_at,id)>(anchor.starts_at,anchor.id) and state='planned' and attendance_state='open' and starts_at>clock_timestamp()))
 order by starts_at,id loop
  row_data:=private.schedule_snapshot(org,s.id);
  row_data:=row_data||jsonb_build_object('_touch',p ? 'interval' or p ? 'resources' or p ? 'assignments');
  if p ? 'interval' then
   if s.id=anchor.id then new_start:=(p#>>'{interval,starts_at}')::timestamptz;
   else
    new_local:=(s.starts_at at time zone tz)+delta;
    select (x->>'offset_minutes')::int into off from jsonb_array_elements(coalesce(r->'offset_choices','[]')) x where (x->>'date')::date=new_local::date;
    new_start:=private.schedule_local_instant(new_local,tz,off);
   end if;
   row_data:=row_data||jsonb_build_object('starts_at',new_start,'ends_at',new_start+duration);
  end if;
  if p ? 'resources' then
   if p-'resources'='{}'::jsonb and row_data->'resources' is distinct from p->'resources'
    and (select jsonb_agg(x order by x) from jsonb_array_elements(row_data->'resources') x where x->>'kind'<>'room')
      is not distinct from (select jsonb_agg(x order by x) from jsonb_array_elements(p->'resources') x where x->>'kind'<>'room')
    then row_data:=row_data||'{"_room_only":true}'::jsonb;end if;
   row_data:=jsonb_set(row_data,'{resources}',p->'resources');end if;
  if p ? 'assignments' then row_data:=row_data||jsonb_build_object('assignments',p->'assignments','assignment_mode','explicit');end if;
  if p ? 'capacity' then row_data:=row_data||jsonb_build_object('nominal',p#>'{capacity,nominal}','maximum',p#>'{capacity,maximum}','category_capacities',p#>'{capacity,categories}','_capacity_touch',true);end if;
  if row_data->>'assignment_mode'='legacy' and (row_data->>'_touch')::bool then row_data:=jsonb_set(row_data,'{assignment_mode}','"inherit"');end if;
  rows_data:=rows_data||jsonb_build_array(row_data);
 end loop;
 if exists(select 1 from jsonb_array_elements(coalesce(r->'offset_choices','[]')) x where not exists(select 1 from jsonb_array_elements(rows_data) d where ((d->>'starts_at')::timestamptz at time zone tz)::date=(x->>'date')::date)) then perform private.fail('VALIDATION_FAILED');end if;
 -- Explicit instants (including the anchor) must agree with any supplied local offset choice.
 for row_data in select d from jsonb_array_elements(rows_data) d loop
  new_start:=(row_data->>'starts_at')::timestamptz;
  select (x->>'offset_minutes')::int into off from jsonb_array_elements(coalesce(r->'offset_choices','[]')) x where (x->>'date')::date=(new_start at time zone tz)::date;
  if off is not null and private.schedule_local_instant(new_start at time zone tz,tz,off)<>new_start then perform private.fail('VALIDATION_FAILED');end if;
 end loop;
 return jsonb_build_object('class_id',anchor.class_id,'rows',rows_data);
end$function$;
