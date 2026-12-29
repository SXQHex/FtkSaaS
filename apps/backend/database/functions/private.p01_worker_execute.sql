CREATE OR REPLACE FUNCTION private.p01_worker_execute(op text, r jsonb, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare offer_assessments jsonb;org uuid:=(r->>'org_id')::uuid;job core.outbox_jobs;c private.p01_jobs;s core.sessions;w core.waitlist_entries;o core.seat_offers;q core.lesson_requests;entity_id uuid;subject text;pid uuid;receipt_id uuid:=private.new_id(ids,3);idx int:=20;lim int;places bigint;close_at timestamptz;minutes int;code text;answer_result jsonb;trace uuid:=private.new_id(ids,1);mode text;
begin
 perform private.p01_worker_scope(org);
 if op in ('seat_offer_issue_v1','seat_offer_expire_v1') then
  perform 1 from core.organizations where id=org for share;
 else
  perform 1 from core.organizations where id=org for update;
 end if;
 select * into job from core.outbox_jobs where org_id=org and id=(r->>'job_id')::uuid for update;
 select * into c from private.p01_jobs where org_id=org and job_id=job.id;
 if c.job_id is null or c.operation<>op or c.lease_hash is distinct from encode(extensions.digest(r->>'lease_token','sha256'),'hex') or c.operation_key is distinct from (r->>'operation_key')::uuid then perform private.fail('FORBIDDEN');end if;
 if c.payload_hash is not null and c.payload_hash<>encode(extensions.digest((r-'request_id')::text,'sha256'),'hex') then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
 perform private.require_feature(org,case when op='request_expire_v1' then 'F09' else 'F12' end);
 if op='seat_offer_issue_v1' and not coalesce((select private.center_accessible(org,ss.center_id) from core.sessions ss where ss.org_id=org and ss.id=c.target_id),false) then perform private.fail('NOT_FOUND');end if;
 if job.state='succeeded' and c.result is not null then return c.result;end if;
 if job.state<>'running' or job.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 if op in ('seat_offer_issue_v1','seat_offer_expire_v1') then
  -- Cleanup jobs can target an individual offer or a whole cancelled session.
  select ss.* into s from core.sessions ss where ss.org_id=org and ss.id=case when op='seat_offer_issue_v1' then c.target_id
   else coalesce((select so.session_id from core.seat_offers so where so.org_id=org and so.id=c.target_id),c.target_id) end
  for update;
  if job.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 end if;
 begin
  if op='request_expire_v1' then
   perform private.require_feature(org,'F09');
   select * into q from core.lesson_requests where org_id=org and id=c.target_id for update;
   entity_id:=q.id;subject:='lesson_requests';pid:=q.person_id;
   if q.state in ('pending','alternative_offered') and coalesce(q.expires_at,q.requested_start)<=clock_timestamp() and (q.state='pending' or not exists(select 1 from core.request_alternatives a where a.org_id=org and a.request_id=q.id and a.state in ('offered','accepted') and a.starts_at>clock_timestamp())) then
    update core.lesson_requests set state='expired',version=version+1 where org_id=org and id=q.id;
    update core.request_alternatives set state='expired',version=version+1 where org_id=org and request_id=q.id and state in ('offered','accepted');
   else pid:=null;end if;
  elsif op='seat_offer_expire_v1' then
   perform private.require_feature(org,'F12');
   select * into o from core.seat_offers where org_id=org and id=c.target_id for update;
   entity_id:=o.id;subject:='seat_offers';pid:=o.person_id;
   if o.state='active' and (o.expires_at<=clock_timestamp() or s.state<>'planned') then
    update core.seat_offers set state=case when s.state<>'planned' then 'withdrawn' else 'expired' end,version=version+1 where org_id=org and id=o.id;
    update core.waitlist_entries set state='closed',version=version+1 where org_id=org and id=o.entry_id;
   else pid:=null;end if;
   if s.state<>'planned' then
    entity_id:=s.id;subject:='sessions';pid:=null;
    update core.seat_offers set state='withdrawn',version=version+1 where org_id=org and session_id=s.id and state='active';
    update core.waitlist_entries set state='closed',version=version+1 where org_id=org and session_id=s.id and state in ('waiting','offered');
   end if;
  elsif op='seat_offer_issue_v1' then
   perform private.require_feature(org,'F12');
   mode:=private.access_mode(org);if mode not in ('normal','grace') then perform private.fail('SERVICE_UNAVAILABLE');end if;
   entity_id:=s.id;subject:='sessions';
   select d.minutes into minutes from private.wait_offer_minutes(org,s.center_id,statement_timestamp()) d;
   if minutes is not null then
   offer_assessments:=private.waitlist_offer_assessments(s);
   update private.p01_jobs set offer_eligibility_observed=md5(offer_assessments::text)
    where job_id=job.id and org_id=org;

   close_at:=private.p01_wait_window(org,s);
   close_at:=least(close_at,clock_timestamp()+make_interval(mins=>minutes));
   select h.total into places from private.session_occupancy(org,s.id,clock_timestamp()) h;
   for w in select * from core.waitlist_entries where org_id=org and session_id=s.id and state='waiting' order by joined_at,id for update loop
    exit when places>=s.nominal or idx>cardinality(ids)-10;
    if (offer_assessments->>w.id::text) is distinct from 'ready' then continue; end if;
    begin
     perform private.capacity_check_locked_session(s,w.booking_category,false);
    exception when sqlstate 'P0001' then
     if sqlerrm in ('CAPACITY_FULL','VALIDATION_FAILED','POLICY_NOT_CONFIGURED') then continue; end if;
     raise;
    end;
    entity_id:=private.new_id(ids,idx);idx:=idx+1;subject:='seat_offers';pid:=w.person_id;
    insert into core.seat_offers(id,org_id,center_id,entry_id,session_id,person_id,expires_at,state,booking_category)
    values(entity_id,org,s.center_id,w.id,s.id,w.person_id,close_at,'active',w.booking_category);
    update core.waitlist_entries set state='offered',version=version+1 where org_id=org and id=w.id;
    insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload) values(private.new_id(ids,idx),org,pid,'seat_offer',entity_id,jsonb_build_object('offer_id',entity_id,'expires_at',close_at));idx:=idx+1;
    places:=places+1;
   end loop;
   end if;
   pid:=null; -- Each newly issued offer has its own inbox row above.
  else perform private.fail('FORBIDDEN');end if;
  if entity_id is null then perform private.fail('NOT_FOUND');end if;
  answer_result:=jsonb_build_object('ok',true,'data',jsonb_build_object('job_id',job.id,'state','succeeded','result_reference',jsonb_build_object('type',subject,'id',entity_id)),'trace_id',trace);
  insert into core.operation_receipts(id,org_id,actor_fingerprint,operation,key_hash,payload_hash,state,result,result_expires_at,business_reference) values(receipt_id,org,'worker:'||session_user,op,encode(extensions.digest(r->>'operation_key','sha256'),'hex'),encode(extensions.digest((r-'request_id')::text,'sha256'),'hex'),'succeeded',answer_result,clock_timestamp()+interval '30 days',entity_id);
  insert into core.audit_events(id,org_id,action,subject_table,subject_id,operation_id,diff) values(private.new_id(ids,4),org,op,subject,entity_id,receipt_id,jsonb_build_object('worker_role',session_user,'job_id',job.id));
  if pid is not null then insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload) values(private.new_id(ids,5),org,pid,'p01_expired',entity_id,jsonb_build_object('operation',op));end if;
  update core.outbox_jobs set state='succeeded',lease_until=null,version=version+1 where id=job.id;
  update private.p01_jobs set result=answer_result,payload_hash=encode(extensions.digest((r-'request_id')::text,'sha256'),'hex') where job_id=job.id;
  return answer_result;
 exception when lock_not_available then raise;
 when others then
  code:=case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end;
 end;
 update core.outbox_jobs set state=case when attempts>=3 then 'failed' else 'retry_wait' end,lease_until=null,next_attempt_at=clock_timestamp()+interval '5 seconds',version=version+1 where id=job.id;
 return jsonb_build_object('ok',false,'error',jsonb_build_object('code',code,'retryable',job.attempts<3,'trace_id',trace));
end$function$;
