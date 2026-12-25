-- Admin-only diagnostics. No payloads, request tokens, passwords or person data.
select lane,enabled,last_started_at,last_finished_at,last_status,last_error_code,claimed,succeeded,failed,ticks,
 case when not enabled then 'disabled' when last_finished_at is null or last_finished_at<clock_timestamp()-case lane when 'p07' then interval '15 minutes' when 'p07_privacy' then interval '25 hours' else interval '2 minutes' end then 'stale' when last_status in ('claim_error','job_error') then 'error' else 'healthy' end health
from private.ops_worker_health order by lane;
select jobid,jobname,username,active,schedule from cron.job where jobname in ('ftksaas-gunluk-rezervasyon','ftksaas-gunluk-bildirim','ftksaas-aktarma-isleri','ftksaas-zamanlanmis-isler','ftksaas-veri-silme');
