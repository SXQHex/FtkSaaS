begin;
-- Cron worker redesign, step 4b. User decision, 24 December 2026: keep the lane
-- roles and give the Cron jobs descriptive names; privacy and erasure work only
-- in the night window, 03.00-05.00 Turkey time (00.00-02.00 UTC).
--   ftksaas-ops-p01         -> ftksaas-gunluk-rezervasyon   (p01, 5 seconds)
--   ftksaas-ops-p05         -> ftksaas-gunluk-bildirim      (p05, 15 seconds)
--   ftksaas-ops-p06         -> ftksaas-aktarma-isleri       (p06, 30 seconds)
--   ftksaas-ops-p07         -> ftksaas-zamanlanmis-isler    (p07, five minutes)
--   ftksaas-ops-p07_privacy -> ftksaas-veri-silme           (p07_privacy, nightly)
--   ftksaas-invitations     -> ftksaas-eposta               (invitation, 10 seconds)

-- History pruning keeps the old names so rows written before the rename age out.
do $patch$
declare body text:=pg_get_functiondef('private.cron_history_prune()'::regprocedure);
 old_names text:=$a$'ftksaas-ops-p01','ftksaas-ops-p05','ftksaas-ops-p06','ftksaas-ops-p07','ftksaas-ops-p07_privacy','ftksaas-invitations'$a$;
begin
 if array_length(string_to_array(body,old_names),1)<>2 then raise exception 'Cron history job list drift';end if;
 execute replace(body,old_names,old_names||$a$,
     'ftksaas-gunluk-rezervasyon','ftksaas-gunluk-bildirim','ftksaas-aktarma-isleri','ftksaas-zamanlanmis-isler','ftksaas-veri-silme','ftksaas-eposta'$a$);
end$patch$;
revoke all on function private.cron_history_prune() from public,anon,authenticated,service_role;

-- Each job is replaced by its owner, as the lane schedules were altered in
-- 20261214130000. Local and CI stacks have no jobs and skip this block.
set local lock_timeout='35s';
do $rename$
declare
 lanes text[]:=array['p01','p05','p06','p07','p07_privacy','invitation'];
 lane_name text;
 worker name;
 old_name text;
 new_name text;
 new_schedule text;
 job record;
 operator name:=current_user;
 added_membership boolean;
 owned_membership boolean;
 added_usage boolean;
 added_schedule boolean;
 added_unschedule boolean;
begin
 if pg_catalog.to_regclass('cron.job') is null then return;end if;
 foreach lane_name in array lanes[1:5] loop
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ftksaas.ops.'||lane_name,0));
 end loop;
 foreach lane_name in array lanes loop
  worker:=('ftk_ops_'||lane_name)::name;
  old_name:=case lane_name when 'invitation' then 'ftksaas-invitations' else 'ftksaas-ops-'||lane_name end;
  new_name:=case lane_name when 'p01' then 'ftksaas-gunluk-rezervasyon' when 'p05' then 'ftksaas-gunluk-bildirim'
   when 'p06' then 'ftksaas-aktarma-isleri' when 'p07' then 'ftksaas-zamanlanmis-isler'
   when 'p07_privacy' then 'ftksaas-veri-silme' else 'ftksaas-eposta' end;
  if exists(select 1 from cron.job j where j.jobname in (old_name,new_name) and j.username<>worker) then
   raise exception 'UNEXPECTED_OPS_CRON_JOB_OWNER for %',lane_name;
  end if;
  select j.jobid,j.database,j.command,j.schedule,j.active into job from cron.job j where j.jobname=old_name and j.username=worker;
  if job.jobid is null then continue;end if;
  if exists(select 1 from cron.job j where j.jobname=new_name) then raise exception 'OPS_CRON_JOB_EXISTS for %',lane_name;end if;
  new_schedule:=case lane_name when 'p07_privacy' then '*/5 0,1 * * *' else job.schedule end;
  if not job.active or job.database<>current_database() or job.command<>(case lane_name when 'invitation' then $c$select private.invitation_dispatch()$c$
   else private.ops_cron_command(lane_name) end)
   or job.schedule<>(case lane_name when 'p01' then '5 seconds' when 'p05' then '15 seconds' when 'p06' then '30 seconds'
    when 'p07' then '*/5 * * * *' when 'p07_privacy' then '*/5 0,12 * * *' else '10 seconds' end) then
   raise exception 'UNEXPECTED_OPS_CRON_JOB for %',lane_name;
  end if;
  added_membership:=not pg_has_role(operator,worker,'SET');
  added_usage:=not has_schema_privilege(worker,'cron','USAGE');
  added_schedule:=not has_function_privilege(worker,'cron.schedule(text,text,text)','EXECUTE');
  added_unschedule:=not has_function_privilege(worker,'cron.unschedule(bigint)','EXECUTE');
  if added_membership then
   select exists(select 1 from pg_auth_members m where m.roleid=worker::regrole
    and m.member=operator::regrole and m.grantor=operator::regrole) into owned_membership;
   execute format('grant %I to %I with set true granted by %I',worker,operator,operator);
  end if;
  if added_usage then execute format('grant usage on schema cron to %I',worker);end if;
  if added_schedule then execute format('grant execute on function cron.schedule(text,text,text) to %I',worker);end if;
  if added_unschedule then execute format('grant execute on function cron.unschedule(bigint) to %I',worker);end if;
  execute format('set local role %I',worker);
  perform cron.unschedule(job.jobid);
  perform cron.schedule(new_name,new_schedule,job.command);
  execute 'reset role';
  if added_unschedule then execute format('revoke execute on function cron.unschedule(bigint) from %I',worker);end if;
  if added_schedule then execute format('revoke execute on function cron.schedule(text,text,text) from %I',worker);end if;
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
$rename$;
commit;
