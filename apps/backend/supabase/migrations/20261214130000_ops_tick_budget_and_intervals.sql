begin;

-- One tick used to serve one claim for one organization, so a backlog waited
-- interval x organizations x position. A tick now keeps claiming within a lane
-- time budget: up to 25 jobs per organization visit, then the next authorized
-- scope, and another pass while the previous pass found work. Domain claim,
-- execute, lease and retry functions are unchanged; every phase still commits.
-- Schedules widen accordingly (see the cutover at the end).

-- Keep the pre-change command text for the live job cutover check.
create temporary table ops_previous_commands on commit drop as
 select lane,private.ops_cron_command(lane) command
 from unnest(array['p01','p05','p06','p07','p07_privacy']) lane;

-- Moves the lane to the next authorized scope inside the same tick. It reads the
-- same bindings as ops_begin and records the position so the next tick resumes
-- after it. A disabled lane or a removed binding stops the tick.
create function private.ops_advance(lane text, current_org uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
#variable_conflict error
declare h private.ops_worker_health;chosen uuid;scoped boolean;
begin
 perform private.ops_identity(lane);
 select * into h from private.ops_worker_health w where w.lane=ops_advance.lane for update;
 if not h.enabled then return jsonb_build_object('enabled',false);end if;
 select s.org_id into chosen from private.ops_next_scope(lane,current_org,true) s;
 scoped:=found;
 if scoped then
  update private.ops_worker_health w set last_org=chosen where w.lane=ops_advance.lane;
 end if;
 return jsonb_build_object('enabled',true,'org',chosen,'has_scope',scoped);
end$$;
revoke all on function private.ops_advance(text,uuid) from public,anon,authenticated,service_role;
grant execute on function private.ops_advance(text,uuid)
 to ftk_ops_p01,ftk_ops_p05,ftk_ops_p06,ftk_ops_p07,ftk_ops_p07_privacy;

create or replace function private.ops_tick_step(lane text, step text, ctx jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 lock_id bigint:=pg_catalog.hashtextextended('ftksaas.ops.'||lane,0);
 -- p01 runs every five seconds; other lanes have longer intervals.
 budget numeric:=case when lane='p01' then 3 else 10 end;
 per_org integer:=25;
 org uuid;
 job jsonb;
 answer jsonb;
 code text;
 it_code text;
 it_claim_error boolean;
 claimed boolean;
 claims integer;
 failures integer;
 org_jobs integer;
 pass_work boolean;
 scope jsonb;
 n integer;
 required integer;
begin
 perform private.ops_identity(lane);
 if step='start' then
  if ctx is not null then perform private.fail('OPERATION_IN_PROGRESS');end if;
  if not pg_catalog.pg_try_advisory_lock(lock_id) then return null;end if;
  ctx:=private.ops_begin(lane);
  return ctx||jsonb_build_object('lane',lane,'next','claim',
   'started',extract(epoch from pg_catalog.clock_timestamp()),
   'has_scope',coalesce((ctx->>'has_scope')::boolean,ctx->>'org' is not null),
   'pass_start',ctx->'org','pass_work',false,'org_jobs',0,'claims',0,'failures',0,'claim_error',false);
 end if;

 if ctx->>'lane' is distinct from lane or not exists(
  select 1 from pg_catalog.pg_locks
  where locktype='advisory' and pid=pg_catalog.pg_backend_pid() and granted and objsubid=1
   and classid::bigint=((lock_id>>32)&4294967295::bigint)
   and objid::bigint=(lock_id&4294967295::bigint)
   and mode='ExclusiveLock'
 ) then perform private.fail('FORBIDDEN');end if;
 if step is distinct from ctx->>'next' then perform private.fail('INTEGRITY_VIOLATION');end if;

 org:=(ctx->>'org')::uuid;
 code:=ctx->>'code';
 it_code:=ctx->>'it_code';
 it_claim_error:=coalesce((ctx->>'it_claim_error')::boolean,false);
 claims:=coalesce((ctx->>'claims')::int,0);
 failures:=coalesce((ctx->>'failures')::int,0);

 if step='claim' then
  it_code:=null;it_claim_error:=false;
  if ctx->>'enabled'='true' and (org is not null or (lane<>'p06' and ctx->>'has_scope'='true')) then
   begin
    if lane='p01' then job:=private.p01_jobs_claim(org,private.ops_uuid_bank(4096),1)->0;
    elsif lane='p05' then job:=private.p05_jobs_claim(org,private.ops_uuid_bank(4096),1)->0;
    elsif lane='p07' then job:=private.p07_jobs_claim(org,private.ops_uuid_bank(4096),1)->0;
    elsif lane='p07_privacy' then job:=private.p07_privacy_claim(org,private.ops_uuid_bank(4096),1)->0;
    else job:=private.p06_jobs_claim(org,private.ops_uuid_bank(4096),1)->0;
    end if;
   exception when others then
    it_code:=case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end;
    it_claim_error:=true;
   end;
  end if;
  ctx:=ctx||jsonb_build_object('next','execute','job',job,'it_code',it_code,'it_claim_error',it_claim_error,
   'claimed',false,'claim_error',coalesce((ctx->>'claim_error')::boolean,false) or it_claim_error);
 elsif step='execute' then
  job:=nullif(ctx->'job','null'::jsonb);
  claimed:=false;
  if not it_claim_error and job is not null then
   claimed:=true;claims:=claims+1;
   begin
    if lane='p01' then answer:=private.p01_worker_execute(job->>'operation',job->'request',private.ops_uuid_bank(4096));
    elsif lane='p05' then answer:=private.p05_worker_execute(job->>'operation',job->'request',private.ops_uuid_bank(4096));
    elsif lane='p07' then answer:=private.p07_worker_execute(job->>'operation',job->'request',private.ops_uuid_bank(4096));
    elsif lane='p07_privacy' then answer:=private.p07_privacy_execute(job->'request',private.ops_uuid_bank(4096));
    else
     n:=4096;
     for attempt in 1..4 loop
      answer:=private.p06_worker_execute(job->>'operation',job->'request',private.ops_uuid_bank(n));
      exit when answer->>'_internal_retry' is distinct from 'uuid_bank_exhausted';
      required:=(answer->>'required_uuid_count')::int;
      if required is null or required<1 or required>116574 then perform private.fail('INTEGRITY_VIOLATION');end if;
      n:=least(116574,greatest(n*2,required));
     end loop;
     if answer ? '_internal_retry' then perform private.fail('INTEGRITY_VIOLATION');end if;
    end if;
    if answer->>'ok' is distinct from 'true' then it_code:=coalesce(answer#>>'{error,code}','TEMPORARY_FAILURE');end if;
   exception when others then it_code:=case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end;
   end;
   if it_code is not null then failures:=failures+1;end if;
  end if;
  ctx:=(ctx-'job')||jsonb_build_object('next',case when lane='p06' then 'expire' else 'advance' end,
   'it_code',it_code,'code',coalesce(it_code,code),'claimed',claimed,'claims',claims,'failures',failures);
 elsif step='expire' then
  -- Global technical expiry runs once per tick.
  if ctx->>'enabled'='true' and not it_claim_error and ctx->>'expired' is null then
   begin
    perform private.ops_expire_windows();
   exception when others then code:=coalesce(case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end,code);
   end;
   ctx:=ctx||jsonb_build_object('expired',true);
  end if;
  ctx:=ctx||jsonb_build_object('next','maintain','code',code);
 elsif step='maintain' then
  -- The previous COMMIT released the global retention-hold lock.
  if ctx->>'enabled'='true' and not it_claim_error and org is not null then
   begin
    perform private.p06_maintenance(org);
   exception when others then code:=coalesce(case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end,code);
   end;
  end if;
  ctx:=ctx||jsonb_build_object('next','advance','code',code);
 elsif step='advance' then
  claimed:=coalesce((ctx->>'claimed')::boolean,false);
  org_jobs:=coalesce((ctx->>'org_jobs')::int,0)+claimed::int;
  pass_work:=coalesce((ctx->>'pass_work')::boolean,false) or claimed;
  ctx:=ctx-'claimed'-'it_code'-'it_claim_error';
  if ctx->>'enabled' is distinct from 'true' or ctx->>'has_scope' is distinct from 'true'
   or extract(epoch from pg_catalog.clock_timestamp())-(ctx->>'started')::numeric>=budget then
   return ctx||jsonb_build_object('next','finish');
  end if;
  -- Stay while this organization still has claimable work, within a fair cap.
  if claimed and org_jobs<per_org then
   return ctx||jsonb_build_object('next','claim','org_jobs',org_jobs);
  end if;
  scope:=private.ops_advance(lane,org);
  if scope->>'enabled' is distinct from 'true' or scope->>'has_scope' is distinct from 'true' then
   return ctx||jsonb_build_object('next','finish');
  end if;
  -- A full pass ends when the scope sequence returns to where it began.
  if scope->'org' is not distinct from ctx->'pass_start' or (scope->>'org' is null and ctx->>'pass_start' is null) then
   if not pass_work then return ctx||jsonb_build_object('next','finish');end if;
   pass_work:=false;
  end if;
  ctx:=ctx||jsonb_build_object('next','claim','org',scope->'org','has_scope',true,'org_jobs',0,'pass_work',pass_work);
 elsif step='finish' then
  if ctx->>'enabled'='true' then
   perform private.ops_finish(lane,case when (ctx->>'claim_error')::boolean then 'claim_error'
    when code is not null or failures>0 then 'job_error' when claims=0 then 'idle' else 'succeeded' end,
    code,claims,claims-failures,failures);
  end if;
  ctx:=ctx||jsonb_build_object('next','unlock');
 elsif step='unlock' then
  perform pg_catalog.pg_advisory_unlock(lock_id);
  return null;
 else
  perform private.fail('VALIDATION_FAILED');
 end if;
 return ctx;
end
$$;

create or replace function private.ops_cron_command(lane text) returns text
language plpgsql immutable security invoker set search_path='' as $$
declare
 maintenance text:='';
begin
 if lane is null or lane not in ('p01','p05','p06','p07','p07_privacy') then
  raise exception using errcode='P0001',message='VALIDATION_FAILED';
 end if;
 if lane='p06' then maintenance:=',''expire'',''maintain''';end if;
 -- A single DO retains one statement_timeout and one pg_cron result per tick.
 -- It contains only transaction control and schema-qualified calls; the step
 -- function bounds the loop with the lane time budget.
 return format($command$do $ops_tick$
declare lane constant pg_catalog.text:=%L; ctx pg_catalog.jsonb; phase pg_catalog.text;
begin
 perform pg_catalog.set_config('search_path','pg_catalog',false);
 ctx:=private.ops_tick_step(lane,'start',null);
 if ctx is null then return;end if;
 commit;
 loop
  foreach phase in array array['claim','execute'%s,'advance'] loop
   ctx:=private.ops_tick_step(lane,phase,ctx);
   commit;
  end loop;
  exit when ctx->>'next'='finish';
 end loop;
 ctx:=private.ops_tick_step(lane,'finish',ctx);
 commit;
 perform private.ops_tick_step(lane,'unlock',ctx);
end
$ops_tick$ language plpgsql;$command$,lane,maintenance);
end
$$;

-- Hosted cutover: wait for running ticks, then replace each lane's command and
-- schedule as its owner. Local and CI stacks have no jobs and skip this block.
set local lock_timeout='35s';
do $cutover$
declare
 lane_name text;
 worker name;
 job record;
 operator name:=current_user;
 added_membership boolean;
 owned_membership boolean;
 added_usage boolean;
 added_execute boolean;
 command text;
 previous text;
 schedule text;
 previous_schedule text;
 job_name text;
begin
 if pg_catalog.to_regclass('cron.job') is null then return;end if;
 foreach lane_name in array array['p01','p05','p06','p07','p07_privacy'] loop
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ftksaas.ops.'||lane_name,0));
 end loop;
 foreach lane_name in array array['p01','p05','p06','p07','p07_privacy','invitation'] loop
  if lane_name='invitation' then
   worker:='ftk_ops_invitation';job_name:='ftksaas-invitations';
   command:=$c$select private.invitation_dispatch()$c$;previous:=command;
   schedule:='* * * * *';previous_schedule:='30 seconds';
  else
   worker:=('ftk_ops_'||lane_name)::name;job_name:='ftksaas-ops-'||lane_name;
   command:=private.ops_cron_command(lane_name);
   select p.command into previous from ops_previous_commands p where p.lane=lane_name;
   schedule:=case lane_name when 'p01' then '5 seconds' when 'p05' then '15 seconds' when 'p06' then '30 seconds' else '*/5 * * * *' end;
   previous_schedule:='5 seconds';
  end if;
  if exists(select 1 from cron.job j where j.jobname=job_name and j.username<>worker) then
   raise exception 'UNEXPECTED_OPS_CRON_JOB_OWNER for %',lane_name;
  end if;
  select j.jobid,j.username,j.database,j.command,j.schedule into job from cron.job j
   where j.jobname=job_name and j.username=worker;
  if job.jobid is null then continue;end if;
  if job.database<>current_database() or job.command not in (previous,command)
   or job.schedule not in (previous_schedule,schedule) then
   raise exception 'UNEXPECTED_OPS_CRON_JOB for %',lane_name;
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
  perform cron.alter_job(job.jobid,schedule:=schedule,command:=command);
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
 end loop;
end
$cutover$;

commit;
