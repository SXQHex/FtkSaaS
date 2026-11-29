begin;

create function pg_temp.change_rule(body text, target regprocedure, old_text text, new_text text)
returns text language plpgsql as $change$
begin
 if array_length(string_to_array(body,old_text),1) <> 2 then
  raise exception 'Unexpected definition of % at %', target,left(old_text,96);
 end if;
 return replace(body,old_text,new_text);
end $change$;

-- Intersect future effective policy intervals with each ordinary booking interval.
create function private.request_window_assessment(org uuid, center uuid, requested timestamptz, checked_at timestamptz)
returns jsonb language sql stable set search_path='' as $$
 with boundaries as (
  select checked_at as at
  union select effective_at from core.policy_versions
  where org_id=org and key='reservation_window' and (scope_center_id is null or scope_center_id=center)
    and effective_at>checked_at and effective_at<requested
 ), spans as (
  select at,lead(at,1,requested) over(order by at) until_at from boundaries
 ), windows as (
  select p.id,greatest(s.at,requested-make_interval(mins=>(p.value->>'opens_minutes_before')::int)) opens,
   least(s.until_at,requested-make_interval(mins=>(p.value->>'closes_minutes_before')::int)) closes
  from spans s cross join lateral private.policy_at(org,center,'reservation_window',s.at) p
 ), booking as (select count(id) configured,min(opens) filter(where id is not null and opens<closes) first_at from windows)
 select jsonb_build_object('requested_start',requested,'request_state',
  case when q.id is null then 'unconfigured' when checked_at >= requested-make_interval(mins=>(q.value->>'opens_minutes_before')::int)
   and checked_at < requested-make_interval(mins=>(q.value->>'closes_minutes_before')::int) then 'open' else 'closed' end,
  'booking_state',case when configured=0 then 'unconfigured' when first_at is null then 'closed'
   when first_at=checked_at then 'open' else 'opens_later' end,'next_booking_at',first_at)
 from booking cross join lateral private.policy_at(org,center,'request_window',checked_at) q;
$$;

