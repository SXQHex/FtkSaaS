CREATE OR REPLACE FUNCTION private.ops_tick_step(lane text, step text, ctx jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 lock_id bigint:=pg_catalog.hashtextextended('ftksaas.ops.'||lane,0);
 -- Every lane runs every 30 seconds or less often.
 budget numeric:=10;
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
 busy boolean:=false;
begin
 perform private.ops_identity(lane);
 if step='start' then
  if ctx is not null then perform private.fail('OPERATION_IN_PROGRESS');end if;
  if not pg_catalog.pg_try_advisory_lock(lock_id) then return null;end if;
  ctx:=private.ops_begin(lane);
  if lane in ('p01','p05','p06','p07') and ctx->>'enabled'='true' then
   ctx:=ctx||jsonb_build_object('due_lane',private.ops_due_lane_pending(lane));
  end if;
  if lane='p06' then ctx:=ctx||jsonb_build_object('night',private.ops_night_window());end if;
  if (lane in ('p01','p05','p07') or (lane='p06' and ctx->>'night'='false')) and ctx->>'due_lane'='false' then
   -- Nothing is due: the tick ends here, in the start transaction.
   perform private.ops_due_tick(lane,false,0);
   perform private.ops_finish(lane,'idle',null,0,0,0);
   perform pg_catalog.pg_advisory_unlock(lock_id);
   return null;
  end if;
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
 busy:=coalesce((ctx->>'busy')::boolean,false);

 if step='claim' then
  it_code:=null;it_claim_error:=false;busy:=false;
  if lane in ('p01','p05','p06','p07') and org is not null and ctx->>'enabled'='true' then
   ctx:=ctx||jsonb_build_object('due_pre',private.ops_due_pending(lane,org),'visit_at',pg_catalog.clock_timestamp());
  end if;
  if ctx->>'enabled'='true' and (org is not null or (lane<>'p06' and ctx->>'has_scope'='true'))
   and (not (lane in ('p01','p05','p07') or (lane='p06' and ctx->>'night'='false')) or coalesce((ctx->>'due_pre')::boolean,true)) then
   begin
    perform pg_catalog.set_config('lock_timeout','200ms',true);
    if lane='p01' then job:=private.p01_jobs_claim(org,private.ops_uuid_bank(256),1)->0;
    elsif lane='p05' then job:=private.p05_jobs_claim(org,private.ops_uuid_bank(512),1)->0;
    elsif lane='p07' then job:=private.p07_jobs_claim(org,private.ops_uuid_bank(32),1)->0;
    elsif lane='p07_privacy' then job:=private.p07_privacy_claim(org,private.ops_uuid_bank(32),1)->0;
    else job:=private.p06_jobs_claim(org,private.ops_uuid_bank(32),1)->0;
    end if;
   exception when lock_not_available then
    -- A user transaction holds a row this claim needs: nothing was taken.
    busy:=true;
   when others then
    it_code:=case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end;
    it_claim_error:=true;
   end;
   if busy then perform private.ops_lock_wait(lane,null);end if;
  end if;
  ctx:=ctx||jsonb_build_object('next','execute','job',job,'it_code',it_code,'it_claim_error',it_claim_error,'busy',busy,
   'claimed',false,'claim_error',coalesce((ctx->>'claim_error')::boolean,false) or it_claim_error);
 elsif step='execute' then
  job:=nullif(ctx->'job','null'::jsonb);
  claimed:=false;
  if not it_claim_error and job is not null then
   claimed:=true;claims:=claims+1;
   begin
    perform pg_catalog.set_config('lock_timeout','200ms',true);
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
   exception when lock_not_available then busy:=true;
   when others then it_code:=case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end;
   end;
   if busy then
    -- The work rolled back; the claim goes back with its attempt.
    claimed:=false;claims:=claims-1;
    perform private.ops_lock_wait(lane,job->'request');
   end if;
   if it_code is not null then failures:=failures+1;end if;
  end if;
  ctx:=(ctx-'job')||jsonb_build_object('next',case when lane='p06' then 'expire' else 'advance' end,
   'it_code',it_code,'code',coalesce(it_code,code),'claimed',claimed,'claims',claims,'failures',failures,'busy',busy);
 elsif step='expire' then
  -- Global technical expiry runs once per tick.
  if ctx->>'enabled'='true' and not it_claim_error and ctx->>'expired' is null and ctx->>'night'='true' then
   begin
    perform private.ops_expire_windows();
   exception when others then code:=coalesce(case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end,code);
   end;
   ctx:=ctx||jsonb_build_object('expired',true);
  end if;
  ctx:=ctx||jsonb_build_object('next','maintain','code',code);
 elsif step='maintain' then
  -- The previous COMMIT released the global retention-hold lock.
  if ctx->>'enabled'='true' and not it_claim_error and org is not null and ctx->>'night'='true' then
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
  -- A failed claim proves nothing about what is due, so it is not observed.
  -- A lock wait leaves due work in place for the next visit.
  if ctx ? 'visit_at' and not coalesce((ctx->>'it_claim_error')::boolean,false) and not coalesce((ctx->>'busy')::boolean,false)
   and (not (lane in ('p01','p05','p07') or (lane='p06' and ctx->>'night'='false')) or (ctx->>'due_pre')::boolean) then
   perform private.ops_due_observe(lane,org,claimed,(ctx->>'due_pre')::boolean,(ctx->>'visit_at')::timestamptz);
  end if;
  ctx:=ctx-'due_pre'-'visit_at';
  ctx:=ctx-'claimed'-'it_code'-'it_claim_error'-'busy';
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
  if ctx ? 'due_lane' then perform private.ops_due_tick(lane,(ctx->>'due_lane')::boolean,claims);end if;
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
$function$;
