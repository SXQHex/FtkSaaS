CREATE OR REPLACE FUNCTION private.schedule_write(org uuid, rows_data jsonb, ids uuid[], offset_i integer)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare split jsonb;d jsonb;e jsonb;s core.sessions;a core.session_assignments;idx int:=offset_i;old_times jsonb:='[]';q record;at_time timestamptz;
begin
 perform private.starter_schedule_write_guard(org,rows_data);
 split:=private.schedule_offer_rows(org,rows_data);
 rows_data:=coalesce(split->'rows',rows_data);
 -- Finish every session update before recomputing shared quota buckets.
 for d in select x from jsonb_array_elements(rows_data) x order by x->>'id' loop
  select * into s from core.sessions where org_id=org and id=(d->>'id')::uuid for update;
  if found then
   old_times:=old_times||jsonb_build_array(jsonb_build_object('id',s.id,'starts_at',s.starts_at));
   update core.sessions set work_calendar_exception=case when coalesce((d->>'_touch')::boolean,true) then d->'_work_calendar_exception' else work_calendar_exception end,starts_at=(d->>'starts_at')::timestamptz,ends_at=(d->>'ends_at')::timestamptz,nominal=(d->>'nominal')::bigint,maximum=(d->>'maximum')::bigint,assignment_mode=d->>'assignment_mode',version=version+1 where org_id=org and id=s.id;
  else
   insert into core.sessions(id,org_id,center_id,class_id,program_id,discipline_id,format,starts_at,ends_at,nominal,maximum,state,attendance_state,assignment_mode,work_calendar_exception)
   values((d->>'id')::uuid,org,(d->>'center_id')::uuid,(d->>'class_id')::uuid,(d->>'program_id')::uuid,(d->>'discipline_id')::uuid,d->>'format',(d->>'starts_at')::timestamptz,(d->>'ends_at')::timestamptz,(d->>'nominal')::bigint,(d->>'maximum')::bigint,'planned','open',d->>'assignment_mode',d->'_work_calendar_exception');
  end if;
  update core.sessions set category_capacities=nullif(d->'category_capacities','null'::jsonb),maximum=nominal where org_id=org and id=(d->>'id')::uuid;
 end loop;
 for d in select x from jsonb_array_elements(rows_data) x order by x->>'id' loop
  if not coalesce((d->>'_touch')::bool,true) then continue;end if;
  update core.session_assignments a set state='inactive',version=version+1 where a.org_id=org and a.session_id=(d->>'id')::uuid and a.state='active'
   and not exists(select 1 from jsonb_array_elements(d->'assignments') n where (n->>'person_id')::uuid=a.person_id and n->>'duty'=a.duty);
  for e in select x from jsonb_array_elements(d->'assignments') x loop
   select * into a from core.session_assignments x where x.org_id=org and x.session_id=(d->>'id')::uuid and x.person_id=(e->>'person_id')::uuid and x.duty=e->>'duty' order by x.created_at desc,x.id desc limit 1 for update;
   if found then
    update core.session_assignments set state='active',agreement_id=(e->>'agreement_id')::uuid,origin_class_assignment_id=(e->>'origin_class_assignment_id')::uuid,version=version+1 where org_id=org and id=a.id;
   else
    insert into core.session_assignments(id,org_id,center_id,session_id,person_id,duty,agreement_id,origin_class_assignment_id,state)
    values(private.new_id(ids,idx),org,(d->>'center_id')::uuid,(d->>'id')::uuid,(e->>'person_id')::uuid,e->>'duty',(e->>'agreement_id')::uuid,(e->>'origin_class_assignment_id')::uuid,'active');idx:=idx+1;
   end if;
  end loop;
  update core.resource_bookings set state='inactive',version=version+1 where org_id=org and session_id=(d->>'id')::uuid and state='active';
  for e in select x from jsonb_array_elements(private.schedule_resources(d)) x loop
   insert into core.resource_bookings(id,org_id,center_id,session_id,resource_kind,resource_id,starts_at,ends_at,state,duty_assignment)
   values(private.new_id(ids,idx),org,(d->>'center_id')::uuid,(d->>'id')::uuid,e->>'kind',(e->>'id')::uuid,(d->>'starts_at')::timestamptz,(d->>'ends_at')::timestamptz,'active',(e->>'duty_assignment')::bool);idx:=idx+1;
  end loop;
 end loop;
 for q in select distinct a.sale_id,v.session_id from core.entitlement_allocations a join core.reservations v on v.org_id=a.org_id and v.id=a.reservation_id
  where a.org_id=org and a.state in ('reserved','consumed') and v.session_id in(select (n->>'id')::uuid from jsonb_array_elements(rows_data) n join jsonb_array_elements(old_times) o on n->>'id'=o->>'id' where (n->>'starts_at')::timestamptz<>(o->>'starts_at')::timestamptz) order by a.sale_id,v.session_id loop
  select (n->>'starts_at')::timestamptz into at_time from jsonb_array_elements(old_times) n where (n->>'id')::uuid=q.session_id;
  if at_time is not null then perform private.ensure_quota(org,q.sale_id,at_time,private.new_id(ids,idx));idx:=idx+1;end if;
  select starts_at into at_time from core.sessions where org_id=org and id=q.session_id;
  perform private.ensure_quota(org,q.sale_id,at_time,private.new_id(ids,idx));idx:=idx+1;
 end loop;
 -- Keep the original offer and decision version. Only room metadata follows a move.
 if exists(select from jsonb_array_elements(rows_data) x where x?'_room_only') then
  with moved as materialized (
   select x->>'id' sid,coalesce((select jsonb_agg(y->'id' order by y->>'id') from jsonb_array_elements(x->'resources') y where y->>'kind'='room'),'[]') rooms
    from jsonb_array_elements(rows_data) x where x?'_room_only'
  )
  update private.instructor_offers z set sessions=(
   select jsonb_agg(case when m.sid is null then item else jsonb_set(item,'{room_ids}',m.rooms) end order by n)
   from jsonb_array_elements(z.sessions) with ordinality t(item,n) left join moved m on m.sid=item->>'session_id')
  where z.org_id=org and z.state='pending' and exists(select from moved m where z.sessions @> jsonb_build_array(jsonb_build_object('session_id',m.sid)));
 end if;
 perform private.schedule_send_offers(org,split->'offers');
 return idx;
end$function$;
