begin;

-- An empty worker tick used to pay for work that did not exist: it generated
-- 4096 ids before each claim and rebuilt the full reminder context of every
-- active reservation, sale, registration and open debt in the organization.
-- Claims, leases, retries, due rules and schedules are unchanged.

-- Reminder discovery reads each active center's settings once, keeps rows whose
-- reminder is due and not queued yet, and only then asks reminder_context,
-- which stays the sole authority. The narrowing repeats its necessary
-- conditions: live source, enabled kind, future expiry and reached due time.
create or replace function private.reminder_jobs_seed(org uuid, ids uuid[]) returns void
language plpgsql security invoker set search_path='' as $$
declare item record;ctx jsonb;idx int:=1;jid uuid;fingerprint text;
begin
 if not private.reminder_licensed(org) then return;end if;
 for item in
  with settings as materialized (
   select c.id center_id,c.timezone tz,private.reminder_settings(org,c.id) cfg
   from core.centers c where c.org_id=org and c.state='active' and c.timezone is not null
  ), timing as materialized (
   select s.center_id,s.tz,
    coalesce((s.cfg->>'lesson_reminders_enabled')::boolean,false) lesson_on,
    make_interval(hours=>(s.cfg->>'lesson_reminder_hours')::int) lesson_lead,
    coalesce((s.cfg->>'package_reminders_enabled')::boolean,false) package_on,
    make_interval(days=>(s.cfg->>'package_reminder_days')::int) package_lead,
    coalesce((s.cfg->>'payment_reminders_enabled')::boolean,false) payment_on,
    make_interval(days=>(s.cfg->>'payment_reminder_days')::int) payment_lead
   from settings s
  ), due as materialized (
   select r.id,r.center_id,r.person_id,'lesson'::text kind,s.starts_at expires
   from timing t join core.sessions s on s.org_id=org and s.center_id=t.center_id
   join core.reservations r on r.org_id=org and r.session_id=s.id and r.center_id=t.center_id
   where t.lesson_on and s.state='planned' and s.actual_started_at is null and r.state='active'
    and s.starts_at>statement_timestamp() and s.starts_at<=clock_timestamp()+t.lesson_lead
   union all
   select s.id,s.center_id,s.person_id,'entitlement',s.valid_until
   from timing t join core.sales s on s.org_id=org and s.center_id=t.center_id
   where t.package_on and s.state='active' and s.valid_until>statement_timestamp()
    and ((s.valid_until at time zone t.tz)-t.package_lead) at time zone t.tz<=clock_timestamp()
   union all
   select r.id,r.center_id,r.person_id,'event',e.starts_at
   from timing t join core.event_registrations r on r.org_id=org and r.center_id=t.center_id
   join core.events e on e.org_id=org and e.id=r.event_id
   where t.lesson_on and r.state='active' and e.state='published' and e.actual_started_at is null
    and e.starts_at>statement_timestamp() and e.starts_at<=clock_timestamp()+t.lesson_lead
   union all
   select d.id,d.center_id,d.person_id,'payment',d.due_at
   from timing t join core.debts d on d.org_id=org and d.center_id=t.center_id
   where t.payment_on and d.state='open' and d.due_at>statement_timestamp()
    and ((d.due_at at time zone t.tz)-t.payment_lead) at time zone t.tz<=clock_timestamp()
  ), unqueued as materialized (
   select d.* from due d where not exists(select 1 from core.outbox_jobs j where j.org_id=org
    and j.dedupe_key='p05.'||d.kind||':'||d.id::text||':'||md5(extract(epoch from d.expires)::text) and j.kind='p05.reminder')
  )
  select q.id,q.center_id,q.person_id,q.kind from unqueued q
  cross join lateral(select private.reminder_context(org,q.center_id,q.person_id,q.kind,q.id) context offset 0) live
  where live.context is not null and (live.context->>'due_at')::timestamptz<=clock_timestamp()
  order by q.expires,q.id limit 200
 loop
  ctx:=private.reminder_context(org,item.center_id,item.person_id,item.kind,item.id);
  if ctx is null or (ctx->>'due_at')::timestamptz>clock_timestamp() then continue;end if;
  fingerprint:='p05.'||item.kind||':'||item.id::text||':'||md5(ctx->>'source_version');
  if exists(select 1 from core.outbox_jobs where org_id=org and kind='p05.reminder' and dedupe_key=fingerprint) then continue;end if;
  jid:=private.new_id(ids,idx);idx:=idx+1;
  insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at) values(jid,org,'p05.reminder',fingerprint,'pending',0,clock_timestamp()) on conflict do nothing;
  if found then insert into private.p05_jobs(job_id,org_id,operation,target_id,center_id,person_id,event_key,reminder_source_version) values(jid,org,'reminder_schedule_v1',item.id,item.center_id,item.person_id,item.kind,ctx->>'source_version');end if;
 end loop;
end$$;

-- A claim of one job uses at most 205 ids in p01 (four discovery loops of 50),
-- the slice up to 500 in p05 and 23 in the lanes that discover at most one job.
-- Execution keeps its full bank and is reached only with a claimed job.
do $patch$
declare b text:=pg_get_functiondef('private.ops_tick_step(text,text,jsonb)'::regprocedure);item record;anchor text;
begin
 for item in select * from (values
  ('p01_jobs_claim',256),('p05_jobs_claim',512),('p06_jobs_claim',32),('p07_jobs_claim',32),('p07_privacy_claim',32)
 ) v(claim,bank) loop
  anchor:='private.'||item.claim||'(org,private.ops_uuid_bank(4096),1)';
  if (length(b)-length(replace(b,anchor,'')))/length(anchor)<>1 then raise exception 'OPS_CLAIM_BANK_ANCHOR %',item.claim;end if;
  b:=replace(b,anchor,'private.'||item.claim||'(org,private.ops_uuid_bank('||item.bank||'),1)');
 end loop;
 execute b;
end$patch$;

commit;
