begin;
-- Cron worker redesign, step 3b (user decision, 22 December 2026: "Grup
-- rollerinde kısa lock_timeout"; a lock wait is retried and never counts
-- against the three attempts). Claim and execute already run in their own
-- transactions. Here both wait at most 200 ms for a row a user transaction
-- holds; until now they waited the role default of 5 seconds, and every user
-- request behind them in the lock queue waited too. A worker that runs out of
-- time steps back: a claim takes nothing, an execute rolls back and its claim
-- is returned with its attempt, ready again after five seconds. Lock waits
-- used to surface as INTEGRITY_VIOLATION, which also raised a monitor alarm.

create table private.ops_lock_waits(
 lane text primary key check(lane in ('p01','p05','p06','p07','p07_privacy')),
 waits bigint not null default 0,
 returned bigint not null default 0,
 last_wait_at timestamptz
);
alter table private.ops_lock_waits enable row level security;
revoke all on private.ops_lock_waits from public,anon,authenticated,service_role;
insert into private.ops_lock_waits(lane) values('p01'),('p05'),('p06'),('p07'),('p07_privacy');

-- Notes one lock wait of a lane and, for an execute, returns the claim. Only
-- the claim holder can return it: the lease token and operation key must match
-- a running job. If that row is busy as well, the lease expires as before.
create function private.ops_lock_wait(p_lane text,p_request jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_org uuid;v_job uuid;v_hash text;v_key uuid;gave_back boolean:=false;
begin
 perform private.ops_identity(p_lane);
 if p_lane is null or p_lane not in ('p01','p05','p06','p07','p07_privacy') then perform private.fail('VALIDATION_FAILED');end if;
 if p_request is not null then
  v_org:=(p_request->>'org_id')::uuid;v_job:=(p_request->>'job_id')::uuid;v_key:=(p_request->>'operation_key')::uuid;
  v_hash:=encode(extensions.digest(p_request->>'lease_token','sha256'),'hex');
  begin
   if p_lane='p07_privacy' then
    update private.p07_privacy_jobs x set state='pending',attempts=greatest(x.attempts-1,0),lease_until=null,
     next_attempt_at=clock_timestamp()+interval '5 seconds'
    where x.id=v_job and x.org_id is not distinct from v_org and x.state='running'
     and x.lease_hash=v_hash and x.operation_key=v_key;
   else
    update core.outbox_jobs j set state='retry_wait',attempts=greatest(j.attempts-1,0),lease_until=null,
     next_attempt_at=clock_timestamp()+interval '5 seconds',version=j.version+1
    where j.org_id=v_org and j.id=v_job and j.state='running' and case p_lane
     when 'p01' then exists(select 1 from private.p01_jobs c where c.org_id=j.org_id and c.job_id=j.id and c.lease_hash=v_hash and c.operation_key=v_key)
     when 'p05' then exists(select 1 from private.p05_jobs c where c.org_id=j.org_id and c.job_id=j.id and c.lease_hash=v_hash and c.operation_key=v_key)
     when 'p06' then exists(select 1 from private.p06_jobs c where c.org_id=j.org_id and c.job_id=j.id and c.lease_hash=v_hash and c.operation_key=v_key)
     else exists(select 1 from private.p07_jobs c where c.org_id=j.org_id and c.job_id=j.id and c.lease_hash=v_hash and c.operation_key=v_key)
    end;
   end if;
   gave_back:=found;
  exception when lock_not_available then
   -- The job row is busy too: the lease runs out and the next claim takes it.
   gave_back:=false;
  end;
 end if;
 update private.ops_lock_waits w set waits=w.waits+1,returned=w.returned+gave_back::int,last_wait_at=clock_timestamp()
 where w.lane=p_lane;
 return gave_back;
end$$;
revoke all on function private.ops_lock_wait(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.ops_lock_wait(text,jsonb) to ftk_ops_p01,ftk_ops_p05,ftk_ops_p06,ftk_ops_p07,ftk_ops_p07_privacy;

-- Execute functions pass a lock wait on instead of recording it as a failed
-- attempt; the tick step rolls the work back and returns the claim.
do $patch$
declare target regprocedure;body text;expected integer;
begin
 for target,expected in select * from (values
  ('private.p01_worker_execute(text,jsonb,uuid[])'::regprocedure,1),
  ('private.p05_worker_execute(text,jsonb,uuid[])'::regprocedure,1),
  ('private.p06_worker_execute(text,jsonb,uuid[])'::regprocedure,2),
  ('private.p07_worker_execute(text,jsonb,uuid[])'::regprocedure,2),
  ('private.p07_privacy_execute(jsonb,uuid[])'::regprocedure,1)) v loop
  body:=pg_get_functiondef(target);
  if array_length(string_to_array(body,'when others then'),1)-1<>expected or strpos(body,'lock_not_available')>0 then
   raise exception 'Worker execute handler drift: %',target;
  end if;
  execute replace(body,'when others then',$r$when lock_not_available then raise;
 when others then$r$);
 end loop;
end$patch$;

do $patch$
declare body text:=pg_get_functiondef('private.ops_tick_step(text,text,jsonb)'::regprocedure);
 pairs text[][]:=array[
  [$a$ n integer;
 required integer;
begin
$a$,$b$ n integer;
 required integer;
 busy boolean:=false;
begin
$b$],
  [$a$ failures:=coalesce((ctx->>'failures')::int,0);
$a$,$b$ failures:=coalesce((ctx->>'failures')::int,0);
 busy:=coalesce((ctx->>'busy')::boolean,false);
$b$],
  [$a$  it_code:=null;it_claim_error:=false;
$a$,$b$  it_code:=null;it_claim_error:=false;busy:=false;
$b$],
  [$a$   begin
    if lane='p01' then job:=private.p01_jobs_claim($a$,$b$   begin
    perform pg_catalog.set_config('lock_timeout','200ms',true);
    if lane='p01' then job:=private.p01_jobs_claim($b$],
  [$a$   exception when others then
    it_code:=case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end;
    it_claim_error:=true;
   end;
$a$,$b$   exception when lock_not_available then
    -- A user transaction holds a row this claim needs: nothing was taken.
    busy:=true;
   when others then
    it_code:=case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end;
    it_claim_error:=true;
   end;
   if busy then perform private.ops_lock_wait(lane,null);end if;
$b$],
  [$a$'it_code',it_code,'it_claim_error',it_claim_error,
   'claimed',false,$a$,$b$'it_code',it_code,'it_claim_error',it_claim_error,'busy',busy,
   'claimed',false,$b$],
  [$a$   begin
    if lane='p01' then answer:=private.p01_worker_execute($a$,$b$   begin
    perform pg_catalog.set_config('lock_timeout','200ms',true);
    if lane='p01' then answer:=private.p01_worker_execute($b$],
  [$a$   exception when others then it_code:=case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end;
   end;
$a$,$b$   exception when lock_not_available then busy:=true;
   when others then it_code:=case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end;
   end;
   if busy then
    -- The work rolled back; the claim goes back with its attempt.
    claimed:=false;claims:=claims-1;
    perform private.ops_lock_wait(lane,job->'request');
   end if;
$b$],
  [$a$'claimed',claimed,'claims',claims,'failures',failures);$a$,$b$'claimed',claimed,'claims',claims,'failures',failures,'busy',busy);$b$],
  [$a$  if ctx ? 'visit_at' and not coalesce((ctx->>'it_claim_error')::boolean,false)
$a$,$b$  -- A lock wait leaves due work in place for the next visit.
  if ctx ? 'visit_at' and not coalesce((ctx->>'it_claim_error')::boolean,false) and not coalesce((ctx->>'busy')::boolean,false)
$b$],
  [$a$  ctx:=ctx-'claimed'-'it_code'-'it_claim_error';
$a$,$b$  ctx:=ctx-'claimed'-'it_code'-'it_claim_error'-'busy';
$b$]];
 i integer;
begin
 for i in 1..array_length(pairs,1) loop
  if array_length(string_to_array(body,pairs[i][1]),1)<>2 then raise exception 'Ops tick step anchor % drift',i;end if;
  body:=replace(body,pairs[i][1],pairs[i][2]);
 end loop;
 execute body;
end$patch$;
commit;
