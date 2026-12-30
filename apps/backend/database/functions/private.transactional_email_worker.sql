CREATE OR REPLACE FUNCTION private.transactional_email_worker(r jsonb, aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare j core.outbox_jobs;s private.transactional_email_jobs;n core.notifications;cfg private.invitation_sender_config;resolved_recipient jsonb;token text;api_key text;phase text:=aux->>'email_phase';ok boolean;rendered jsonb;not_before timestamptz;
begin
 if phase='claim' then
  select q.* into j from core.outbox_jobs q join private.transactional_email_jobs t on t.job_id=q.id where q.kind='transactional_email' and ((q.state in ('pending','retry_wait') and coalesce(q.next_attempt_at,clock_timestamp())<=clock_timestamp()) or (q.state='running' and q.lease_until<=clock_timestamp())) order by q.created_at,q.id limit 1;
  if j.id is null then return jsonb_build_object('_internal_invitation',null);end if;
  perform 1 from core.organizations where id=j.org_id for update;
  select q.* into j from core.outbox_jobs q where q.id=j.id and ((q.state in ('pending','retry_wait') and coalesce(q.next_attempt_at,clock_timestamp())<=clock_timestamp()) or (q.state='running' and q.lease_until<=clock_timestamp())) for update skip locked;
  if j.id is null then return jsonb_build_object('_internal_invitation',null);end if;
  select * into s from private.transactional_email_jobs where job_id=j.id for update;ok:=private.transactional_email_allowed(j,s);
  if not ok or j.attempts>=10 or s.first_attempt_at<clock_timestamp()-interval '23 hours' then
   update core.outbox_jobs set state=case when not ok then 'cancelled' else 'failed' end,lease_until=null,version=version+1 where id=j.id;
   update private.transactional_email_jobs set safe_error_code=case when not ok then 'NOTIFICATION_UNAVAILABLE' else 'DELIVERY_OUTCOME_UNKNOWN' end where job_id=j.id;return jsonb_build_object('_internal_invitation',null);
  end if;
  select * into n from core.notifications where org_id=j.org_id and id=j.notification_id;
  not_before:=private.reminder_email_not_before(n);
  if s.purpose='reminder' and not_before>clock_timestamp() then
   update core.outbox_jobs set state='pending',lease_until=null,next_attempt_at=not_before,version=version+1 where id=j.id;
   return jsonb_build_object('_internal_invitation',null);
  end if;
  select * into cfg from private.invitation_sender_config where org_id=j.org_id;
  select decrypted_secret into api_key from vault.decrypted_secrets where id=coalesce(s.resend_secret_id,cfg.resend_secret_id);
  if api_key is null or api_key='' then
   update core.outbox_jobs set state='failed',lease_until=null,version=version+1 where id=j.id;
   update private.transactional_email_jobs set safe_error_code='SERVICE_UNAVAILABLE' where job_id=j.id;return jsonb_build_object('_internal_invitation',null);
  end if;
  select * into n from core.notifications where org_id=j.org_id and id=j.notification_id;
  resolved_recipient:=private.transactional_email_recipient(j.org_id,n.recipient_person_id,s.center_id);token:=encode(extensions.gen_random_bytes(32),'hex');
  if s.payload is null then
   begin rendered:=private.notification_email_selection(n,cfg.from_email,resolved_recipient->>'email',cfg.app_origin);
   exception when sqlstate 'P0001' then
    if sqlerrm<>'POLICY_NOT_CONFIGURED' then raise;end if;
    update core.outbox_jobs set state='failed',lease_until=null,version=version+1 where id=j.id;
    update private.transactional_email_jobs set safe_error_code='POLICY_NOT_CONFIGURED' where job_id=j.id;
    return jsonb_build_object('_internal_invitation',null);
   end;
   update private.transactional_email_jobs set content_template_id=(rendered->>'template_id')::uuid,content_language=rendered->>'language',content_version=(rendered->>'version')::bigint where job_id=j.id;
  end if;
  update private.transactional_email_jobs set lease_hash=encode(extensions.digest(token,'sha256'),'hex'),first_attempt_at=coalesce(first_attempt_at,clock_timestamp()),recipient=coalesce(s.recipient,resolved_recipient->>'email'),account_id=coalesce(s.account_id,(resolved_recipient->>'account_id')::uuid),resend_secret_id=coalesce(s.resend_secret_id,cfg.resend_secret_id),safe_error_code=null,
   payload=coalesce(s.payload,rendered->'payload') where job_id=j.id returning * into s;
  update core.outbox_jobs set state='running',attempts=attempts+1,lease_until=clock_timestamp()+interval '2 minutes',version=version+1 where id=j.id;
  return jsonb_build_object('_internal_email',jsonb_build_object('job_id',j.id,'org_id',j.org_id,'lease_token',token,'api_key',api_key,'payload',s.payload));
 end if;
 if phase is null or phase not in ('authorize','finish') then perform private.fail('FORBIDDEN');end if;
 if exists(select 1 from private.erasure_deadline_emails e where e.id=(r->>'job_id')::uuid) then
  return private.erasure_deadline_email_worker(r,aux);
 end if;
 perform 1 from core.organizations where id=(r->>'org_id')::uuid for update;
 select * into j from core.outbox_jobs where org_id=(r->>'org_id')::uuid and id=(r->>'job_id')::uuid and kind='transactional_email' for update;
 select * into s from private.transactional_email_jobs where job_id=j.id for update;
 if j.id is null or s.job_id is null or s.lease_hash is distinct from encode(extensions.digest(r->>'lease_token','sha256'),'hex') then perform private.fail('FORBIDDEN');end if;
 if phase='finish' and j.state='succeeded' and j.provider_reference=aux->>'provider_reference' then return jsonb_build_object('state',j.state);end if;
 if j.state<>'running' or j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 ok:=private.transactional_email_allowed(j,s);select * into n from core.notifications where org_id=j.org_id and id=j.notification_id;
 not_before:=private.reminder_email_not_before(n);
 if phase='authorize' then return jsonb_build_object('authorized',ok and (s.purpose<>'reminder' or not_before<=clock_timestamp()));end if;
 if ok and s.purpose='reminder' and not_before>clock_timestamp() and aux->>'provider_reference' is null then
  update core.outbox_jobs set state='retry_wait',attempts=greatest(attempts-1,0),lease_until=null,next_attempt_at=not_before,version=version+1 where id=j.id;
  return jsonb_build_object('state','retry_wait');
 end if;
 if aux->>'provider_reference' is not null and aux->>'provider_reference' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then perform private.fail('VALIDATION_FAILED');end if;
 update core.outbox_jobs set state=case when aux->>'provider_reference' is not null then 'succeeded' when not ok then 'cancelled' when aux->>'retryable'='true' and attempts<10 and s.first_attempt_at>clock_timestamp()-interval '23 hours' then 'retry_wait' else 'failed' end,provider_reference=coalesce(aux->>'provider_reference',provider_reference),lease_until=null,next_attempt_at=clock_timestamp()+make_interval(secs=>30*(2^greatest(attempts-1,0))::int),version=version+1 where id=j.id returning * into j;
 update private.transactional_email_jobs set safe_error_code=case when j.state='succeeded' then null when j.state='cancelled' then 'NOTIFICATION_UNAVAILABLE' when aux->>'retryable'='false' then 'EMAIL_REJECTED' else 'DELIVERY_OUTCOME_UNKNOWN' end where job_id=j.id;
 return jsonb_build_object('state',j.state);
end$function$;
