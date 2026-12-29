CREATE OR REPLACE FUNCTION private.p07_jobs_claim(org uuid, ids uuid[], lim integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare claim_at timestamptz;j core.outbox_jobs;s core.saas_subscriptions;c private.p07_jobs;id uuid;token text;idx int:=20;data jsonb:='[]';
begin
 perform private.p07_worker_scope(org);if lim not between 1 and 50 then perform private.fail('VALIDATION_FAILED');end if;
 perform 1 from core.organizations where id=org and state='active' for share;if not found then return '[]'::jsonb;end if;
 perform private.lock_worker_binding(org,'p07');
 -- One transaction discovers new work. Concurrent claims can consume already prepared jobs.
 if pg_try_advisory_xact_lock(hashtextextended('p07.discovery.'||org::text,0)) then
 for s in select x.* from core.saas_subscriptions x where x.org_id=org and ((x.period_end<=clock_timestamp() and x.state not in ('pending_payment','ended') and (x.state='active' or (x.state='grace' and coalesce(x.grace_until,x.period_end+interval '7 days')<=clock_timestamp()))) or exists(select 1 from core.saas_change_requests z where z.org_id=org and z.state='scheduled' and z.effective_at<=clock_timestamp())) order by x.created_at,x.id desc limit 1 loop
  id:=private.new_id(ids,idx);idx:=idx+1;
  insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at) values(id,org,'p07.boundary','p07.boundary:'||s.id::text||':'||s.version::text,'pending',0,clock_timestamp()) on conflict(org_id,dedupe_key) do nothing;
  if found then insert into private.p07_jobs(job_id,org_id,operation,subscription_id) values(id,org,'subscription_boundary_apply_v1',s.id);end if;
 end loop;
 end if;
 claim_at:=clock_timestamp();
 with expired as materialized (
  select j.id from core.outbox_jobs j join private.p07_jobs c on c.org_id=j.org_id and c.job_id=j.id
  where j.org_id=org and j.state='running' and j.lease_until<=claim_at and j.attempts>=3
  order by j.id for update of j skip locked
 ) update core.outbox_jobs j set state='failed',lease_until=null,version=j.version+1 from expired x where j.id=x.id;
 for j in select j.* from core.outbox_jobs j where j.org_id=org and exists(select 1 from private.p07_jobs c where c.org_id=j.org_id and c.job_id=j.id and c.operation='subscription_boundary_apply_v1' offset 0) and j.attempts<3
   and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,'-infinity'::timestamptz)<=claim_at)
    or (j.state='running' and j.lease_until<=claim_at))
   order by j.created_at,j.id limit lim for update of j skip locked loop
  token:=encode(extensions.gen_random_bytes(32),'hex');update private.p07_jobs set operation_key=private.new_id(ids,idx),lease_hash=encode(extensions.digest(token,'sha256'),'hex'),result=null,payload_hash=null where job_id=j.id returning * into c;idx:=idx+1;
  update core.outbox_jobs set state='running',attempts=attempts+1,lease_until=clock_timestamp()+interval '60 seconds',version=version+1 where id=j.id;
  data:=data||jsonb_build_array(jsonb_build_object('operation',c.operation,'request',jsonb_build_object('client_api_version',1,'request_id',private.new_id(ids,idx),'org_id',org,'job_id',j.id,'operation_key',c.operation_key,'lease_token',token)));idx:=idx+1;
 end loop;return data;
end$function$;
