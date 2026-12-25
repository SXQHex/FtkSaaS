begin;
-- Fix for 20261224050000. Renaming the Cron jobs unscheduled the old jobs, so
-- their history rows lost their cron.job row and the name match no longer
-- reached them: about 29 thousand rows would have stayed forever. History of a
-- job that no longer exists belongs to no scheduler and follows the same
-- retention windows (succeeded 24 hours, failed 14 days).
do $patch$
declare body text:=pg_get_functiondef('private.cron_history_prune()'::regprocedure);
 old_join text:=$a$using batch b join cron.job j on j.jobid=b.jobid
   where d.runid=b.runid and j.jobname in ($a$;
 new_join text:=$a$using batch b left join cron.job j on j.jobid=b.jobid
   where d.runid=b.runid and (j.jobid is null or j.jobname in ($a$;
 old_end text:=$a$'ftksaas-eposta')
    and b.end_time$a$;
 new_end text:=$a$'ftksaas-eposta'))
    and b.end_time$a$;
 old_note text:=$a$ -- This scheduler's own technical rows only.$a$;
 new_note text:=$a$ -- This scheduler's own technical rows and rows of jobs that no longer exist.$a$;
begin
 if array_length(string_to_array(body,old_join),1)<>2 or array_length(string_to_array(body,old_end),1)<>2
  or array_length(string_to_array(body,old_note),1)<>2 then raise exception 'Cron history prune anchor drift';end if;
 execute replace(replace(replace(body,old_join,new_join),old_end,new_end),old_note,new_note);
end$patch$;
revoke all on function private.cron_history_prune() from public,anon,authenticated,service_role;
commit;
