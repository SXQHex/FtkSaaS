begin;
-- Ops cron history pruning was gated on every 720th tick, which meant hourly
-- only while every lane ticked every five seconds. With the widened schedules
-- (p05 15s, p06 30s, p07 lanes 5 min) the same gate fires every 3, 6 and 60
-- hours, so a 1000-row batch no longer holds the one day window. Gate it on
-- the wall clock instead: every tick that finishes in minute zero prunes one
-- bounded batch of its own lane's rows, independent of the schedule.
do $patch$
declare body text;
 old_gate text:=$g$(select h.ticks%720=0 from private.ops_worker_health h where h.lane=ops_finish.lane)$g$;
begin
 body:=pg_get_functiondef('private.ops_finish(text,text,text,integer,integer,integer)'::regprocedure);
 if array_length(string_to_array(body,old_gate),1)<>2 then raise exception 'Ops cron prune gate anchor drift';end if;
 execute replace(body,old_gate,$g$extract(minute from clock_timestamp())=0$g$);
end$patch$;
commit;
