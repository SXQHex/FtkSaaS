begin;
-- Cron worker redesign, step 2 (shadow mode). User decision, 24 December 2026.
-- Idle ticks used to visit every bound organization and run each lane's full
-- discovery. A due ledger now records when a lane may have work for an
-- organization, written by triggers in the same transaction as the domain write:
--  * every queued outbox job of a lane (retry time, or lease end while running);
--  * p01 seat offer and lesson request expiries and alternative start times;
--  * p07 subscription period end, grace end and scheduled plan changes.
-- Discoveries that depend on the passage of time, policies or live segments
-- (waitlist windows, reminders, automations, p06 maintenance) are covered by a
-- per-organization fallback sweep whose interval lives in one settings row.
-- This migration only observes: ticks still visit every scope exactly as before,
-- and each visit records whether the ledger would have allowed it and whether a
-- job was claimed although the ledger said nothing was due. The gate that skips
-- work comes in a later step, once the shadow counters show no misses.

create table private.ops_due(
 lane text not null check(lane in ('p01','p05','p06','p07')),
 org_id uuid not null,
 kind text not null,
 ref_id uuid not null,
 due_at timestamptz not null,
 marked_at timestamptz not null default clock_timestamp(),
 primary key(lane,org_id,kind,ref_id)
);
create index ops_due_org_due on private.ops_due(lane,org_id,due_at);
create index ops_due_lane_due on private.ops_due(lane,due_at);
alter table private.ops_due enable row level security;
revoke all on private.ops_due from public,anon,authenticated,service_role;

create table private.ops_due_sweeps(
 lane text not null check(lane in ('p01','p05','p06','p07')),
 org_id uuid not null,
 swept_at timestamptz not null,
 primary key(lane,org_id)
);
alter table private.ops_due_sweeps enable row level security;
revoke all on private.ops_due_sweeps from public,anon,authenticated,service_role;

-- The single place to change the fallback interval (user decision: one minute).
create table private.ops_due_settings(
 singleton boolean primary key default true check(singleton),
 sweep_interval interval not null default interval '1 minute'
  check(sweep_interval>=interval '10 seconds' and sweep_interval<=interval '1 hour')
);
alter table private.ops_due_settings enable row level security;
revoke all on private.ops_due_settings from public,anon,authenticated,service_role;
insert into private.ops_due_settings default values;

-- Shadow evidence. would_skip counts ticks the gate would have skipped;
-- gate_misses counts those ticks that nevertheless claimed work. visit_misses
-- counts organization visits that claimed a job the ledger did not show as due.
create table private.ops_due_shadow(
 lane text primary key check(lane in ('p01','p05','p06','p07')),
 ticks bigint not null default 0,
 would_skip bigint not null default 0,
 gate_misses bigint not null default 0,
 visits bigint not null default 0,
 visit_misses bigint not null default 0,
 last_miss_at timestamptz
);
alter table private.ops_due_shadow enable row level security;
revoke all on private.ops_due_shadow from public,anon,authenticated,service_role;
insert into private.ops_due_shadow(lane) values('p01'),('p05'),('p06'),('p07');

create function private.ops_due_mark(p_lane text,p_org uuid,p_kind text,p_ref uuid,p_due timestamptz) returns void
language sql security definer set search_path='' as $$
 insert into private.ops_due(lane,org_id,kind,ref_id,due_at) values(p_lane,p_org,p_kind,p_ref,p_due)
 on conflict(lane,org_id,kind,ref_id) do update set due_at=excluded.due_at,marked_at=clock_timestamp();
$$;
create function private.ops_due_unmark(p_lane text,p_org uuid,p_kind text,p_ref uuid) returns void
language sql security definer set search_path='' as $$
 delete from private.ops_due where lane=p_lane and org_id=p_org and kind=p_kind and ref_id=p_ref;
$$;
revoke all on function private.ops_due_mark(text,uuid,text,uuid,timestamptz),private.ops_due_unmark(text,uuid,text,uuid)
 from public,anon,authenticated,service_role;

-- Outbox jobs: the lane follows the job kind. Invitation and transactional email
-- have their own dispatcher and are not ledger lanes.
create function private.ops_due_outbox_lane(kind text) returns text
language sql immutable set search_path='' as $$
 select case when kind like 'p01.%' then 'p01' when kind='in_app' or kind like 'p05.%' then 'p05'
  when kind like 'p06.%' then 'p06' when kind like 'p07.%' then 'p07' end
