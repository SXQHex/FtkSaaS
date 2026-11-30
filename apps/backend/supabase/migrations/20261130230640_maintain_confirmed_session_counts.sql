begin;

-- Serialize the initial copy with reservation writes. Reads remain available.
lock table core.reservations in share row exclusive mode;

create table private.session_booking_counts (
 org_id uuid not null,session_id uuid not null,
 active_count bigint not null,completed_count bigint not null,male_count bigint not null,female_count bigint not null,
 primary key(org_id,session_id),
 foreign key(org_id,session_id) references core.sessions(org_id,id) deferrable initially deferred,
 check (active_count>=0 and completed_count>=0 and male_count>=0 and female_count>=0 and male_count+female_count<=active_count)
);
alter table private.session_booking_counts enable row level security;
alter table private.session_booking_counts force row level security;
revoke all on private.session_booking_counts from public,anon,authenticated;
grant select,insert,update,delete on private.session_booking_counts to service_role;

create view private.reservation_count_source with (security_invoker=true) as
 select org_id,session_id,count(*) filter (where state='active') as active_count,
        count(*) filter (where state='completed') as completed_count,
        count(*) filter (where state='active' and booking_category='male') as male_count,
        count(*) filter (where state='active' and booking_category='female') as female_count
 from core.reservations where state in ('active','completed') group by org_id,session_id;
revoke all on private.reservation_count_source from public,anon,authenticated;
grant select on private.reservation_count_source to service_role;

insert into private.session_booking_counts select * from private.reservation_count_source;

create function private.sync_session_booking_counts() returns trigger
language plpgsql security invoker set search_path='' as $$
declare changes text; delta record; remaining bigint;
begin
 if tg_op='TRUNCATE' then delete from private.session_booking_counts; return null; end if;
 -- Each transition relation is owned by the invoking statement. Group both sides
 -- before locking rows so a batch touches each session once, in primary-key order.
 if tg_op<>'DELETE' then
  changes:='select org_id,session_id,state,booking_category,1 as sign from incoming';
 end if;
 if tg_op<>'INSERT' then
  changes:=concat_ws(' union all ',changes,
   'select org_id,session_id,state,booking_category,-1 as sign from outgoing');
 end if;
 for delta in execute
  'select * from (select org_id,session_id,
    sum(case when state=''active'' then sign else 0 end) a,
    sum(case when state=''completed'' then sign else 0 end) c,
    sum(case when state=''active'' and booking_category=''male'' then sign else 0 end) m,
    sum(case when state=''active'' and booking_category=''female'' then sign else 0 end) f
   from ('||changes||') rows where state in (''active'',''completed'') group by org_id,session_id) totals
   where a<>0 or c<>0 or m<>0 or f<>0 order by org_id,session_id'
 loop
  if least(delta.a,delta.c,delta.m,delta.f)<0 or delta.m+delta.f>delta.a then
   update private.session_booking_counts b set active_count=b.active_count+delta.a,
    completed_count=b.completed_count+delta.c,male_count=b.male_count+delta.m,female_count=b.female_count+delta.f
   where b.org_id=delta.org_id and b.session_id=delta.session_id returning active_count+completed_count into strict remaining;
   if remaining=0 then delete from private.session_booking_counts where org_id=delta.org_id and session_id=delta.session_id; end if;
  else
   insert into private.session_booking_counts as b values(delta.org_id,delta.session_id,delta.a,delta.c,delta.m,delta.f)
   on conflict(org_id,session_id) do update set active_count=b.active_count+excluded.active_count,
    completed_count=b.completed_count+excluded.completed_count,male_count=b.male_count+excluded.male_count,
    female_count=b.female_count+excluded.female_count;
  end if;
 end loop;
 return null;
end $$;
revoke all on function private.sync_session_booking_counts() from public,anon,authenticated;
grant execute on function private.sync_session_booking_counts() to service_role;

create trigger reservation_count_insert after insert on core.reservations
 referencing new table as incoming for each statement execute function private.sync_session_booking_counts();
create trigger reservation_count_update after update on core.reservations
 referencing old table as outgoing new table as incoming for each statement execute function private.sync_session_booking_counts();
