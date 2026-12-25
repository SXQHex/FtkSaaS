begin;
-- Cron worker redesign, step 4a. User decisions, 24 December 2026:
--  * file and copy cleanup and technical window expiry run only in the night
--    window, 03.00-05.00 Turkey time, when users are inactive;
--  * outside that window p06 report and import work follows the due ledger like
--    the other lanes;
--  * p07 work is fully marked by triggers, so its fallback sweep can be long and
--    its five-minute ticks end at once when nothing is due;
--  * invitation and transactional email are checked every 10 seconds.
-- The window and both sweep intervals live in the single ledger settings row.

alter table private.ops_due_settings
 add column night_start time not null default '03:00',
 add column night_end time not null default '05:00',
 add column night_time_zone text not null default 'Europe/Istanbul',
 add column p07_sweep_interval interval not null default interval '1 hour',
 add constraint ops_due_settings_night_order check(night_start<night_end),
 add constraint ops_due_settings_p07_sweep check(p07_sweep_interval>=interval '10 seconds' and p07_sweep_interval<=interval '1 day');

create function private.ops_night_window() returns boolean
language sql stable security definer set search_path='' as $$
 select (clock_timestamp() at time zone s.night_time_zone)::time>=s.night_start
  and (clock_timestamp() at time zone s.night_time_zone)::time<s.night_end
 from private.ops_due_settings s
$$;
revoke all on function private.ops_night_window() from public,anon,authenticated,service_role;
grant execute on function private.ops_night_window() to ftk_ops_p06;

create function private.ops_due_sweep_interval(p_lane text) returns interval
language sql stable security definer set search_path='' as $$
 select case when p_lane='p07' then s.p07_sweep_interval else s.sweep_interval end from private.ops_due_settings s
$$;
revoke all on function private.ops_due_sweep_interval(text) from public,anon,authenticated,service_role;

create or replace function private.ops_due_pending(p_lane text,p_org uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.ops_due d where d.lane=p_lane and d.org_id=p_org and d.due_at<=clock_timestamp())
  or coalesce((select w.swept_at from private.ops_due_sweeps w where w.lane=p_lane and w.org_id=p_org),'-infinity')
   <=clock_timestamp()-private.ops_due_sweep_interval(p_lane)
$$;

create or replace function private.ops_due_lane_pending(p_lane text) returns boolean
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
    and coalesce(w.swept_at,'-infinity')<=clock_timestamp()-private.ops_due_sweep_interval($1))$q$,bindings)
  into answer using p_lane;
 return answer;
end$$;

-- p06 reads the window once per tick. By night it visits every scope and runs
-- expiry and maintenance; by day it is gated like p01, p05 and p07.
do $patch$
declare body text:=pg_get_functiondef('private.ops_tick_step(text,text,jsonb)'::regprocedure);
 a_gate text:=$a$  if lane in ('p01','p05','p07') and ctx->>'due_lane'='false' then$a$;
 a_claim text:=$a$   and (lane not in ('p01','p05','p07') or coalesce((ctx->>'due_pre')::boolean,true)) then$a$;
 a_observe text:=$a$   and (lane not in ('p01','p05','p07') or (ctx->>'due_pre')::boolean) then$a$;
 a_expire text:=$a$  if ctx->>'enabled'='true' and not it_claim_error and ctx->>'expired' is null then$a$;
 a_maintain text:=$a$  if ctx->>'enabled'='true' and not it_claim_error and org is not null then$a$;
 gated text:=$g$(lane in ('p01','p05','p07') or (lane='p06' and ctx->>'night'='false'))$g$;
begin
 if array_length(string_to_array(body,a_gate),1)<>2 or array_length(string_to_array(body,a_claim),1)<>2
  or array_length(string_to_array(body,a_observe),1)<>2 or array_length(string_to_array(body,a_expire),1)<>2
  or array_length(string_to_array(body,a_maintain),1)<>2
 then raise exception 'Ops tick anchor drift';end if;
 body:=replace(body,a_gate,$b$  if lane='p06' then ctx:=ctx||jsonb_build_object('night',private.ops_night_window());end if;
  if $b$||gated||$b$ and ctx->>'due_lane'='false' then$b$);
 body:=replace(body,a_claim,$b$   and (not $b$||gated||$b$ or coalesce((ctx->>'due_pre')::boolean,true)) then$b$);
 body:=replace(body,a_observe,$b$   and (not $b$||gated||$b$ or (ctx->>'due_pre')::boolean) then$b$);
 body:=replace(body,a_expire,$b$  if ctx->>'enabled'='true' and not it_claim_error and ctx->>'expired' is null and ctx->>'night'='true' then$b$);
 body:=replace(body,a_maintain,$b$  if ctx->>'enabled'='true' and not it_claim_error and org is not null and ctx->>'night'='true' then$b$);
 execute body;
end$patch$;

-- The email Cron is altered as its owner, as in 20261214130000. Local and CI
-- stacks have no job and skip this block.
set local lock_timeout='35s';
do $cutover$
declare
 worker name:='ftk_ops_invitation';
 job record;
 operator name:=current_user;
 added_membership boolean;
 owned_membership boolean;
 added_usage boolean;
 added_execute boolean;
begin
 if pg_catalog.to_regclass('cron.job') is null then return;end if;
 if exists(select 1 from cron.job j where j.jobname='ftksaas-invitations' and j.username<>worker) then
  raise exception 'UNEXPECTED_OPS_CRON_JOB_OWNER for invitation';
 end if;
 select j.jobid,j.database,j.command,j.schedule into job from cron.job j where j.jobname='ftksaas-invitations' and j.username=worker;
 if job.jobid is null then return;end if;
 if job.database<>current_database() or job.command<>$c$select private.invitation_dispatch()$c$
  or job.schedule not in ('* * * * *','10 seconds') then
  raise exception 'UNEXPECTED_OPS_CRON_JOB for invitation';
 end if;
 added_membership:=not pg_has_role(operator,worker,'SET');
 added_usage:=not has_schema_privilege(worker,'cron','USAGE');
 added_execute:=not has_function_privilege(worker,'cron.alter_job(bigint,text,text,text,text,boolean)','EXECUTE');
 if added_membership then
  select exists(select 1 from pg_auth_members m where m.roleid=worker::regrole
   and m.member=operator::regrole and m.grantor=operator::regrole) into owned_membership;
  execute format('grant %I to %I with set true granted by %I',worker,operator,operator);
 end if;
 if added_usage then execute format('grant usage on schema cron to %I',worker);end if;
 if added_execute then
  execute format('grant execute on function cron.alter_job(bigint,text,text,text,text,boolean) to %I',worker);
 end if;
 execute format('set local role %I',worker);
 perform cron.alter_job(job.jobid,schedule:='10 seconds');
 execute 'reset role';
 if added_execute then
  execute format('revoke execute on function cron.alter_job(bigint,text,text,text,text,boolean) from %I',worker);
 end if;
 if added_usage then execute format('revoke usage on schema cron from %I',worker);end if;
 if added_membership then
  if owned_membership then
   execute format('revoke set option for %I from %I granted by %I',worker,operator,operator);
  else
   execute format('revoke %I from %I granted by %I',worker,operator,operator);
  end if;
 end if;
end
$cutover$;
commit;
