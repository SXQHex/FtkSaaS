CREATE OR REPLACE FUNCTION private.sync_session_booking_counts()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare changes text; delta record; remaining bigint;
begin
 if tg_op='TRUNCATE' then delete from private.session_booking_counts; return null; end if;
 -- Each transition relation is owned by the invoking statement. Group both sides
 -- before locking rows so a batch touches each session once, in primary-key order.
 if tg_op<>'DELETE' then
  changes:='select org_id,session_id,state,booking_category,1 as sign from incoming';
 end if;
 if tg_op<>'INSERT' then
  changes:=concat_ws(' union all ',changes,
   'select org_id,session_id,state,booking_category,-1 as sign from outgoing');
 end if;
 for delta in execute
  'select * from (select org_id,session_id,
    sum(case when state=''active'' then sign else 0 end) a,
    sum(case when state=''completed'' then sign else 0 end) c,
    sum(case when state=''active'' and booking_category in (''male'',''leader'') then sign else 0 end) m,
    sum(case when state=''active'' and booking_category in (''female'',''follower'') then sign else 0 end) f
   from ('||changes||') rows where state in (''active'',''completed'') group by org_id,session_id) totals
   where a<>0 or c<>0 or m<>0 or f<>0 order by org_id,session_id'
 loop
  if least(delta.a,delta.c,delta.m,delta.f)<0 or delta.m+delta.f>delta.a then
   update private.session_booking_counts b set active_count=b.active_count+delta.a,
    completed_count=b.completed_count+delta.c,male_count=b.male_count+delta.m,female_count=b.female_count+delta.f
   where b.org_id=delta.org_id and b.session_id=delta.session_id returning active_count+completed_count into strict remaining;
   if remaining=0 then delete from private.session_booking_counts where org_id=delta.org_id and session_id=delta.session_id; end if;
  else
   insert into private.session_booking_counts as b values(delta.org_id,delta.session_id,delta.a,delta.c,delta.m,delta.f)
   on conflict(org_id,session_id) do update set active_count=b.active_count+excluded.active_count,
    completed_count=b.completed_count+excluded.completed_count,male_count=b.male_count+excluded.male_count,
    female_count=b.female_count+excluded.female_count;
  end if;
 end loop;
 return null;
end $function$;
