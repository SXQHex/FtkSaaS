CREATE OR REPLACE FUNCTION private.p05_jobs_claim(org uuid, ids uuid[], lim integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare prepared int;run uuid;claim_at timestamptz;j core.outbox_jobs;item record;jid uuid;idx int:=1;tok text;out_data jsonb:='[]';cfg record;candidate record;c uuid;fingerprint text;
begin
 perform private.p05_worker_scope(org);
 if lim<1 or lim>50 then perform private.fail('VALIDATION_FAILED');end if;
 perform 1 from core.organizations where id=org for share;
 perform private.lock_worker_binding(org,'p05');
 if private.access_mode(org) not in ('normal','grace') then return '[]';end if;
 perform private.require_feature(org,'F26');

 -- One transaction discovers new work. Concurrent claims can consume already prepared jobs.
 claim_at:=clock_timestamp();
 perform 1 from core.outbox_jobs j where j.org_id=org and exists(select 1 from private.p05_jobs c where c.org_id=j.org_id and c.job_id=j.id offset 0) and j.attempts<3
   and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,'-infinity'::timestamptz)<=claim_at)
    or (j.state='running' and j.lease_until<=claim_at))
   order by j.created_at,j.id limit lim for update of j skip locked;
 get diagnostics prepared=row_count;
 if prepared<lim and pg_try_advisory_xact_lock(hashtextextended('p05.discovery.'||org::text,0)) then
 perform private.reminder_jobs_seed(org,ids[301:500]);
 for cfg in select a.*,x.execution_center_ids,x.creator_person_id from core.automations a join private.p05_configuration_scopes x on x.entity_id=a.id join core.saas_subscriptions s on s.org_id=a.org_id join core.saas_plan_versions p on p.id=s.plan_version_id where a.org_id=org and a.state='active' and x.enabled and p.name in ('pro','business') and 'F24'=any(p.features) order by a.created_at,a.id loop
  exit when idx>200;
  foreach c in array cfg.execution_center_ids loop
   exit when idx>200;
   if not private.center_accessible(org,c) or not private.is_manager(org,cfg.creator_person_id,c) then continue;end if;
   begin
   run:=null;
   for candidate in select z.* from (select * from private.p05_automation_candidates(org,c,cfg.trigger) where cfg.trigger->>'kind' not in ('weekly','segment_entry') union all select * from private.automation_segment_candidates(org,c,(select a from core.automations a where a.id=cfg.id))) z where private.work_alert_after_activation(cfg.id,org,cfg.trigger->>'kind',z.target_id) and private.p07_automation_allowed(org,c,cfg.trigger,z.target_id) and not exists(select 1 from core.outbox_jobs j where j.org_id=org and j.kind='p05.automation' and j.dedupe_key='p05.automation:'||cfg.id::text||':'||cfg.version::text||':'||z.person_id::text||':'||z.event_key) and private.p05_segment_matches(org,c,z.person_id,cfg.segment_id) order by person_id,target_id limit 100 loop
    exit when idx>200;
    fingerprint:='p05.automation:'||cfg.id::text||':'||cfg.version::text||':'||candidate.person_id::text||':'||candidate.event_key;
    jid:=private.new_id(ids,idx);idx:=idx+1;
    insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at) values(jid,org,'p05.automation',fingerprint,'pending',0,clock_timestamp()) on conflict do nothing;
    if found then
     -- One scheduled pass per automation and center forms one run.
     if run is null then run:=private.new_id(ids,idx);idx:=idx+1;insert into private.automation_job_runs(id,org_id,automation_id,automation_version,center_id,kind,target_count) values(run,org,cfg.id,cfg.version,c,'scheduled',1);
     else update private.automation_job_runs set target_count=target_count+1 where id=run;end if;
     insert into private.p05_jobs(job_id,org_id,operation,target_id,center_id,person_id,automation_id,event_key,run_id) values(jid,org,'automation_run_v1',candidate.target_id,c,candidate.person_id,cfg.id,cfg.version::text||':'||candidate.event_key,run);
    end if;
    if cfg.trigger->>'kind'='segment_entry' then update private.automation_segment_members set processed_at=clock_timestamp() where automation_id=cfg.id and center_id=c and person_id=candidate.person_id;end if;
   end loop;
   exception when SQLSTATE 'P0001' then if SQLERRM not in ('POLICY_NOT_CONFIGURED','FORBIDDEN','PLAN_FEATURE_UNAVAILABLE','NOT_FOUND') then raise;end if;end;
  end loop;
 end loop;
 end if;
 claim_at:=clock_timestamp();
 with expired as materialized (
  select j.id from core.outbox_jobs j join private.p05_jobs c on c.org_id=j.org_id and c.job_id=j.id
  where j.org_id=org and j.state='running' and j.lease_until<=claim_at and j.attempts>=3
  order by j.id for update of j skip locked
 ), failed as (
  update core.outbox_jobs j set state='failed',lease_until=null,version=j.version+1 from expired x where j.id=x.id returning j.id
 ) update private.p05_jobs c set safe_error_code=coalesce(c.safe_error_code,'TEMPORARY_FAILURE') from failed f where c.org_id=org and c.job_id=f.id;

 for j in select j.* from core.outbox_jobs j where j.org_id=org and exists(select 1 from private.p05_jobs c where c.org_id=j.org_id and c.job_id=j.id offset 0) and j.attempts<3
   and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,'-infinity'::timestamptz)<=claim_at)
    or (j.state='running' and j.lease_until<=claim_at))
   order by j.created_at,j.id limit lim for update of j skip locked loop
  tok:=encode(extensions.gen_random_bytes(32),'hex');update private.p05_jobs set lease_hash=encode(extensions.digest(tok,'sha256'),'hex'),operation_key=private.new_id(ids,idx),payload_hash=null,result=null where job_id=j.id;idx:=idx+1;
  update core.outbox_jobs set state='running',attempts=attempts+1,lease_until=clock_timestamp()+interval '60 seconds',version=version+1 where id=j.id;
  select operation into fingerprint from private.p05_jobs where job_id=j.id;
  out_data:=out_data||jsonb_build_array(jsonb_build_object('operation',fingerprint,'request',jsonb_build_object('client_api_version',1,'request_id',private.new_id(ids,idx),'org_id',org,'operation_key',(select operation_key from private.p05_jobs where job_id=j.id),'job_id',j.id,'lease_token',tok)));idx:=idx+1;
 end loop;
 return out_data;
end$function$;
