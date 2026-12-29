CREATE OR REPLACE FUNCTION private.p05_worker_execute(op text, r jsonb, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare org uuid:=(r->>'org_id')::uuid;j core.outbox_jobs;c private.p05_jobs;a core.automations;x private.p05_configuration_scopes;res core.reservations;sal core.sales;policy core.policy_versions;run_id uuid:=private.new_id(ids,2);nid uuid:=private.new_id(ids,20);out_data jsonb;code text;did uuid;subject text:='outbox_jobs';l core.leads;allowed boolean:=true;m private.automation_job_runs;t private.content_templates;reminder jsonb;
begin
 perform private.p05_worker_scope(org);if op='outbox_deliver_v1' then
  perform 1 from core.organizations where id=org for share;
 else perform 1 from core.organizations where id=org for update;end if;
 perform private.lock_worker_binding(org,'p05');
 select * into j from core.outbox_jobs where org_id=org and id=(r->>'job_id')::uuid for update;
 select * into c from private.p05_jobs where job_id=j.id and org_id=org;
 if c.job_id is null or c.operation<>op or c.operation_key is distinct from (r->>'operation_key')::uuid or c.lease_hash is distinct from encode(extensions.digest(r->>'lease_token','sha256'),'hex') or r->>'center_id' is not null then perform private.fail('FORBIDDEN');end if;
 if c.payload_hash is not null and c.payload_hash<>encode(extensions.digest((r-'request_id')::text,'sha256'),'hex') then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
 if j.state<>'succeeded' and (j.state<>'running' or j.lease_until<=clock_timestamp()) then perform private.fail('OPERATION_IN_PROGRESS');end if;
 begin
 if private.access_mode(org) not in ('normal','grace') then perform private.fail('SERVICE_UNAVAILABLE');end if;
 perform private.require_feature(org,'F26');
 if c.center_id is not null and not private.center_accessible(org,c.center_id) then perform private.fail('NOT_FOUND');end if;
 if op='automation_run_v1' then
  perform private.require_feature(org,'F24');select * into a from core.automations where org_id=org and id=c.automation_id;select * into x from private.p05_configuration_scopes where entity_id=a.id and org_id=org;
  if a.id is null or x.entity_id is null or not exists(select 1 from core.saas_subscriptions s join core.saas_plan_versions p on p.id=s.plan_version_id where s.org_id=org and p.name in ('pro','business')) or a.state<>'active' or private.automation_is_deleted(a.id) or not(c.center_id=any(x.execution_center_ids)) then perform private.fail('FORBIDDEN');end if;
  select * into m from private.automation_job_runs where org_id=org and id=c.run_id;
  if m.kind is distinct from 'manual' then
   if not x.enabled or not private.is_manager(org,x.creator_person_id,c.center_id) then perform private.fail('FORBIDDEN');end if;
  else
   -- Manual runs work while switched off; the initiator's live authority replaces the schedule gate.
   if m.automation_id<>a.id or m.center_id<>c.center_id or not private.is_manager(org,m.initiator_person_id,c.center_id) then perform private.fail('FORBIDDEN');end if;
  end if;
 elsif op='reminder_schedule_v1' then
  perform private.require_feature(org,'F27');
  if not exists(select 1 from core.saas_subscriptions s join core.saas_plan_versions p on p.id=s.plan_version_id where s.org_id=org and p.name in ('pro','business')) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 end if;
 if j.state='succeeded' and c.result is not null then return c.result;end if;

  if op='outbox_deliver_v1' then
   if j.kind<>'in_app' or j.notification_id is null or not exists(select 1 from core.notifications where org_id=org and id=j.notification_id and recipient_person_id=c.person_id) then perform private.fail('NOT_FOUND');end if;
   did:=j.notification_id;subject:='notifications';
  elsif op='reminder_schedule_v1' then
   reminder:=private.reminder_context(org,c.center_id,c.person_id,c.event_key,c.target_id);
   allowed:=reminder is not null and (c.reminder_source_version is null or reminder->>'source_version'=c.reminder_source_version);
   if allowed and (reminder->>'due_at')::timestamptz>clock_timestamp() then
    update core.outbox_jobs set state='pending',attempts=greatest(attempts-1,0),lease_until=null,next_attempt_at=(reminder->>'due_at')::timestamptz,version=version+1 where id=j.id;
    return jsonb_build_object('ok',true,'data',jsonb_build_object('job_id',j.id,'state','pending'),'trace_id',private.new_id(ids,1));
   end if;
   if allowed then
    insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload) values(nid,org,c.person_id,'reminder',c.target_id,jsonb_build_object('template_key','p05.'||c.event_key,'reminder_center_id',c.center_id,'reminder_source_version',reminder->>'source_version','subject',jsonb_build_object('type',reminder->>'subject_type','id',c.target_id)));
    did:=nid;subject:='notifications';
   else did:=j.id;subject:='outbox_jobs';end if;
  elsif op='automation_run_v1' then
   allowed:=private.automation_job_current(c,a);
   if allowed and a.action->>'kind'='send_reminder' and a.action->>'channel'='email' then allowed:=private.automation_email_recipient_ok(org,c.center_id,c.person_id);end if;
   if allowed then
    insert into core.automation_runs(id,org_id,automation_id,person_id,event_key,state) values(run_id,org,a.id,c.person_id,c.event_key,'running');
    if a.action->>'kind'='send_reminder' and a.action->>'channel'='email' then
     perform private.require_feature(org,'F27');
     if not private.reminder_email_ready(org) then perform private.fail('SERVICE_UNAVAILABLE');end if;
     t:=private.automation_email_template(org,a.action->>'template_key',private.content_languages(org,c.person_id,'notification'));
     if t.id is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
     -- The P14 enqueue trigger turns this record into the reminder-purpose email job.
     insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload) values(nid,org,c.person_id,'automation_email',c.person_id,jsonb_build_object('template_key',a.action->>'template_key','subject',jsonb_build_object('type','people','id',c.person_id),'reminder_center_id',c.center_id,'automation_id',a.id,'automation_version',a.version));
    elsif a.action->>'kind'='send_reminder' then
     perform private.require_feature(org,'F27');
     if a.action->>'channel'<>'in_app' then perform private.fail('SERVICE_UNAVAILABLE');end if;
     if private.p05_optional_allowed(org,c.person_id,'reminder') then insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload) values(nid,org,c.person_id,'reminder',case when a.trigger->>'kind' in ('pending_request','unclosed_attendance') then c.target_id else c.person_id end,jsonb_build_object('template_key',a.action->>'template_key','subject',jsonb_build_object('type',case a.trigger->>'kind' when 'pending_request' then 'lesson_requests' when 'unclosed_attendance' then 'sessions' else 'people' end,'id',case when a.trigger->>'kind' in ('pending_request','unclosed_attendance') then c.target_id else c.person_id end)));end if;
    elsif a.action->>'kind'='create_followup' then
     if a.action->>'assigned_to' is not null and not private.automation_assignee_allowed(org,c.center_id,(a.action->>'assigned_to')::uuid) then perform private.fail('FORBIDDEN');end if;
     select * into l from core.leads where org_id=org and center_id=c.center_id and person_id=c.person_id and state='open' order by created_at,id limit 1;
     insert into core.crm_activities(id,org_id,center_id,lead_id,person_id,kind,due_at,note) values(nid,org,c.center_id,l.id,c.person_id,'followup',clock_timestamp(),a.action->>'template_key');
     insert into private.p05_automation_activities values(nid,a.id,run_id);
     if a.action->>'assigned_to' is not null then insert into private.automation_followup_assignments(activity_id,org_id,assigned_person_id) values(nid,org,(a.action->>'assigned_to')::uuid);end if;
    else perform private.fail('VALIDATION_FAILED');end if;
    update private.p05_jobs set domain_result=case when a.action->>'kind'='create_followup' then jsonb_build_object('type','crm_activities','id',nid) when exists(select 1 from core.notifications n where n.org_id=org and n.id=nid) then jsonb_build_object('type','notifications','id',nid) end where job_id=j.id;
    update core.automation_runs set state='succeeded',version=version+1 where id=run_id;did:=run_id;subject:='automation_runs';
   else did:=j.id;subject:='outbox_jobs';end if;
  else perform private.fail('FORBIDDEN');end if;
  out_data:=jsonb_build_object('ok',true,'data',jsonb_build_object('job_id',j.id,'state','succeeded','result_reference',jsonb_build_object('type',subject,'id',did)),'trace_id',private.new_id(ids,1));
  insert into core.operation_receipts(id,org_id,actor_fingerprint,operation,key_hash,payload_hash,state,result,result_expires_at,business_reference) values(private.new_id(ids,3),org,'worker:p05:'||session_user,op,encode(extensions.digest(r->>'operation_key','sha256'),'hex'),encode(extensions.digest((r-'request_id')::text,'sha256'),'hex'),'succeeded',out_data,clock_timestamp()+interval '30 days',did);
  insert into core.audit_events(id,org_id,action,subject_table,subject_id,operation_id,diff) values(private.new_id(ids,4),org,op,subject,did,private.new_id(ids,3),jsonb_build_object('worker_role',session_user,'job_id',j.id,'center_id',c.center_id,'creator_person_id',x.creator_person_id));
  update core.outbox_jobs set state='succeeded',lease_until=null,version=version+1 where id=j.id;
  update private.p05_jobs set safe_error_code=null,result=out_data,payload_hash=encode(extensions.digest((r-'request_id')::text,'sha256'),'hex') where job_id=j.id;
  set constraints all immediate;set constraints all deferred;return out_data;
 exception when lock_not_available then raise;
 when others then if j.state='succeeded' then raise;end if;code:=case when SQLSTATE='P0001' and SQLERRM in ('FORBIDDEN','NOT_FOUND','VALIDATION_FAILED','PLAN_FEATURE_UNAVAILABLE','PLAN_LIMIT_REACHED','POLICY_NOT_CONFIGURED','SERVICE_UNAVAILABLE','BILLING_OPERATION_RESTRICTED','INVALID_STATE_TRANSITION','SUBSCRIPTION_NOT_STARTED') then SQLERRM when SQLSTATE in ('40001','40P01','55P03') then 'TEMPORARY_FAILURE' else 'INTEGRITY_VIOLATION' end;end;
 update private.p05_jobs set safe_error_code=code where job_id=j.id;
 update core.outbox_jobs set state=case when attempts>=3 then 'failed' else 'retry_wait' end,lease_until=null,next_attempt_at=clock_timestamp()+interval '5 seconds',version=version+1 where id=j.id;
 return jsonb_build_object('ok',false,'error',jsonb_build_object('code',code,'retryable',j.attempts<3,'trace_id',private.new_id(ids,1)));
end$function$;
