begin;

-- The top-level clock and transaction control belong to the cron command.
-- Each phase uses the same dedicated LOGIN and fixed object resolution.
create function private.ops_tick_step(lane text, step text, ctx jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 lock_id bigint:=pg_catalog.hashtextextended('ftksaas.ops.'||lane,0);
 org uuid;
 job jsonb;
 answer jsonb;
 code text;
 claim_error boolean;
 claims integer;
 failures integer;
 n integer;
 required integer;
begin
 perform private.ops_identity(lane);
 if step='start' then
  if ctx is not null then perform private.fail('OPERATION_IN_PROGRESS');end if;
  if not pg_catalog.pg_try_advisory_lock(lock_id) then return null;end if;
  return private.ops_begin(lane)||jsonb_build_object('lane',lane,'next','claim');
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
 claim_error:=coalesce((ctx->>'claim_error')::boolean,false);
 claims:=coalesce((ctx->>'claims')::int,0);
 failures:=coalesce((ctx->>'failures')::int,0);

 if step='claim' then
  if ctx->>'enabled'='true' and (org is not null or (lane<>'p06' and ctx->>'has_scope'='true')) then
   begin
    if lane='p01' then job:=private.p01_jobs_claim(org,private.ops_uuid_bank(4096),1)->0;
    elsif lane='p05' then job:=private.p05_jobs_claim(org,private.ops_uuid_bank(4096),1)->0;
    elsif lane='p07' then job:=private.p07_jobs_claim(org,private.ops_uuid_bank(4096),1)->0;
    elsif lane='p07_privacy' then job:=private.p07_privacy_claim(org,private.ops_uuid_bank(4096),1)->0;
    else job:=private.p06_jobs_claim(org,private.ops_uuid_bank(4096),1)->0;
    end if;
   exception when others then
    code:=case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end;
    claim_error:=true;
   end;
  end if;
  ctx:=ctx||jsonb_build_object('next','execute','job',job,'code',code,'claim_error',claim_error);
 elsif step='execute' then
  job:=nullif(ctx->'job','null'::jsonb);
  if not claim_error and job is not null then
   claims:=1;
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
    if answer->>'ok' is distinct from 'true' then code:=coalesce(answer#>>'{error,code}','TEMPORARY_FAILURE');end if;
   exception when others then code:=case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end;
   end;
   failures:=case when code is null then 0 else 1 end;
  end if;
  ctx:=(ctx-'job')||jsonb_build_object('next',case when lane='p06' then 'expire' else 'finish' end,
   'code',code,'claims',claims,'failures',failures);
 elsif step='expire' then
  if ctx->>'enabled'='true' and not claim_error then
   begin
    perform private.ops_expire_windows();
   exception when others then code:=coalesce(code,case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end);
   end;
  end if;
  ctx:=ctx||jsonb_build_object('next','maintain','code',code);
 elsif step='maintain' then
  -- The previous COMMIT released the global retention-hold lock.
  if ctx->>'enabled'='true' and not claim_error and org is not null then
   begin
    perform private.p06_maintenance(org);
   exception when others then code:=coalesce(code,case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end);
   end;
  end if;
  ctx:=ctx||jsonb_build_object('next','finish','code',code);
 elsif step='finish' then
  if ctx->>'enabled'='true' then
   perform private.ops_finish(lane,case when claim_error then 'claim_error'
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

create function private.ops_cron_command(lane text) returns text
language plpgsql immutable security invoker set search_path='' as $$
declare
 maintenance text:='';
begin
 if lane is null or lane not in ('p01','p05','p06','p07','p07_privacy') then
  raise exception using errcode='P0001',message='VALIDATION_FAILED';
 end if;
 if lane='p06' then maintenance:=',''expire'',''maintain''';end if;
 -- A single DO retains one statement_timeout and one pg_cron result per tick.
 -- It contains only transaction control and schema-qualified calls.
 return format($command$do $ops_tick$
declare lane constant pg_catalog.text:=%L; ctx pg_catalog.jsonb; phase pg_catalog.text;
begin
 perform pg_catalog.set_config('search_path','pg_catalog',false);
 ctx:=private.ops_tick_step(lane,'start',null);
 if ctx is null then return;end if;
 commit;
 foreach phase in array array['claim','execute'%s,'finish'] loop
  ctx:=private.ops_tick_step(lane,phase,ctx);
  commit;
 end loop;
 perform private.ops_tick_step(lane,'unlock',ctx);
end
$ops_tick$ language plpgsql;$command$,lane,maintenance);
end
$$;

revoke all on function private.ops_tick_step(text,text,jsonb),private.ops_cron_command(text) from public,anon,authenticated,service_role;
grant execute on function private.ops_tick_step(text,text,jsonb),private.ops_cron_command(text)
 to ftk_ops_p01,ftk_ops_p05,ftk_ops_p06,ftk_ops_p07,ftk_ops_p07_privacy;

-- Keep ownership, schedule and active flags. Acquire the original lane locks
-- before replacing commands, so a claimed job can finish before cutover.
set local lock_timeout='35s';
do $cutover$
declare
 lane text;
 worker name;
 job record;
 operator name:=current_user;
 added_membership boolean;
 owned_membership boolean;
 added_usage boolean;
 added_execute boolean;
 command text;
begin
 if pg_catalog.to_regclass('cron.job') is null then return;end if;
 if not exists(select 1 from cron.job where jobname in (
  'ftksaas-ops-p01','ftksaas-ops-p05','ftksaas-ops-p06','ftksaas-ops-p07','ftksaas-ops-p07_privacy'
 )) then return;end if;
 foreach lane in array array['p01','p05','p06','p07','p07_privacy'] loop
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ftksaas.ops.'||lane,0));
 end loop;
 foreach lane in array array['p01','p05','p06','p07','p07_privacy'] loop
  worker:=('ftk_ops_'||lane)::name;
  select j.jobid,j.username,j.database,j.command into job from cron.job j where j.jobname='ftksaas-ops-'||lane and j.username=worker;
  if exists(select 1 from cron.job j where j.jobname='ftksaas-ops-'||lane and j.username<>worker) then
   raise exception 'UNEXPECTED_OPS_CRON_JOB_OWNER for %',lane;
  end if;
  if job.jobid is null then continue;end if;
  if job.username<>worker or job.database<>current_database() or job.command<>format('call private.ops_run(%L)',lane) then
   raise exception 'UNEXPECTED_OPS_CRON_JOB for %',lane;
  end if;
  command:=private.ops_cron_command(lane);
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
  perform cron.alter_job(job.jobid,command:=command);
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

drop procedure private.ops_run(text);

commit;
