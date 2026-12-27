begin;
-- User decision 26 December 2026: the reservation (p01) and notification (p05)
-- lanes run every 30 seconds like the export lane (p06). The shortest waitlist
-- offer is one minute, so a 30 second tick keeps every hand-over well inside it.
-- With six times fewer p01 ticks, p01 gets the same 10 second tick budget as the
-- other lanes so a backlog still drains at the earlier rate.
do $patch$
declare body text:=pg_get_functiondef('private.ops_tick_step(text,text,jsonb)'::regprocedure);
 old_budget text:=$a$ -- p01 runs every five seconds; other lanes have longer intervals.
 budget numeric:=case when lane='p01' then 3 else 10 end;$a$;
 new_budget text:=$a$ -- Every lane runs every 30 seconds or less often.
 budget numeric:=10;$a$;
begin
 if array_length(string_to_array(body,old_budget),1)<>2 then raise exception 'Ops tick budget anchor drift';end if;
 execute replace(body,old_budget,new_budget);
end$patch$;
revoke all on function private.ops_tick_step(text,text,jsonb) from public,anon,authenticated,service_role;

-- Each job is altered by its owner, as in 20261214130000. Local and CI stacks
-- have no jobs and skip this block.
set local lock_timeout='35s';
do $interval$
declare
 lanes text[]:=array['p01','p05'];
 lane_name text;
 worker name;
 job_name text;
 job record;
 operator name:=current_user;
 added_membership boolean;
 owned_membership boolean;
 added_usage boolean;
 added_execute boolean;
begin
 if pg_catalog.to_regclass('cron.job') is null then return;end if;
 foreach lane_name in array lanes loop
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ftksaas.ops.'||lane_name,0));
 end loop;
 foreach lane_name in array lanes loop
  worker:=('ftk_ops_'||lane_name)::name;
  job_name:=case lane_name when 'p01' then 'ftksaas-gunluk-rezervasyon' else 'ftksaas-gunluk-bildirim' end;
  if exists(select 1 from cron.job j where j.jobname=job_name and j.username<>worker) then
   raise exception 'UNEXPECTED_OPS_CRON_JOB_OWNER for %',lane_name;
  end if;
  select j.jobid,j.database,j.command,j.schedule into job from cron.job j where j.jobname=job_name and j.username=worker;
  if job.jobid is null then continue;end if;
  if job.database<>current_database() or job.command<>private.ops_cron_command(lane_name)
   or job.schedule not in ((case lane_name when 'p01' then '5 seconds' else '15 seconds' end),'30 seconds') then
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
  perform cron.alter_job(job.jobid,schedule:='30 seconds');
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
$interval$;
commit;