$$;
create function private.ops_due_outbox_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
declare l text;
begin
 if tg_op='DELETE' then
  l:=private.ops_due_outbox_lane(old.kind);
  if l is not null then perform private.ops_due_unmark(l,old.org_id,'job',old.id);end if;
  return null;
 end if;
 l:=private.ops_due_outbox_lane(new.kind);
 if l is null then return null;end if;
 if new.state in ('pending','retry_wait') and new.attempts<3 then
  perform private.ops_due_mark(l,new.org_id,'job',new.id,coalesce(new.next_attempt_at,clock_timestamp()));
 elsif new.state='running' and new.lease_until is not null then
  perform private.ops_due_mark(l,new.org_id,'job',new.id,new.lease_until);
 else
  perform private.ops_due_unmark(l,new.org_id,'job',new.id);
 end if;
 return null;
end$$;
create trigger ops_due_outbox after insert or update of state,attempts,next_attempt_at,lease_until or delete on core.outbox_jobs
 for each row execute function private.ops_due_outbox_trigger();

create function private.ops_due_seat_offer_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  perform private.ops_due_unmark('p01',old.org_id,'offer',old.id);
  return null;
 end if;
 if new.state='active' then perform private.ops_due_mark('p01',new.org_id,'offer',new.id,new.expires_at);
 else perform private.ops_due_unmark('p01',new.org_id,'offer',new.id);end if;
 return null;
end$$;
create trigger ops_due_seat_offer after insert or update of state,expires_at or delete on core.seat_offers
 for each row execute function private.ops_due_seat_offer_trigger();

create function private.ops_due_request_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  perform private.ops_due_unmark('p01',old.org_id,'request',old.id);
  return null;
 end if;
 if new.state in ('pending','alternative_offered') then
  perform private.ops_due_mark('p01',new.org_id,'request',new.id,coalesce(new.expires_at,new.requested_start));
 else perform private.ops_due_unmark('p01',new.org_id,'request',new.id);end if;
 return null;
end$$;
create trigger ops_due_request after insert or update of state,expires_at,requested_start or delete on core.lesson_requests
 for each row execute function private.ops_due_request_trigger();

create function private.ops_due_alternative_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  perform private.ops_due_unmark('p01',old.org_id,'alternative',old.id);
  return null;
 end if;
 if new.state in ('offered','accepted') then perform private.ops_due_mark('p01',new.org_id,'alternative',new.id,new.starts_at);
 else perform private.ops_due_unmark('p01',new.org_id,'alternative',new.id);end if;
 return null;
end$$;
create trigger ops_due_alternative after insert or update of state,starts_at or delete on core.request_alternatives
 for each row execute function private.ops_due_alternative_trigger();

create function private.ops_due_subscription_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  perform private.ops_due_unmark('p07',old.org_id,'period',old.id);
  perform private.ops_due_unmark('p07',old.org_id,'grace',old.id);
  return null;
 end if;
 if new.state not in ('pending_payment','ended') and new.period_end is not null then
  perform private.ops_due_mark('p07',new.org_id,'period',new.id,new.period_end);
 else perform private.ops_due_unmark('p07',new.org_id,'period',new.id);end if;
 if new.state='grace' and coalesce(new.grace_until,new.period_end) is not null then
  perform private.ops_due_mark('p07',new.org_id,'grace',new.id,coalesce(new.grace_until,new.period_end+interval '7 days'));
 else perform private.ops_due_unmark('p07',new.org_id,'grace',new.id);end if;
 return null;
end$$;
create trigger ops_due_subscription after insert or update of state,period_end,grace_until or delete on core.saas_subscriptions
 for each row execute function private.ops_due_subscription_trigger();

create function private.ops_due_change_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  perform private.ops_due_unmark('p07',old.org_id,'change',old.id);
  return null;
 end if;
 if new.state='scheduled' then perform private.ops_due_mark('p07',new.org_id,'change',new.id,new.effective_at);
 else perform private.ops_due_unmark('p07',new.org_id,'change',new.id);end if;
 return null;
end$$;
create trigger ops_due_change after insert or update of state,effective_at or delete on core.saas_change_requests
 for each row execute function private.ops_due_change_trigger();

