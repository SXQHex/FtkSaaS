begin;

-- Both predicates use the same effective assignments, including overrides on the lesson.
create or replace function private.starter_session_allowed(org uuid,target uuid,operational boolean default true)
returns boolean language sql stable security invoker set search_path='' as $$
 select private.current_plan_name(org) is distinct from 'starter' or exists (
  select 1 from core.sessions s
  where s.org_id=org and s.id=target and private.center_accessible(org,s.center_id)
   and private.starter_selected(org,'discipline',s.discipline_id)
   and (not operational or (select count(distinct b.resource_id) from core.resource_bookings b
    where b.org_id=org and b.session_id=s.id and (b.state='active' or s.attendance_state='closed') and b.resource_kind='room')=1)
   and not exists(select 1 from core.resource_bookings b where b.org_id=org and b.session_id=s.id
    and (b.state='active' or s.attendance_state='closed' or not operational) and b.resource_kind='room'
    and not private.starter_selected(org,'room',b.resource_id))
   and (with snapshot as materialized (select private.schedule_snapshot(org,s.id)->'assignments' assignments)
    select (not operational or jsonb_array_length(assignments)<=1) and not exists (
     select 1 from jsonb_array_elements(assignments) a where a->>'duty'<>'instructor'
      or (operational and not private.starter_selected(org,'instructor',(a->>'person_id')::uuid))
    ) from snapshot)
 )
$$;

-- Keep the organization fence and student selection on every row. UPDATE validates
-- the distinct sessions of the same statement after the rows have been locked.
create or replace function private.starter_reservation_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform 1 from core.organizations where id=new.org_id for share;
 if private.current_plan_name(new.org_id)='starter' and (new.state='active' or tg_op='UPDATE') then
  perform private.starter_assert_selected(new.org_id,'student',new.person_id);
  if tg_op='INSERT' and not private.starter_session_allowed(new.org_id,new.session_id,true) then
   perform private.fail('PLAN_FEATURE_UNAVAILABLE');
  end if;
 end if;
 return new;
end$$;

create function private.starter_updated_reservation_sessions()
returns trigger language plpgsql security invoker set search_path='' as $$
declare target record;
begin
 for target in
  select distinct n.org_id,n.session_id,n.state<>'cancelled' operational
  from updated_reservations n left join previous_reservations o on o.id=n.id
  -- Approved identity-only merges precede the transfer of instructor references.
  where not coalesce(n.person_id<>o.person_id
   and to_jsonb(n)-'person_id'-'version'=to_jsonb(o)-'person_id'-'version',false)
 loop
  if not private.starter_session_allowed(target.org_id,target.session_id,target.operational) then
   perform private.fail('PLAN_FEATURE_UNAVAILABLE');
  end if;
 end loop;
 return null;
end$$;

revoke all on function private.starter_updated_reservation_sessions() from public,anon,authenticated;
grant execute on function private.starter_updated_reservation_sessions() to service_role;
create trigger starter_updated_reservation_sessions after update on core.reservations
referencing old table as previous_reservations new table as updated_reservations
for each statement execute function private.starter_updated_reservation_sessions();