create trigger reservation_count_delete after delete on core.reservations
 referencing old table as outgoing for each statement execute function private.sync_session_booking_counts();
create trigger reservation_count_truncate after truncate on core.reservations
 for each statement execute function private.sync_session_booking_counts();

create function private.session_hold_counts(p_org uuid,sids uuid[],at_time timestamptz)
returns table(session_id uuid,reservations bigint,offers bigint,trials bigint,male bigint,female bigint)
language sql stable security invoker set search_path='' as $$
 with holds as (
  select b.session_id,b.active_count reservations,0::bigint offers,0::bigint trials,b.male_count male,b.female_count female
  from private.session_booking_counts b where b.org_id=$1 and b.session_id=any($2) and b.active_count>0
  union all
  select h.session_id,0,count(*) filter(where h.source='seat'),count(*) filter(where h.source='trial'),
   count(*) filter(where h.booking_category='male'),count(*) filter(where h.booking_category='female')
  from private.session_occupancy_sources h
  where h.org_id=$1 and h.session_id=any($2) and h.source<>'reservation' and h.expires_at>$3 group by h.session_id
 )
 select h.session_id,sum(h.reservations)::bigint,sum(h.offers)::bigint,sum(h.trials)::bigint,
        sum(h.male)::bigint,sum(h.female)::bigint from holds h group by h.session_id
$$;
revoke all on function private.session_hold_counts(uuid,uuid[],timestamptz) from public,anon,authenticated;
grant execute on function private.session_hold_counts(uuid,uuid[],timestamptz) to service_role;

CREATE OR REPLACE FUNCTION private.session_occupancy(org uuid, sid uuid, at_time timestamp with time zone, OUT total bigint, OUT reservations bigint, OUT offers bigint, OUT trials bigint, OUT male bigint, OUT female bigint)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 select coalesce(h.reservations,0),coalesce(h.offers,0),coalesce(h.trials,0),coalesce(h.male,0),coalesce(h.female,0)
 into reservations,offers,trials,male,female
 from (values(1)) anchor(x) left join private.session_hold_counts($1,array[$2],$3) h on true;
 total:=reservations+offers+trials;
end
$function$;

