CREATE OR REPLACE FUNCTION private.cron_history_prune()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare walked bigint; reached bigint; recent boolean;
begin
 if to_regclass('cron.job_run_details') is null then return;end if;
 update private.cron_history_prune_state s set ran_at=clock_timestamp()
  where s.singleton in (select x.singleton from private.cron_history_prune_state x where x.ran_at<=clock_timestamp()-interval '5 minutes' for update skip locked)
  returning s.last_runid into walked;
 if not found then return;end if;
 -- This scheduler's own technical rows and rows of jobs that no longer exist. The walk starts over at the first
 -- row still inside the shortest window or at the end of the table.
 execute $prune$with batch as materialized (
   select d.runid,d.jobid,d.status,d.end_time,d.start_time from cron.job_run_details d where d.runid>$1 order by d.runid limit 200
  ), pruned as (
   delete from cron.job_run_details d using batch b left join cron.job j on j.jobid=b.jobid
   where d.runid=b.runid and (j.jobid is null or j.jobname in ('ftksaas-ops-p01','ftksaas-ops-p05','ftksaas-ops-p06','ftksaas-ops-p07','ftksaas-ops-p07_privacy','ftksaas-invitations',
     'ftksaas-gunluk-rezervasyon','ftksaas-gunluk-bildirim','ftksaas-aktarma-isleri','ftksaas-zamanlanmis-isler','ftksaas-veri-silme','ftksaas-eposta'))
    and b.end_time<clock_timestamp()-case when b.status='succeeded' then interval '24 hours' else interval '14 days' end
  ) select max(b.runid),count(*)<200 or coalesce(bool_or(coalesce(b.end_time,b.start_time)>=clock_timestamp()-interval '24 hours'),false) from batch b$prune$
  into reached,recent using walked;
 update private.cron_history_prune_state s set last_runid=case when recent then 0 else reached end where s.singleton;
end$function$;
