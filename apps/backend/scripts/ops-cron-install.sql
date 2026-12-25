-- Run only after this exact source passes candidate/main clean and development CD.
-- No tenant or product limits are invented: unbound workers heartbeat idle.
-- Intervals follow the lane tick budget: p01 5 s, p05 15 s, p06 30 s, p07 5 min.
-- p07_privacy works every 5 min only in the night window, 00.00-02.00 UTC (03.00-05.00 Turkey time).
begin;
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to ftk_ops_p01,ftk_ops_p05,ftk_ops_p06,ftk_ops_p07,ftk_ops_p07_privacy;
grant ftk_ops_p01,ftk_ops_p05,ftk_ops_p06,ftk_ops_p07,ftk_ops_p07_privacy to postgres;
set local role ftk_ops_p01;
select cron.schedule('ftksaas-gunluk-rezervasyon','5 seconds',private.ops_cron_command('p01'));
reset role;
set local role ftk_ops_p05;
select cron.schedule('ftksaas-gunluk-bildirim','15 seconds',private.ops_cron_command('p05'));
reset role;
set local role ftk_ops_p06;
select cron.schedule('ftksaas-aktarma-isleri','30 seconds',private.ops_cron_command('p06'));
reset role;
set local role ftk_ops_p07;
select cron.schedule('ftksaas-zamanlanmis-isler','*/5 * * * *',private.ops_cron_command('p07'));
reset role;
set local role ftk_ops_p07_privacy;
select cron.schedule('ftksaas-veri-silme','*/5 0,1 * * *',private.ops_cron_command('p07_privacy'));
reset role;
revoke ftk_ops_p01,ftk_ops_p05,ftk_ops_p06,ftk_ops_p07,ftk_ops_p07_privacy from postgres;
revoke usage on schema cron from ftk_ops_p01,ftk_ops_p05,ftk_ops_p06,ftk_ops_p07,ftk_ops_p07_privacy;
update private.ops_worker_health set enabled=true;
commit;
