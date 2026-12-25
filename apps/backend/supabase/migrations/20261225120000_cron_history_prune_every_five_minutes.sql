begin;
-- User decision 25 December 2026: the history walk runs at most every five
-- minutes and reads 200 rows instead of every minute and 300 rows. A steady
-- call deletes only the rows that expired since the previous call, so fewer and
-- smaller reads keep the same retention (succeeded 24 hours, failed 14 days)
-- while one walk still clears about 1.6 times the rows the schedulers add.
do $patch$
declare body text:=pg_get_functiondef('private.cron_history_prune()'::regprocedure);
 anchors text[]:=array[
  $a$x.ran_at<=clock_timestamp()-interval '1 minute'$a$,
  $a$order by d.runid limit 300$a$,
  $a$count(*)<300 or$a$];
 targets text[]:=array[
  $a$x.ran_at<=clock_timestamp()-interval '5 minutes'$a$,
  $a$order by d.runid limit 200$a$,
  $a$count(*)<200 or$a$];
begin
 for i in 1..array_length(anchors,1) loop
  if array_length(string_to_array(body,anchors[i]),1)<>2 then raise exception 'Cron history prune anchor drift';end if;
  body:=replace(body,anchors[i],targets[i]);
 end loop;
 execute body;
end$patch$;
revoke all on function private.cron_history_prune() from public,anon,authenticated,service_role;
commit;