revoke all on function private.ops_due_outbox_lane(text),private.ops_due_outbox_trigger(),private.ops_due_seat_offer_trigger(),
 private.ops_due_request_trigger(),private.ops_due_alternative_trigger(),private.ops_due_subscription_trigger(),private.ops_due_change_trigger()
 from public,anon,authenticated,service_role;

-- Existing open work enters the ledger once.
insert into private.ops_due(lane,org_id,kind,ref_id,due_at)
select private.ops_due_outbox_lane(j.kind),j.org_id,'job',j.id,
 case when j.state='running' then j.lease_until else coalesce(j.next_attempt_at,clock_timestamp()) end
from core.outbox_jobs j
where private.ops_due_outbox_lane(j.kind) is not null and j.attempts<3
 and (j.state in ('pending','retry_wait') or (j.state='running' and j.lease_until is not null))
union all select 'p01',o.org_id,'offer',o.id,o.expires_at from core.seat_offers o where o.state='active'
union all select 'p01',q.org_id,'request',q.id,coalesce(q.expires_at,q.requested_start) from core.lesson_requests q where q.state in ('pending','alternative_offered')
union all select 'p01',a.org_id,'alternative',a.id,a.starts_at from core.request_alternatives a where a.state in ('offered','accepted')
union all select 'p07',s.org_id,'period',s.id,s.period_end from core.saas_subscriptions s where s.state not in ('pending_payment','ended') and s.period_end is not null
union all select 'p07',s.org_id,'grace',s.id,coalesce(s.grace_until,s.period_end+interval '7 days') from core.saas_subscriptions s where s.state='grace' and coalesce(s.grace_until,s.period_end) is not null
union all select 'p07',c.org_id,'change',c.id,c.effective_at from core.saas_change_requests c where c.state='scheduled'
on conflict do nothing;

-- Whether the ledger lets a lane visit an organization now.
create function private.ops_due_pending(p_lane text,p_org uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.ops_due d where d.lane=p_lane and d.org_id=p_org and d.due_at<=clock_timestamp())
  or coalesce((select w.swept_at from private.ops_due_sweeps w where w.lane=p_lane and w.org_id=p_org),'-infinity')
   <=clock_timestamp()-(select s.sweep_interval from private.ops_due_settings s)
$$;

-- Whether a tick of the lane would have anything to do: a due row, or a bound
-- organization whose fallback sweep is due.
create function private.ops_due_lane_pending(p_lane text) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare bindings regclass;answer boolean;
begin
 perform private.ops_identity(p_lane);
 bindings:=case p_lane when 'p01' then 'private.p01_worker_scopes'::regclass when 'p05' then 'private.p05_worker_scopes'::regclass
  when 'p06' then 'private.p06_worker_scopes'::regclass when 'p07' then 'private.p07_worker_scopes'::regclass end;
 if bindings is null then perform private.fail('FORBIDDEN');end if;
 execute format($q$select exists(
   select 1 from %1$s b join private.ops_due d on d.lane=$1 and d.org_id=b.org_id and d.due_at<=clock_timestamp()
   where b.db_role=session_user)
  or exists(
   select 1 from %1$s b left join private.ops_due_sweeps w on w.lane=$1 and w.org_id=b.org_id
   where b.db_role=session_user and b.org_id is not null
    and coalesce(w.swept_at,'-infinity')<=clock_timestamp()-(select s.sweep_interval from private.ops_due_settings s))$q$,bindings)
  into answer using p_lane;
 return answer;
end$$;

-- After an organization visit: a visit that claimed nothing has finished what
-- was due when it started, so those rows go and the sweep time moves on. Rows
-- marked during the visit, and future rows, stay. A claim the ledger did not
-- predict is a shadow miss.
create function private.ops_due_observe(p_lane text,p_org uuid,p_claimed boolean,p_due boolean,p_visit timestamptz) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform private.ops_identity(p_lane);
 update private.ops_due_shadow s set visits=s.visits+1,
  visit_misses=s.visit_misses+(p_claimed and not p_due)::int,
  last_miss_at=case when p_claimed and not p_due then clock_timestamp() else s.last_miss_at end
 where s.lane=p_lane;
 if not p_claimed then
  delete from private.ops_due d where d.lane=p_lane and d.org_id=p_org and d.due_at<=p_visit and d.marked_at<=p_visit;
  insert into private.ops_due_sweeps(lane,org_id,swept_at) values(p_lane,p_org,p_visit)
  on conflict(lane,org_id) do update set swept_at=greatest(private.ops_due_sweeps.swept_at,excluded.swept_at);
 end if;