-- Reuse rows that attendance already locked. Other callers keep the ID entry point.
create function private.lesson_row_eligibility(org uuid,v core.reservations,s core.sessions)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare l jsonb; reason text; pol core.policy_versions; allowed boolean:=true;
begin
 if v.id is not null and (v.org_id is distinct from org or (s.id is not null and
  (s.org_id is distinct from org or s.id is distinct from v.session_id or s.center_id is distinct from v.center_id))) then
  perform private.fail('NOT_FOUND');
 end if;
 l:=private.lesson_limits(org,v.center_id,v.person_id,s.discipline_id);
 if (l->>'effective_limit')::bigint is not null
  and (l->>'reserved_deficit')::bigint+(l->>'consumed_deficit')::bigint>(l->>'effective_limit')::bigint
  and not private.lesson_protected(org,v.id,'credit_limit_exceeded') then
  allowed:=false; reason:='credit_limit_exceeded';
 end if;
 select * into pol from private.policy_at(org,v.center_id,'debt_participation',clock_timestamp());
 if coalesce((pol.value->>'value')::bool,false) and exists(select 1 from core.debts q
  where q.org_id=org and private.p07_same_person(org,q.person_id,v.person_id) and private.debt_remaining(org,q.id)>0)
  and not private.lesson_protected(org,v.id,'debt_policy') then
  allowed:=false; reason:='debt_policy';
 end if;
 return jsonb_build_object('evaluated_for',clock_timestamp(),'limit',l->'effective_limit','reserved_deficit',l->'reserved_deficit',
  'consumed_deficit',l->'consumed_deficit','this_reservation_counted',exists(select 1 from core.credit_deficits q
  where q.org_id=org and q.reservation_id=v.id and q.state in ('reserved','consumed')),
  'eligible',allowed,'reason',reason,'policy_version_ids',l->'policy_version_ids','center_id',v.center_id,'discipline_id',s.discipline_id,
  'evidence_hash',md5(jsonb_build_object('obligation',private.lesson_obligation(org,v.id),'limits',l,'debt_policy',pol.id)::text));
end$$;
revoke all on function private.lesson_row_eligibility(uuid,core.reservations,core.sessions) from public,anon,authenticated;
grant execute on function private.lesson_row_eligibility(uuid,core.reservations,core.sessions) to service_role;

create or replace function private.lesson_eligibility(org uuid,reservation uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare v core.reservations; s core.sessions;
begin
 select * into v from core.reservations where org_id=org and id=reservation;
 select * into s from core.sessions where org_id=org and id=v.session_id;
 return private.lesson_row_eligibility(org,v,s);
end$$;

do $migration$
declare
 router text:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 dispatch text:=pg_get_functiondef('private.lesson_dispatch(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure);
 row_guard text:=$old$   perform private.starter_request_guard(case when entry->>'result'='blocked' then 'attendance_block_v1' else p_operation end,(r-'entries')||entry,org);
  end loop;$old$;
 vars text:='    rows_to_mark jsonb;';
 row_facts text:='     facts:=private.lesson_eligibility(org,v.id);';
 save_row text:='     update core.reservations set eligibility_snapshot=facts,version=version+1 where org_id=org and id=v.id returning version into ver;';
 save_session text:='    update core.sessions q set version=q.version+marked';
begin
 if cardinality(string_to_array(router,row_guard))<>2 or cardinality(string_to_array(dispatch,vars))<>2
  or cardinality(string_to_array(dispatch,row_facts))<>2 or cardinality(string_to_array(dispatch,save_row))<>2
  or cardinality(string_to_array(dispatch,save_session))<>2 then raise exception 'Unexpected attendance draft validation or write'; end if;
 -- The outer mark request already checked the common session. A mixed batch also
 -- needs the block operation's plan gate and the existing per-entry manager check.
 execute replace(router,row_guard,$new$  end loop;
  if exists(select 1 from jsonb_array_elements(r->'entries') e where e->>'result'='blocked') then
   perform private.starter_request_guard('attendance_block_v1',r-'entries'-'session_id',org);
  end if;$new$);
 dispatch:=replace(dispatch,vars,vars||E'\n    draft_facts jsonb[] := array[]::jsonb[];');
 dispatch:=replace(dispatch,row_facts,'     facts:=private.lesson_row_eligibility(org,v,s);');
 dispatch:=replace(dispatch,save_row,$new$     if batch then
      draft_facts:=array_append(draft_facts,jsonb_build_object('id',v.id,'facts',facts));
     else
$new$||save_row||E'\n     end if;');
 dispatch:=replace(dispatch,save_session,$new$    if batch then
     update core.reservations q set eligibility_snapshot=x.item->'facts',version=q.version+1
     from unnest(draft_facts) as x(item)
     where q.org_id=s.org_id and q.center_id=s.center_id and q.session_id=s.id and q.id=(x.item->>'id')::uuid;
    end if;
$new$||save_session);
 execute dispatch;
end$migration$;

commit;
