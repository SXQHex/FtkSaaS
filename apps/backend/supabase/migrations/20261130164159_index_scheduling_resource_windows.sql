begin;

create extension if not exists btree_gist with schema extensions;
create index resource_bookings_active_window on core.resource_bookings
 using gist (org_id, resource_kind, resource_id, tstzrange(starts_at,ends_at,'[)'))
 where state='active';

create index availability_rules_active_resource on core.availability_rules
 (org_id,center_id,resource_kind,resource_id,valid_from) where state='active';
create index availability_exceptions_active_resource on core.availability_exceptions
 (org_id,center_id,resource_kind,resource_id,starts_at) where state='active';

-- The same instructor can work in different centers. Only availability policy
-- is center-specific. A booking ending at the next start leaves that time free.
do $migration$
declare change record; definition text;
begin
 for change in select * from (values
  ('private.schedule_validate(uuid,uuid,jsonb)'::regprocedure,
   $old$b.starts_at<end_time and b.ends_at>at_time$old$,
   $new$tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(at_time,end_time,'[)')$new$, 1),
  ('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure,
   $old$and state='active' and starts_at<(r#>>'{interval,ends_at}')::timestamptz and ends_at>(r#>>'{interval,starts_at}')::timestamptz$old$,
   $new$and state='active' and tstzrange(starts_at,ends_at,'[)') && tstzrange((r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz,'[)')$new$, 2),
  ('private.p07_merge_conflicts(uuid,uuid,uuid)'::regprocedure,
   $old$b.starts_at<a.ends_at and b.ends_at>a.starts_at$old$,
   $new$tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(a.starts_at,a.ends_at,'[)')$new$, 1)
 ) as patches(target, old_sql, new_sql, matches)
 loop
  definition:=pg_get_functiondef(change.target);
  if cardinality(string_to_array(definition,change.old_sql))<>1+change.matches then
   raise exception 'Unexpected resource overlap predicate in %',change.target;
  end if;
  execute replace(definition,change.old_sql,change.new_sql);
 end loop;
end
$migration$;
commit;
