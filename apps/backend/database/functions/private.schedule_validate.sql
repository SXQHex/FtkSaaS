CREATE OR REPLACE FUNCTION private.schedule_validate(org uuid, center uuid, rows_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare d jsonb;e jsonb;f jsonb;resolved jsonb:='[]';s core.sessions;r record;sale core.sales;p core.product_versions;at_time timestamptz;end_time timestamptz;quota record;used bigint;
 ids uuid[]:=array(select (x->>'id')::uuid from jsonb_array_elements(rows_data) x);
begin
 for d in select x from jsonb_array_elements(rows_data) x loop
  perform private.starter_schedule_guard(org,d);
  at_time:=(d->>'starts_at')::timestamptz;end_time:=(d->>'ends_at')::timestamptz;
  if (d->>'center_id')::uuid<>center or at_time>=end_time or (d->>'nominal')::bigint<0 or (d->>'maximum')::bigint<(d->>'nominal')::bigint then perform private.fail('VALIDATION_FAILED');end if;
  if at_time<=clock_timestamp() then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if d ? 'expected_version' then
   select * into s from core.sessions where org_id=org and center_id=center and id=(d->>'id')::uuid;
   if not found then perform private.fail('NOT_FOUND');end if;
   if s.version<>(d->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
   if s.actual_started_at is not null or s.state<>'planned' or s.starts_at<=clock_timestamp() then perform private.fail('INVALID_STATE_TRANSITION');end if;
   if s.attendance_state<>'open' then perform private.fail('ATTENDANCE_CLOSED');end if;
  end if;
  if coalesce((d->>'_touch')::bool,true) or coalesce((d->>'_capacity_touch')::bool,false) then
   if d?'expected_version' and (s.category_capacities?'leader') is distinct from (nullif(d->'category_capacities','null')?'leader')
    and (private.capacity_holds(org,s.id)>0 or exists(select from core.waitlist_entries w where w.org_id=org and w.session_id=s.id and w.state='waiting'))
    then perform private.fail('VALIDATION_FAILED');end if;
   if d->'category_capacities' is not null and d->'category_capacities'<>'null'::jsonb then
    perform private.capacity_input(jsonb_build_object('total',d->'nominal','categories',d->'category_capacities'));
    if exists(select 1 from core.reservations v where v.org_id=org and v.session_id=(d->>'id')::uuid and v.state='active' and v.booking_category is null)
     or exists(select 1 from core.seat_offers v where v.org_id=org and v.session_id=(d->>'id')::uuid and v.state='active' and v.expires_at>clock_timestamp() and v.booking_category is null)
     or exists(select 1 from core.trial_offers v where v.org_id=org and v.session_id=(d->>'id')::uuid and v.state='active' and v.expires_at>clock_timestamp() and v.booking_category is null) then perform private.fail('VALIDATION_FAILED');end if;
   end if;
   for e in select x from jsonb_array_elements(d->'resources') x where x->>'kind'='room' loop
    select * into r from core.rooms z where z.org_id=org and z.center_id=center and z.id=(e->>'id')::uuid for update;
    if not found then perform private.fail('NOT_FOUND');end if;
    if r.capacity is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
    used:=case when d?'expected_version' then private.capacity_holds(org,s.id) else 0 end;
    if (d->>'nominal')::bigint>r.capacity or used>r.capacity then
     if not (d?'_room_only') then perform private.fail('CAPACITY_FULL');end if;
     d:=d||jsonb_build_object('room_warning',jsonb_build_object('room_capacity',least(r.capacity,(d#>>'{room_warning,room_capacity}')::bigint),
      'held',used,'total',(d->>'nominal')::bigint));
    end if;
   end loop;
  end if;
  if not exists(select 1 from core.center_disciplines c join core.disciplines z on z.org_id=c.org_id and z.id=c.discipline_id where c.org_id=org and c.center_id=center and c.discipline_id=(d->>'discipline_id')::uuid and c.state='active' and z.state='active') then perform private.fail('NOT_FOUND');end if;
  if d->>'class_id' is not null and not exists(select 1 from core.classes c where c.org_id=org and c.center_id=center and c.id=(d->>'class_id')::uuid and c.discipline_id=(d->>'discipline_id')::uuid and c.state='active') then perform private.fail('NOT_FOUND');end if;
  if coalesce((d->>'_touch')::bool,true) then
   perform private.assert_studio_open(org,center,at_time,end_time);
   if not private.center_work_calendar_contains(org,center,(select values->'work_calendar' from private.frontend_settings where scope_key='center:'||org||':'||center),at_time,end_time) then
    if not d?'_work_calendar_exception' then perform private.fail('RESOURCE_CONFLICT');end if;
    perform private.work_calendar_exception_assert(org,center,(d#>>'{_work_calendar_exception,approved_by}')::uuid,d->'_work_calendar_exception');
   end if;
   if exists(select 1 from jsonb_array_elements(d->'resources') x group by x->>'kind',x->>'id' having count(*)>1) then perform private.fail('VALIDATION_FAILED');end if;
   d:=jsonb_set(d,'{assignments}',private.schedule_resolve_agreements(org,center,(d->>'discipline_id')::uuid,d->>'format',at_time,d->'assignments'));
   for e in select x from jsonb_array_elements(private.schedule_resources(d)) x loop
    perform private.assert_resource(org,center,e->>'kind',(e->>'id')::uuid);
    if not (d?'_room_only' and e->>'kind'='person') then
     perform private.assert_availability(org,center,e->>'kind',(e->>'id')::uuid,at_time,end_time);
    end if;
    if e->>'kind'='person' and exists(select from core.availability_rules a where a.org_id=org and a.center_id=center
     and a.resource_kind='person' and a.resource_id=(e->>'id')::uuid and a.state='active')
     and private.p06_available_seconds(org,center,'person',(e->>'id')::uuid,at_time,end_time)<extract(epoch from end_time-at_time)
    then d:=jsonb_set(d,'{outside_weekly_hours}',coalesce(d->'outside_weekly_hours','[]')||jsonb_build_array(e->'id'));end if;
    if exists(select 1 from core.resource_bookings b where b.org_id=org and b.resource_kind=e->>'kind' and b.resource_id=(e->>'id')::uuid and b.state='active'
     and (b.session_id is null or not b.session_id=any(ids)) and tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(at_time,end_time,'[)')) then perform private.fail('RESOURCE_CONFLICT');end if;
    -- Older session writers did not materialize person bookings. They still participate in conflicts.
    if e->>'kind'='person' and exists(select 1 from core.session_assignments a join core.sessions ss on ss.org_id=a.org_id and ss.id=a.session_id
     where a.org_id=org and a.person_id=(e->>'id')::uuid and a.state='active' and ss.state<>'cancelled' and not ss.id=any(ids) and ss.starts_at<end_time and ss.ends_at>at_time) then perform private.fail('RESOURCE_CONFLICT');end if;
    if e->>'kind'='person' and exists(select 1 from core.class_assignments a join core.sessions ss on ss.org_id=a.org_id and ss.class_id=a.class_id and ss.center_id=a.center_id
     where a.org_id=org and a.person_id=(e->>'id')::uuid and a.state='active' and ss.assignment_mode='legacy' and not a.requires_session_offer and ss.state<>'cancelled' and not ss.id=any(ids) and ss.starts_at<end_time and ss.ends_at>at_time) then perform private.fail('RESOURCE_CONFLICT');end if;
   end loop;
   if exists(select 1 from jsonb_array_elements(d->'assignments') a join core.reservations v on v.org_id=org and v.session_id=(d->>'id')::uuid and v.person_id=(a->>'person_id')::uuid and v.state='active' where a->>'duty'='assistant') then perform private.fail('ASSISTANT_PARTICIPANT_CONFLICT');end if;
   if exists(select 1 from core.seat_offers o where o.org_id=org and o.session_id=(d->>'id')::uuid and o.state='active' and o.expires_at>clock_timestamp() and o.expires_at>at_time) then perform private.fail('OFFER_UNAVAILABLE');end if;
   for r in select a.*,v.person_id from core.entitlement_allocations a join core.reservations v on v.org_id=a.org_id and v.id=a.reservation_id
    where v.org_id=org and v.session_id=(d->>'id')::uuid and v.state='active' and a.state='reserved' order by a.sale_id,a.id loop
    select * into sale from core.sales where org_id=org and id=r.sale_id;
    if (sale.state<>'active' or sale.person_id<>r.person_id or at_time<sale.valid_from or (sale.valid_until is not null and at_time>=sale.valid_until)
     or not private.lesson_scope_matches(org,(d->>'id')::uuid,sale.product_version_id)
     or not exists(select 1 from core.entitlement_accounts a where a.org_id=org and a.sale_id=sale.id and a.state='active')
     or exists(select 1 from core.freezes z where z.org_id=org and z.sale_id=sale.id and z.state in ('scheduled','active','ended') and z.starts_at<=at_time and coalesce(z.actual_end,z.planned_end)>at_time)
    ) and not (private.lesson_protected(org,r.reservation_id) and at_time=(select q.starts_at from core.sessions q where q.org_id=org and q.id=(d->>'id')::uuid)) then perform private.fail('ENTITLEMENT_UNAVAILABLE');end if;
    select * into p from core.product_versions where org_id=org and id=sale.product_version_id;
    if p.kind='timed' and p.quota is not null then
     select * into quota from private.quota_bounds(sale,p.quota,at_time);
     select coalesce(sum(a.quantity),0) into used from core.entitlement_allocations a where a.org_id=org and a.sale_id=sale.id and a.state in ('reserved','consumed')
      and coalesce((select (n->>'starts_at')::timestamptz from jsonb_array_elements(rows_data) n where (n->>'id')::uuid=(select v.session_id from core.reservations v where v.org_id=org and v.id=a.reservation_id)),private.allocation_time(a))>=quota.starts_at
      and coalesce((select (n->>'starts_at')::timestamptz from jsonb_array_elements(rows_data) n where (n->>'id')::uuid=(select v.session_id from core.reservations v where v.org_id=org and v.id=a.reservation_id)),private.allocation_time(a))<quota.ends_at;
     if used>(p.quota->>'limit')::bigint then perform private.fail('QUOTA_EXCEEDED');end if;
    end if;
   end loop;
  end if;
  resolved:=resolved||jsonb_build_array(d);
 end loop;
 -- Compare the proposed batch with itself after excluding its old bookings.
 if exists(select 1 from jsonb_array_elements(resolved) a cross join jsonb_array_elements(resolved) b
  where a->>'id'<b->>'id' and (a->>'starts_at')::timestamptz<(b->>'ends_at')::timestamptz and (a->>'ends_at')::timestamptz>(b->>'starts_at')::timestamptz
  and exists(select 1 from jsonb_array_elements(private.schedule_resources(a)) ar join jsonb_array_elements(private.schedule_resources(b)) br on ar->>'kind'=br->>'kind' and ar->>'id'=br->>'id')) then perform private.fail('RESOURCE_CONFLICT');end if;
 return resolved;
end$function$;
