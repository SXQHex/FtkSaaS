begin;
-- User decision, 24 December 2026: keep succeeded cron runs 24 hours instead of
-- 3 days; failed runs stay 14 days. Evidence that work happened lives in the job
-- rows, receipts and worker health, not in cron.job_run_details, whose succeeded
-- rows only say a tick ran. The walk keeps its 300-row steps; it starts over at
-- the first row inside the new, shorter window.
do $patch$
declare body text;
 old_keep text:=$k$case when b.status='succeeded' then interval '3 days' else interval '14 days' end$k$;
 new_keep text:=$k$case when b.status='succeeded' then interval '24 hours' else interval '14 days' end$k$;
 old_recent text:=$r$>=clock_timestamp()-interval '3 days'$r$;
 new_recent text:=$r$>=clock_timestamp()-interval '24 hours'$r$;
begin
 body:=pg_get_functiondef('private.cron_history_prune()'::regprocedure);
 if array_length(string_to_array(body,old_keep),1)<>2 then raise exception 'Cron history retention anchor drift';end if;
 if array_length(string_to_array(body,old_recent),1)<>2 then raise exception 'Cron history restart anchor drift';end if;
 execute replace(replace(body,old_keep,new_keep),old_recent,new_recent);
end$patch$;
revoke all on function private.cron_history_prune() from public,anon,authenticated,service_role;
commit;
