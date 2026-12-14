begin;
-- Cron history retention, revised after the widened lane schedules:
-- 1. Ops pruning was gated on every 720th tick, hourly only while every lane
--    ticked every five seconds. With p05 15s, p06 30s and p07 lanes every
--    5 min it fired every 3 to 60 hours. Gate it on the wall clock: a tick
--    finishing in minute zero prunes one bounded batch of its own lane's rows.
-- 2. User decision: keep succeeded runs 3 days and other runs 14 days, so a
--    failure stays available for investigation across a weekend.
-- Both ops lanes and the invitation dispatcher get the same windows.
do $patch$
declare body text;
 old_gate text:=$g$(select h.ticks%720=0 from private.ops_worker_health h where h.lane=ops_finish.lane)$g$;
 old_window text:=$w$d.end_time<clock_timestamp()-interval '1 day'$w$;
 new_window text:=$w$d.end_time<clock_timestamp()-case when d.status='succeeded' then interval '3 days' else interval '14 days' end$w$;
begin
 body:=pg_get_functiondef('private.ops_finish(text,text,text,integer,integer,integer)'::regprocedure);
 if array_length(string_to_array(body,old_gate),1)<>2 then raise exception 'Ops cron prune gate anchor drift';end if;
 if array_length(string_to_array(body,old_window),1)<>2 then raise exception 'Ops cron retention anchor drift';end if;
 execute replace(replace(body,old_gate,$g$extract(minute from clock_timestamp())=0$g$),old_window,new_window);

 body:=pg_get_functiondef('private.invitation_dispatch()'::regprocedure);
 if array_length(string_to_array(body,old_window),1)<>2 then raise exception 'Invitation cron retention anchor drift';end if;
 execute replace(body,old_window,new_window);
end$patch$;
commit;
