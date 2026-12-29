begin;
-- The notification worker claims one job at a time. Looking for new reminders and automations before every
-- claim cost far more than the claim itself, so it now looks only when the prepared jobs run out.
-- The probe takes the same row locks as the claim: a job held elsewhere does not count as prepared.
do $edit$
declare fn regprocedure:='private.p05_jobs_claim(uuid,uuid[],integer)';src text:=pg_get_functiondef(fn);
 prior text:=$old$ if pg_try_advisory_xact_lock(hashtextextended('p05.discovery.'||org::text,0)) then$old$;
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %',fn;end if;
 if array_length(string_to_array(src,'declare run uuid;'),1)<>2 then raise exception 'Unexpected source in %',fn;end if;
 src:=replace(src,'declare run uuid;','declare prepared int;run uuid;');
 execute replace(src,prior,$new$ claim_at:=clock_timestamp();
 perform 1 from core.outbox_jobs j where j.org_id=org and exists(select 1 from private.p05_jobs c where c.org_id=j.org_id and c.job_id=j.id offset 0) and j.attempts<3
   and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,'-infinity'::timestamptz)<=claim_at)
    or (j.state='running' and j.lease_until<=claim_at))
   order by j.created_at,j.id limit lim for update of j skip locked;
 get diagnostics prepared=row_count;
 if prepared<lim and pg_try_advisory_xact_lock(hashtextextended('p05.discovery.'||org::text,0)) then$new$);
end$edit$;

-- A member without an account or with reminders off is dropped before the costly context is built. The context still decides.
do $edit$
declare fn regprocedure:='private.reminder_jobs_seed(uuid,uuid[])';src text:=pg_get_functiondef(fn);item record;
begin
 for item in select * from (values
  ($old$  where live.context is not null and (live.context->>'due_at')$old$,
   $new$  where private.p05_optional_allowed(org,q.person_id,'reminder') and live.context is not null and (live.context->>'due_at')$new$)
 ) x(prior,next) loop
  if array_length(string_to_array(src,item.prior),1)<>2 then raise exception 'Unexpected source in %',fn;end if;
  src:=replace(src,item.prior,item.next);
 end loop;
 execute src;
end$edit$;

-- A subscription that starts on the 31st ends on 28 February, then returns to the 31st.
-- The billing day therefore has to outlive a shorter month.
alter table private.p07_subscription_scope add column anchor_day smallint check(anchor_day between 1 and 31);
create function private.p07_anchor_day(s core.saas_subscriptions) returns int
language sql stable set search_path='' as $$
 select coalesce((select x.anchor_day from private.p07_subscription_scope x where x.subscription_id=s.id),extract(day from s.starts_at at time zone 'UTC'))::int
$$;
create function private.p07_next_boundary(boundary timestamptz,step interval,anchor_day int) returns timestamptz
language sql immutable set search_path='' as $$
 select (n.at+make_interval(days=>case when anchor_day>extract(day from b.at) and extract(day from b.at+interval '1 day')=1
   then least(anchor_day,extract(day from date_trunc('month',n.at)+interval '1 month -1 day'))::int-extract(day from n.at)::int else 0 end)) at time zone 'UTC'
 from (select boundary at time zone 'UTC' as at) b cross join lateral(select b.at+step as at) n
$$;
revoke all on function private.p07_anchor_day(core.saas_subscriptions),private.p07_next_boundary(timestamptz,interval,int) from public,anon,authenticated;
grant execute on function private.p07_anchor_day(core.saas_subscriptions),private.p07_next_boundary(timestamptz,interval,int) to service_role;

do $edit$
declare fn regprocedure:='private.p07_renew(uuid,uuid,uuid)';src text:=pg_get_functiondef(fn);item record;
begin
 for item in select * from (values
  ($old$step interval;cycles int:=0;due bigint;$old$,
   $new$step interval;cycles int:=0;due bigint;anchor int;$new$),
  ($old$period_start:=at;period_end:=at+step;cycles:=1;$old$,
   $new$period_start:=at;period_end:=at+step;cycles:=1;anchor:=extract(day from period_start at time zone 'UTC');$new$),
  ($old$  period_start:=s.period_end;period_end:=period_start+step;cycles:=1;$old$,
   $new$  anchor:=private.p07_anchor_day(s);
  period_start:=s.period_end;period_end:=private.p07_next_boundary(period_start,step,anchor);cycles:=1;$new$),
  ($old$loop period_start:=period_end;period_end:=period_start+step;cycles$old$,
   $new$loop period_start:=period_end;period_end:=private.p07_next_boundary(period_start,step,anchor);cycles$new$),
  ($old$p07_subscription_scope(subscription_id,period_start) values(s.id,period_start) on conflict(subscription_id) do update set period_start=excluded.period_start;$old$,
   $new$p07_subscription_scope(subscription_id,period_start,anchor_day) values(s.id,period_start,anchor) on conflict(subscription_id) do update set period_start=excluded.period_start,anchor_day=excluded.anchor_day;$new$)
 ) x(prior,next) loop
  if array_length(string_to_array(src,item.prior),1)<>2 then raise exception 'Unexpected source in %',fn;end if;
  src:=replace(src,item.prior,item.next);
 end loop;
 execute src;
end$edit$;

do $edit$
declare fn regprocedure:='private.p07_subscription_command(text,jsonb,uuid,uuid,uuid,uuid[])';src text:=pg_get_functiondef(fn);item record;
begin
 for item in select * from (values
  ($old$   for period_start in select x from generate_series(s.period_end,at,step) x limit 1201 loop
    cycles:=cycles+1;if cycles>1200 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
   end loop;
   period_end:=period_start+step;
$old$,
   $new$   loop
    period_start:=period_end;period_end:=private.p07_next_boundary(period_start,step,private.p07_anchor_day(s));
    cycles:=cycles+1;if cycles>1200 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
    exit when period_end>at;
   end loop;
$new$),
  ($old$p07_subscription_scope(subscription_id,period_start) values(s.id,ctx.period_start) on conflict(subscription_id) do update set period_start=excluded.period_start;$old$,
   $new$p07_subscription_scope(subscription_id,period_start,anchor_day) values(s.id,ctx.period_start,private.p07_anchor_day(s)) on conflict(subscription_id) do update set period_start=excluded.period_start,anchor_day=excluded.anchor_day;$new$)
 ) x(prior,next) loop
  if array_length(string_to_array(src,item.prior),1)<>2 then raise exception 'Unexpected source in %',fn;end if;
  src:=replace(src,item.prior,item.next);
 end loop;
 execute src;
end$edit$;

-- event_registration_debt_read has the same columns and holds only the rows this lookup can match.
drop index core.ix_149_debts;
commit;
