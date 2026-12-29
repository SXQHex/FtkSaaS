begin;
do $edit$
declare edit record;src text;fn regprocedure;
begin
 for edit in select * from (values
  -- Leave binds event duties as it binds lessons. A duty and time the event already holds stay
  -- editable. The center lock orders this check against a leave being saved at the same moment.
  ('execute_operation',$old$  if r->>'event_id' is null then
   if r ? 'expected_version' then perform private.fail('VERSION_CONFLICT');end if;
   insert into core.events($old$,$new$  perform 1 from core.centers where org_id=org and id=center for key share;
  for entry in select * from jsonb_array_elements(event_plan->'duties') loop
   if not exists(select 1 from core.event_assignments a join core.events v on v.org_id=a.org_id and v.id=a.event_id
    where a.org_id=org and a.event_id=(r->>'event_id')::uuid and a.person_id=(entry->>'person_id')::uuid
     and v.starts_at=(r#>>'{interval,starts_at}')::timestamptz and v.ends_at=(r#>>'{interval,ends_at}')::timestamptz) then
    perform private.assert_availability(org,center,'person',(entry->>'person_id')::uuid,(r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz);
   end if;
  end loop;
  if r->>'event_id' is null then
   if r ? 'expected_version' then perform private.fail('VERSION_CONFLICT');end if;
   insert into core.events($new$),
  ('execute_operation',$old$   if p_operation='session_create_v1' then
   perform private.assert_resource(org,center,'person',(entry->>'person_id')::uuid);
   perform private.assert_availability(org,center,'person',(entry->>'person_id')::uuid,(r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz);
   end if;
$old$,''),
  -- Events that already hold the person or room. A center holiday holds none: events may run on it.
  ('studio_impact',' booked bigint; pending bigint; rows_json jsonb;',' booked bigint; pending bigint; rows_json jsonb; events_json jsonb; events_n bigint;'),
  ('studio_impact',$old$ into n,booked,pending,proof,rows_json from facts f;
$old$,$new$ into n,booked,pending,proof,rows_json from facts f;
 with held as (select e.id event_id,e.name,e.state,e.version,e.starts_at,e.ends_at from core.events e
  where e.org_id=o and e.center_id=c and e.state in ('draft','published') and e.attendance_state='open' and e.starts_at<hi and e.ends_at>lo
   and exists(select from core.resource_bookings b where b.org_id=o and b.event_id=e.id
    and b.resource_kind=res->>'kind' and b.resource_id=(res->>'id')::uuid and b.state='active'))
 select count(*),md5(proof||coalesce(string_agg(md5(h::text),'' order by starts_at,event_id),'')),
  (select coalesce(jsonb_agg(to_jsonb(x) order by starts_at,event_id),'[]') from (select * from held order by starts_at,event_id limit 50) x)
 into events_n,proof,events_json from held h;
$new$),
  ('studio_impact',$old$'reservations',booked,$old$,$new$'events',events_json,'events_total',events_n,'reservations',booked,$new$)
 ) x(name,prior,replacement) loop
  select p.oid into strict fn from pg_catalog.pg_proc p where p.pronamespace='private'::regnamespace and p.proname=edit.name;
  src:=pg_get_functiondef(fn);
  if array_length(string_to_array(src,edit.prior),1)<>2 then raise exception 'Unexpected source in %: %',fn,left(edit.prior,70);end if;
  execute replace(src,edit.prior,edit.replacement);
 end loop;
end$edit$;
commit;