revoke all on function private.request_window_assessment(uuid,uuid,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function private.request_window_assessment(uuid,uuid,timestamptz,timestamptz) to service_role;

create function private.wait_offer_minutes(org uuid, center uuid, at_time timestamptz, out policy_id uuid, out minutes integer)
returns record language sql stable set search_path='' as $$
 select p.id,(p.value->>'value')::int from private.policy_at(org,center,'waitlist_offer_minutes',at_time) p
 where (p.value->>'value')::numeric between 1 and 2147483647;
$$;

revoke all on function private.wait_offer_minutes(uuid,uuid,timestamptz) from public, anon, authenticated;
grant execute on function private.wait_offer_minutes(uuid,uuid,timestamptz) to service_role;

create function private.capacity_counts(org uuid,sid uuid,category text,at_time timestamptz,
 out total bigint,out matching bigint) returns record language sql stable set search_path='' as $$
 select count(*),count(*) filter(where h.booking_category=category)
 from (
  select booking_category from core.reservations where org_id=org and session_id=sid and state='active'
  union all select booking_category from core.seat_offers where org_id=org and session_id=sid and state='active' and expires_at>at_time
  union all select booking_category from core.trial_offers where org_id=org and session_id=sid and state='active' and expires_at>at_time
 ) h;
$$;

revoke all on function private.capacity_counts(uuid,uuid,text,timestamptz) from public, anon, authenticated;
grant execute on function private.capacity_counts(uuid,uuid,text,timestamptz) to service_role;

do $migration$
declare target regprocedure := 'private.validate_policy(text,jsonb)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$ if expected='window' and$before$,
$after$ if k='waitlist_offer_minutes' and (coalesce((v->>'value')::numeric,0) not between 1 and 2147483647
   or (v->>'value')::numeric <> trunc((v->>'value')::numeric)) then perform private.fail('VALIDATION_FAILED');end if;
 if expected='window' and coalesce((v->>'closed')::boolean,false) is distinct from
    ((v->>'opens_minutes_before')::bigint=(v->>'closes_minutes_before')::bigint) then perform private.fail('VALIDATION_FAILED');end if;
 if expected='window' and$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.p01_requests_page(jsonb,uuid,uuid,uuid)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$ if r ? 'catalog' then return$before$,
$after$ if r ? 'requested_start' then
  if r->>'operation'<>'lesson_request_create_v1' or ((r#>'{selector,key}')-'requested_start')<>'{}'::jsonb then perform private.fail('VALIDATION_FAILED');end if;
  return jsonb_build_object('items','[]'::jsonb,'next_cursor',null,'window_assessment',
    private.request_window_assessment(org,center,(r->>'requested_start')::timestamptz,statement_timestamp()));
 end if;
 if r ? 'catalog' then return$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.p01_wait_command(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[])'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$  perform private.p01_wait_window(org,s);
  select * into w from core.waitlist_entries where org_id=org and id=o.entry_id$before$,
$after$  if op='seat_offer_accept_v1' then perform private.p01_wait_window(org,s);end if;
  select * into w from core.waitlist_entries where org_id=org and id=o.entry_id$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.p01_jobs_claim(uuid,uuid[],integer)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$coalesce((select duration_policy.id::text from private.policy_at(p_org,s.center_id,'waitlist_offer_minutes',clock_timestamp()) duration_policy),'unconfigured')$before$,
$after$duration.policy_id::text$after$);
 sql := pg_temp.change_rule(sql,target,
$before$  where s.org_id=p_org and s.state='planned' and p.value$before$,
$after$  join lateral private.wait_offer_minutes(p_org,s.center_id,statement_timestamp()) duration on duration.minutes is not null
  where s.org_id=p_org and s.state='planned' and p.value$after$);
 sql := pg_temp.change_rule(sql,target,
$before$group by s.id,p.id$before$,
$after$group by s.id,p.id,duration.policy_id$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.p01_worker_execute(text,jsonb,uuid[])'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$entity_id:=s.id;subject:='sessions';close_at:=private.p01_wait_window(org,s);$before$,
$after$entity_id:=s.id;subject:='sessions';$after$);
 sql := pg_temp.change_rule(sql,target,
$before$   select (p.value->>'value')::int into minutes from private.policy_at(org,s.center_id,'waitlist_offer_minutes',clock_timestamp()) p;
   if minutes is null or minutes<=0 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
$before$,
$after$   select d.minutes into minutes from private.wait_offer_minutes(org,s.center_id,statement_timestamp()) d;
   if minutes is not null then
   close_at:=private.p01_wait_window(org,s);
$after$);
 sql := pg_temp.change_rule(sql,target,
$before$   end loop;
   pid:=null;$before$,
$after$   end loop;
   end if;
   pid:=null;$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.p01_wait_page(jsonb,uuid,uuid,uuid)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$jsonb_build_object('subscriber_number',private.subscriber_number(org,w.person_id),'offers'$before$,
$after$jsonb_build_object('awaiting_offer_policy',w.state='waiting' and (select d.minutes is null from private.wait_offer_minutes(org,w.center_id,statement_timestamp()) d),'subscriber_number',private.subscriber_number(org,w.person_id),'offers'$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.capacity_check(uuid,uuid,text,boolean)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$n:=private.capacity_holds(org,sid);$before$,
$after$select h.total,h.matching into n,used from private.capacity_counts(org,sid,category,clock_timestamp()) h;$after$);
 sql := pg_temp.change_rule(sql,target,
$before$used:=private.capacity_holds(org,sid,category);cat_limit:=$before$,
$after$cat_limit:=$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.capacity_holds(uuid,uuid,text)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$ select (select count(*) from core.reservations r where r.org_id=org and r.session_id=sid and r.state='active' and (category is null or r.booking_category=category))
 +(select count(*) from core.seat_offers o where o.org_id=org and o.session_id=sid and o.state='active' and o.expires_at>clock_timestamp() and (category is null or o.booking_category=category))
 +(select count(*) from core.trial_offers o where o.org_id=org and o.session_id=sid and o.state='active' and o.expires_at>clock_timestamp() and (category is null or o.booking_category=category))$before$,
$after$ select case when category is null then c.total else c.matching end from private.capacity_counts(org,sid,category,clock_timestamp()) c$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$r#>>'{selector,key,lesson_request_id}' is not null then
   -- F09$before$,
$after$(r#>>'{selector,key,lesson_request_id}' is not null or r#>>'{selector,key,requested_start}' is not null) then
   -- F09$after$);
 sql := pg_temp.change_rule(sql,target,
$before$'value',x.value,'effective_at',x.effective_at,'mandatory',x.mandatory,'version',x.version) order by x.key)$before$,
$after$'value',case when x.key in ('request_window','reservation_window') and x.value->>'opens_minutes_before'=x.value->>'closes_minutes_before'
     then x.value||jsonb_build_object('closed',true) else x.value end,
    'effective_at',x.effective_at,'mandatory',x.mandatory,'version',x.version) ||
    case when x.key='waitlist_offer_minutes' then jsonb_build_object('offer_duration_usable',coalesce((x.value->>'value')::numeric between 1 and 2147483647,false))
     else '{}'::jsonb end order by x.key)$after$);
 execute sql;
end $migration$;

drop function pg_temp.change_rule(text,regprocedure,text,text);

notify pgrst, 'reload schema';

commit;
