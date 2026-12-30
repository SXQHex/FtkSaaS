CREATE OR REPLACE FUNCTION private.p01_jobs_claim(p_org uuid, p_ids uuid[], p_limit integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare claim_at timestamptz;item record;job core.outbox_jobs;ctx private.p01_jobs;jid uuid;idx int:=1;tok text;out_json jsonb:='[]';fingerprint text;
begin
 perform private.p01_worker_scope(p_org);
 if p_limit<1 or p_limit>50 then perform private.fail('VALIDATION_FAILED');end if;
 perform 1 from core.organizations where id=p_org for share;
 -- One worker discovers new jobs. Other claimers can lease already committed work.
 if pg_try_advisory_xact_lock(hashtextextended('p01.job.discovery.'||p_org,0)) then
 perform private.series_memberships_fill(p_org);
 -- Bound discovery; every job has immutable operation and domain target.
 for item in select 'seat_offer_expire_v1' op,o.id target,'offer:'||o.id::text fingerprint from core.seat_offers o join core.sessions s on s.org_id=o.org_id and s.id=o.session_id where o.org_id=p_org and o.state='active' and (o.expires_at<=clock_timestamp() or s.state<>'planned') and not exists(select 1 from core.outbox_jobs j where j.org_id=p_org and j.dedupe_key='offer:'||o.id::text) order by o.expires_at,o.id limit 50 loop
  jid:=private.new_id(p_ids,idx);idx:=idx+1;
  insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at) values(jid,p_org,'p01.'||item.op,item.fingerprint,'pending',0,clock_timestamp()) on conflict do nothing;
  if found then insert into private.p01_jobs(job_id,org_id,operation,target_id) values(jid,p_org,item.op,item.target);end if;
 end loop;
 for item in select s.id target from core.sessions s where s.org_id=p_org and s.state<>'planned' and exists(select 1 from core.waitlist_entries w where w.org_id=p_org and w.session_id=s.id and w.state in ('waiting','offered')) and not exists(select 1 from core.outbox_jobs j where j.org_id=p_org and j.dedupe_key='p01.cancel:'||s.id::text) order by s.id limit 50 loop
  jid:=private.new_id(p_ids,idx);idx:=idx+1;
  insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at) values(jid,p_org,'p01.seat_offer_expire_v1','p01.cancel:'||item.target::text,'pending',0,clock_timestamp()) on conflict do nothing;
  if found then insert into private.p01_jobs(job_id,org_id,operation,target_id) values(jid,p_org,'seat_offer_expire_v1',item.target);end if;
 end loop;
 for item in select 'request_expire_v1' op,q.id target,'request:'||q.id::text||':'||q.version::text fingerprint from core.lesson_requests q where q.org_id=p_org and q.state in ('pending','alternative_offered') and coalesce(q.expires_at,q.requested_start)<=clock_timestamp() and (q.state='pending' or not exists(select 1 from core.request_alternatives a where a.org_id=p_org and a.request_id=q.id and a.state in ('offered','accepted') and a.starts_at>clock_timestamp())) and not exists(select 1 from core.outbox_jobs j where j.org_id=p_org and j.dedupe_key='request:'||q.id::text||':'||q.version::text) order by q.created_at,q.id limit 50 loop
  jid:=private.new_id(p_ids,idx);idx:=idx+1;
  insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at) values(jid,p_org,'p01.'||item.op,item.fingerprint,'pending',0,clock_timestamp()) on conflict do nothing;
  if found then insert into private.p01_jobs(job_id,org_id,operation,target_id) values(jid,p_org,item.op,item.target);end if;
 end loop;
 for item in with candidates as (
  select q.target,q.starts_at,
   md5(q.queue_key||':'||q.session_version::text||':'||q.window_id::text||':'||q.duration_id::text
    ||':'||h.reservations::text||':'||h.offers::text||':'||h.trials::text
    ||':'||private.capacity_discovery_key(p_org,q.target,h.male,h.female)||':'||assessment.fingerprint)
    fingerprint,assessment.fingerprint eligibility
  from (
   select s.id target,s.starts_at,s.nominal,s.version session_version,p.id window_id,duration.policy_id duration_id,
    string_agg(w.id::text||':'||w.version::text,',' order by w.joined_at,w.id) queue_key
   from core.sessions s join core.waitlist_entries w on w.org_id=s.org_id and w.session_id=s.id and w.state='waiting'
   cross join lateral private.policy_at(p_org,s.center_id,'reservation_window',clock_timestamp()) p
   join lateral private.wait_offer_minutes(p_org,s.center_id,statement_timestamp()) duration on duration.minutes is not null
   where s.org_id=p_org and s.state='planned' and p.value->>'kind'='window' and private.center_accessible(p_org,s.center_id)
    and clock_timestamp()>=s.starts_at-make_interval(mins=>(p.value->>'opens_minutes_before')::int)
    and clock_timestamp()<least(s.starts_at,s.starts_at-make_interval(mins=>(p.value->>'closes_minutes_before')::int))
   group by s.id,p.id,duration.policy_id
  ) q
  cross join lateral private.session_occupancy(p_org,q.target,clock_timestamp()) h
  cross join lateral (
   select md5(private.waitlist_offer_assessments(s)::text) fingerprint
   from core.sessions s where s.org_id=p_org and s.id=q.target and h.total<q.nominal
  ) assessment
  where h.total<q.nominal

 ) select c.target,c.fingerprint,previous.id previous_job from candidates c
  left join lateral (
   select j.id,split_part(j.dedupe_key,':',3) fingerprint,prior.offer_eligibility_observed
   from private.p01_jobs prior join core.outbox_jobs j on j.id=prior.job_id and j.org_id=prior.org_id
   where prior.org_id=p_org and prior.target_id=c.target and prior.operation='seat_offer_issue_v1'
   order by j.created_at desc,j.id desc limit 1
  ) previous on true
  where c.fingerprint is distinct from previous.fingerprint
   or (previous.offer_eligibility_observed is not null and c.eligibility is distinct from previous.offer_eligibility_observed)
  order by c.starts_at,c.target limit 50 loop
  jid:=private.new_id(p_ids,idx);idx:=idx+1;
  insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at) values(jid,p_org,'p01.seat_offer_issue_v1','issue:'||item.target::text||':'||item.fingerprint||':'||coalesce(item.previous_job::text,'initial'),'pending',0,clock_timestamp()) on conflict do nothing;
  if found then insert into private.p01_jobs(job_id,org_id,operation,target_id) values(jid,p_org,'seat_offer_issue_v1',item.target);end if;
 end loop;
 end if;
 claim_at:=clock_timestamp();
 -- Exhausted crashed leases become terminal instead of being silently retried forever.
 with exhausted as (
  select j.id from core.outbox_jobs j join private.p01_jobs c on c.job_id=j.id and c.org_id=p_org
  where j.org_id=p_org and j.state='running' and j.lease_until<=claim_at and j.attempts>=3
  order by j.id for update of j skip locked
 ) update core.outbox_jobs j set state='failed',lease_until=null,version=j.version+1 from exhausted x where x.id=j.id;
 for job in select j.* from core.outbox_jobs j where j.org_id=p_org and exists(select 1 from private.p01_jobs c where c.org_id=j.org_id and c.job_id=j.id offset 0) and j.attempts<3
   and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,'-infinity'::timestamptz)<=claim_at)
    or (j.state='running' and j.lease_until<=claim_at))
   order by j.created_at,j.id limit p_limit for update of j skip locked loop
  tok:=private.new_id(p_ids,idx)::text||private.new_id(p_ids,idx+1)::text;idx:=idx+2;
  update private.p01_jobs set lease_hash=encode(extensions.digest(tok,'sha256'),'hex'),operation_key=private.new_id(p_ids,idx),payload_hash=null,result=null where job_id=job.id returning * into ctx;idx:=idx+1;
  update core.outbox_jobs set state='running',attempts=attempts+1,lease_until=clock_timestamp()+interval '60 seconds',version=version+1 where id=job.id;
  out_json:=out_json||jsonb_build_array(jsonb_build_object('operation',ctx.operation,'request',jsonb_build_object('client_api_version',1,'request_id',private.new_id(p_ids,idx),'org_id',p_org,'operation_key',ctx.operation_key,'job_id',job.id,'lease_token',tok)));idx:=idx+1;
 end loop;
 return out_json;
end$function$;
