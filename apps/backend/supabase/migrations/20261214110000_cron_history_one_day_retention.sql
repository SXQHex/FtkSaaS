begin;
-- pg_cron writes one technical history row per tick. Five ops lanes tick every
-- five seconds, so a seven day window alone (~600k rows) exceeded the hosted
-- Free plan database size. Keep one day of scheduler history and give the
-- invitation lane the same bounded pruning, limited to its own job rows.
do $patch$
declare body text; old_window text:=$w$d.end_time<clock_timestamp()-interval '7 days'$w$;
 anchor text:=$a$ if session_user::text<>'ftk_ops_invitation' then perform private.fail('FORBIDDEN');end if;$a$;
begin
 body:=pg_get_functiondef('private.ops_finish(text,text,text,integer,integer,integer)'::regprocedure);
 if array_length(string_to_array(body,old_window),1)<>2 then raise exception 'Ops cron retention anchor drift';end if;
 execute replace(body,old_window,$w$d.end_time<clock_timestamp()-interval '1 day'$w$);

 body:=pg_get_functiondef('private.invitation_dispatch()'::regprocedure);
 if array_length(string_to_array(body,anchor),1)<>2 then raise exception 'Invitation dispatch identity anchor drift';end if;
 -- The 30 second job reaches this window once per hour; 1000 rows per hour
 -- stays well above its 120 rows per hour of history.
 execute replace(body,anchor,anchor||$p$
 if to_regclass('cron.job_run_details') is not null and extract(minute from statement_timestamp())=0 and extract(second from statement_timestamp())<30 then
  execute $prune$delete from cron.job_run_details where runid in (select d.runid from cron.job_run_details d join cron.job j on j.jobid=d.jobid where j.username=session_user and j.jobname='ftksaas-invitations' and d.end_time<clock_timestamp()-interval '1 day' order by d.runid limit 1000)$prune$;
 end if;$p$);
end$patch$;
commit;