CREATE OR REPLACE FUNCTION private.capacity_view(org uuid, sids uuid[], at_time timestamp with time zone)
 RETURNS TABLE(session_id uuid, capacity jsonb)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 return query
 with selected as materialized (
  select s.id,s.org_id,s.center_id,s.nominal,s.category_capacities from core.sessions s
  where s.org_id=$1 and s.id=any($2)
 ), held as (
  select h.session_id,h.reservations+h.offers+h.trials as total,h.male,h.female
  from private.session_hold_counts($1,$2,$3) h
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
$function$;

create function private.calendar_session_summaries(p_org uuid,p_actor uuid,sids uuid[])
returns table(session_id uuid,center_id uuid,summary jsonb)
language sql stable security invoker set search_path='' as $$
 with selected as materialized (
  select s.* from core.sessions s where s.org_id=p_org and s.id=any(sids)
 ), readers as materialized (
  select k.center_id,private.schedule_center_reader(p_org,p_actor,k.center_id) as reads_all
  from (select distinct s.center_id from selected s) k where private.center_accessible(p_org,k.center_id)
 ), plan as materialized (
  select private.current_plan_name(p_org) is distinct from 'starter' as unrestricted
 )
 select s.id,s.center_id,jsonb_build_object('state',s.state,'attendance_state',s.attendance_state,'version',s.version,
  'format',s.format,'class_id',s.class_id,'assignments',coalesce((
   select jsonb_agg(jsonb_build_object('person_id',a.person_id,'duty',a.duty) order by a.person_id,a.duty)
   from core.session_assignments a where a.org_id=p_org and a.center_id=s.center_id and a.session_id=s.id and a.state='active'
  ),'[]'::jsonb)) || case when duty.duty is null then '{}'::jsonb
    when private.member_summary_enabled(p_org,array['session_get_v1'],
     jsonb_build_object('org_id',p_org,'center_id',s.center_id,'session_id',s.id))
    then jsonb_build_object('actor_class_duty',jsonb_build_object('duty',duty.duty)) else '{}'::jsonb end
 from selected s join readers z on z.center_id=s.center_id cross join plan
 left join lateral (
  select ca.duty
  from core.class_assignments ca
  where ca.org_id=s.org_id and ca.center_id=s.center_id and ca.class_id=s.class_id
   and ca.person_id=p_actor and ca.state='active' and private.has_role(p_org,p_actor,ca.duty,s.center_id)
   and (s.assignment_mode='legacy' or exists (
    select 1 from core.session_assignments a
    where a.org_id=s.org_id and a.center_id=s.center_id and a.session_id=s.id and a.person_id=ca.person_id
     and a.duty=ca.duty and a.origin_class_assignment_id=ca.id and a.state='active'
   ))
  order by (ca.duty='instructor') desc,ca.duty limit 1
 ) duty on true
 where (z.reads_all or private.session_participant_reader(p_org,p_actor,s.id))
  and (plan.unrestricted or private.starter_session_allowed(p_org,s.id,false))
$$;
revoke all on function private.calendar_session_summaries(uuid,uuid,uuid[]) from public,anon,authenticated;
grant execute on function private.calendar_session_summaries(uuid,uuid,uuid[]) to service_role;

CREATE OR REPLACE FUNCTION private.calendar_session_summary(p_org uuid, p_actor uuid, p_center uuid, p_session uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
select s.summary from private.calendar_session_summaries($1,$2,array[$4]) s where s.center_id=$3
$function$;

do $migration$
declare
 source text:=pg_get_functiondef('private.schedule_page'::regproc);
 prior text;
begin
 prior:=$prior$  select coalesce(jsonb_agg(x||case when s.summary is not null then jsonb_build_object('session_summary',s.summary)
   else '{}'::jsonb end order by n),'[]'::jsonb)
  into items
  from jsonb_array_elements(items) with ordinality t(x,n)
  cross join lateral (select case when x->>'type'='session'
   then private.calendar_session_summary(org,actor,(x->>'center_id')::uuid,(x->>'id')::uuid)
    ||case when r->'include_management_labels'='true'::jsonb
      and private.member_summary_enabled(org,array['session_get_v1'],
       jsonb_build_object('org_id',org,'center_id',x->'center_id','session_id',x->'id'))
     then private.calendar_management_labels(org,actor,(x->>'center_id')::uuid,(x->>'id')::uuid) else '{}'::jsonb end
   end summary offset 0) s;
$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected schedule_page definition';
 end if;
 source:=replace(source,prior,$updated$  with page as materialized (
   select x,n,(x->>'id')::uuid id,(x->>'center_id')::uuid center_id from jsonb_array_elements(items) with ordinality t(x,n)
  )
  select coalesce(jsonb_agg(p.x||case when s.summary is null then '{}'::jsonb else jsonb_build_object('session_summary',
   s.summary||case when coalesce((r->>'include_management_labels')::boolean,false) then
    case when private.member_summary_enabled(org,array['session_get_v1'],
     jsonb_build_object('org_id',org,'center_id',p.center_id,'session_id',p.id))
    then private.calendar_management_labels(org,actor,p.center_id,p.id) else '{}'::jsonb end else '{}'::jsonb end) end order by p.n),'[]'::jsonb)
  into items from page p left join private.calendar_session_summaries(org,actor,
   array(select id from page where x->>'type'='session')) s on p.x->>'type'='session' and s.session_id=p.id and s.center_id=p.center_id;
$updated$);
 prior:=$prior$  )
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected schedule_page definition';
 end if;
 source:=replace(source,prior,$updated$  ), managers as materialized (
   select k.center_id,private.is_manager(org,actor,k.center_id) as enabled
   from (select distinct center_id from page where kind='session') k
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id$updated$);
 prior:=$prior$private.session_management_attention(org,c.id,actor)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected schedule_page definition';
 end if;
 source:=replace(source,prior,$updated$case when c.kind='session' and m.enabled and private.session_needs_instructor(org,c.id)
    then jsonb_build_object('management_attention','instructor_required') else '{}'::jsonb end$updated$);
 prior:=$prior$into items,has_more from page c$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected schedule_page definition';
 end if;
 source:=replace(source,prior,$updated$into items,has_more from page c left join managers m on m.center_id=c.center_id$updated$);
 execute source;
end $migration$;

commit;