end$$;

create function private.ops_due_tick(p_lane text,p_pending boolean,p_claims integer) returns void
language sql security definer set search_path='' as $$
 select private.ops_identity(p_lane);
 update private.ops_due_shadow s set ticks=s.ticks+1,would_skip=s.would_skip+(not p_pending)::int,
  gate_misses=s.gate_misses+(not p_pending and p_claims>0)::int where s.lane=p_lane;
$$;

revoke all on function private.ops_due_pending(text,uuid),private.ops_due_lane_pending(text),
 private.ops_due_observe(text,uuid,boolean,boolean,timestamptz),private.ops_due_tick(text,boolean,integer)
 from public,anon,authenticated,service_role;
grant execute on function private.ops_due_pending(text,uuid),private.ops_due_lane_pending(text),
 private.ops_due_observe(text,uuid,boolean,boolean,timestamptz),private.ops_due_tick(text,boolean,integer)
 to ftk_ops_p01,ftk_ops_p05,ftk_ops_p06,ftk_ops_p07;

-- Ledger rows hold only scheduling metadata. Deleting a domain row clears its
-- ledger row; what remains for an erased organization is classified like the
-- lane bindings: the retained organization ID with a role or due time.
do $footprint$
declare source text:=pg_get_functiondef('private.organization_live_database_footprint(text)'::regprocedure);
 prior text:=$prior$  when 'private.p07_worker_scopes' then 'r.org_id=$2'$prior$;
begin
 if array_length(string_to_array(source,prior),1)<>2 then raise exception 'Unexpected organization_live_database_footprint definition';end if;
 execute replace(source,prior,prior||$added$
  when 'private.ops_due' then 'r.org_id=$2'
  when 'private.ops_due_sweeps' then 'r.org_id=$2'$added$);
end$footprint$;

-- The tick records the ledger's view next to what it actually does.
do $patch$
declare body text:=pg_get_functiondef('private.ops_tick_step(text,text,jsonb)'::regprocedure);
 a_begin text:=$a$  ctx:=private.ops_begin(lane);$a$;
 a_claim text:=$a$  it_code:=null;it_claim_error:=false;$a$;
 a_advance text:=$a$  pass_work:=coalesce((ctx->>'pass_work')::boolean,false) or claimed;$a$;
 a_finish text:=$a$ elsif step='finish' then$a$;
begin
 if array_length(string_to_array(body,a_begin),1)<>2 or array_length(string_to_array(body,a_claim),1)<>2
  or array_length(string_to_array(body,a_advance),1)<>2 or array_length(string_to_array(body,a_finish),1)<>2
 then raise exception 'Ops tick anchor drift';end if;
 body:=replace(body,a_begin,a_begin||$b$
  if lane in ('p01','p05','p06','p07') and ctx->>'enabled'='true' then
   ctx:=ctx||jsonb_build_object('due_lane',private.ops_due_lane_pending(lane));
  end if;$b$);
 body:=replace(body,a_claim,a_claim||$b$
  if lane in ('p01','p05','p06','p07') and org is not null and ctx->>'enabled'='true' then
   ctx:=ctx||jsonb_build_object('due_pre',private.ops_due_pending(lane,org),'visit_at',pg_catalog.clock_timestamp());
  end if;$b$);
 body:=replace(body,a_advance,a_advance||$b$
  -- A failed claim proves nothing about what is due, so it is not observed.
  if ctx ? 'visit_at' and not coalesce((ctx->>'it_claim_error')::boolean,false) then
   perform private.ops_due_observe(lane,org,claimed,(ctx->>'due_pre')::boolean,(ctx->>'visit_at')::timestamptz);
  end if;
  ctx:=ctx-'due_pre'-'visit_at';$b$);
 body:=replace(body,a_finish,a_finish||$b$
  if ctx ? 'due_lane' then perform private.ops_due_tick(lane,(ctx->>'due_lane')::boolean,claims);end if;$b$);
 execute body;
end$patch$;
commit;
