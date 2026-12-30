CREATE OR REPLACE FUNCTION private.invitation_worker(r jsonb, aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare warning jsonb;q core.outbox_jobs;i core.invitations;d private.invitation_deliveries;s private.invitation_delivery_state;
 cfg private.invitation_sender_config;token text;api_key text;phase text:=aux->>'invitation_phase';ok boolean;
begin
 if phase='claim' then perform private.email_events_prune();
  insert into private.invitation_ticks(request_id) values((r->>'request_id')::uuid) on conflict do nothing;
  if not found then return jsonb_build_object('_internal_invitation',null);end if;
  warning:=private.erasure_deadline_email_worker(r,jsonb_build_object('email_phase','claim'));
  if warning is not null then return warning;end if;

  select j.* into q from core.outbox_jobs j join private.invitation_deliveries x on x.job_id=j.id
   join private.invitation_sender_config c on c.org_id=j.org_id and c.enabled
   where j.kind='account_invitation' and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,clock_timestamp())<=clock_timestamp()) or (j.state='running' and j.lease_until<=clock_timestamp()))
   order by j.created_at,j.id limit 1;
  if q.id is null then return private.transactional_email_worker(r,jsonb_build_object('email_phase','claim'));end if;
  perform 1 from core.organizations where id=q.org_id for update;
  select j.* into q from core.outbox_jobs j where j.id=q.id and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,clock_timestamp())<=clock_timestamp()) or (j.state='running' and j.lease_until<=clock_timestamp())) for update skip locked;
  if q.id is null then return jsonb_build_object('_internal_invitation',null);end if;
  insert into private.invitation_delivery_state(job_id) values(q.id) on conflict do nothing;
  select * into s from private.invitation_delivery_state where job_id=q.id for update;
  select * into d from private.invitation_deliveries where job_id=q.id;
  select * into i from core.invitations where id=d.invitation_id and org_id=q.org_id for update;
  ok:=i.id is not null and i.state='pending' and i.expires_at>clock_timestamp()
   and private.access_mode(q.org_id) in ('normal','grace')
   and private.invitation_features(q.org_id,true)
   and (i.center_id is null or private.center_accessible(q.org_id,i.center_id))
   and private.can_invite(q.org_id,private.person_for(q.org_id,i.inviter_account_id),i.center_id,i.person_id)
   and not exists(select 1 from core.account_links where org_id=q.org_id and person_id=i.person_id and state='active');
  if not coalesce(ok,false) then
   update core.outbox_jobs set state='cancelled',lease_until=null,version=version+1 where id=q.id;
   update private.invitation_delivery_state set safe_error_code='INVITATION_UNAVAILABLE' where job_id=q.id;
   return jsonb_build_object('_internal_invitation',null);
  end if;
  -- Resend retains idempotency keys for 24h. Never resend an ambiguous old job.
  if q.attempts>=10 or s.first_attempt_at<clock_timestamp()-interval '23 hours' then
   update core.outbox_jobs set state='failed',lease_until=null,version=version+1 where id=q.id;
   update private.invitation_delivery_state set safe_error_code='TEMPORARY_FAILURE' where job_id=q.id;
   return jsonb_build_object('_internal_invitation',null);
  end if;
  select * into cfg from private.invitation_sender_config where org_id=q.org_id and enabled;
  select decrypted_secret into api_key from vault.decrypted_secrets where id=coalesce(s.resend_secret_id,cfg.resend_secret_id);
  if api_key is null or api_key='' then
   update core.outbox_jobs set state='failed',lease_until=null,version=version+1 where id=q.id;
   update private.invitation_delivery_state set safe_error_code='SERVICE_UNAVAILABLE' where job_id=q.id;
   return jsonb_build_object('_internal_invitation',null);
  end if;
  begin perform private.invitation_content(q.id,q.org_id,i.person_id);
  exception when sqlstate 'P0001' then
   if sqlerrm<>'POLICY_NOT_CONFIGURED' then raise;end if;
   update core.outbox_jobs set state='failed',lease_until=null,version=version+1 where id=q.id;
   update private.invitation_delivery_state set safe_error_code='POLICY_NOT_CONFIGURED' where job_id=q.id;
   return jsonb_build_object('_internal_invitation',null);
  end;
  token:=encode(extensions.gen_random_bytes(32),'hex');
  update private.invitation_delivery_state set lease_hash=encode(extensions.digest(token,'sha256'),'hex'),
   first_attempt_at=coalesce(first_attempt_at,clock_timestamp()),from_email=coalesce(from_email,cfg.from_email),app_origin=coalesce(app_origin,cfg.app_origin),resend_secret_id=coalesce(resend_secret_id,cfg.resend_secret_id),safe_error_code=null where job_id=q.id returning * into s;
  update core.outbox_jobs set state='running',attempts=attempts+1,lease_until=clock_timestamp()+interval '2 minutes',version=version+1 where id=q.id;
  return jsonb_build_object('_internal_invitation',jsonb_build_object('job_id',q.id,'invitation_id',i.id,'org_id',q.org_id,'lease_token',token,
   'recipient',d.recipient,'sealed_token',d.sealed_token,'from_email',s.from_email,'app_origin',s.app_origin,'api_key',api_key,'catalog',private.invitation_content(q.id,q.org_id,i.person_id)));
 end if;
 if phase not in ('authorize','finish') then perform private.fail('FORBIDDEN');end if;
 perform 1 from core.organizations where id=(r->>'org_id')::uuid for update;
 select * into q from core.outbox_jobs where id=(r->>'job_id')::uuid and org_id=(r->>'org_id')::uuid and kind='account_invitation' for update;
 select * into s from private.invitation_delivery_state where job_id=q.id for update;
 if q.id is null or s.job_id is null or s.lease_hash is distinct from encode(extensions.digest(r->>'lease_token','sha256'),'hex') then perform private.fail('FORBIDDEN');end if;
 if phase='finish' and q.state='succeeded' and q.provider_reference=aux->>'provider_reference' then return jsonb_build_object('state',q.state);end if;
 if q.state<>'running' or q.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 select x.* into i from core.invitations x join private.invitation_deliveries z on z.invitation_id=x.id where z.job_id=q.id and x.org_id=q.org_id for update;
 ok:=i.state='pending' and i.expires_at>clock_timestamp() and private.access_mode(q.org_id) in ('normal','grace')
  and private.invitation_features(q.org_id,true)
  and (i.center_id is null or private.center_accessible(q.org_id,i.center_id))
  and exists(select 1 from private.invitation_sender_config where org_id=q.org_id and enabled)
  and private.can_invite(q.org_id,private.person_for(q.org_id,i.inviter_account_id),i.center_id,i.person_id)
  and not exists(select 1 from core.account_links where org_id=q.org_id and person_id=i.person_id and state='active');
 if phase='authorize' then return jsonb_build_object('authorized',coalesce(ok,false));end if;
 if aux->>'provider_reference' is not null and aux->>'provider_reference' !~ '^[a-f0-9-]{36}$' then perform private.fail('VALIDATION_FAILED');end if;
 update core.outbox_jobs set state=case when aux->>'provider_reference' is not null then 'succeeded' when not coalesce(ok,false) then 'cancelled'
  when aux->>'retryable'='true' and attempts<10 then 'retry_wait' else 'failed' end,
  provider_reference=coalesce(aux->>'provider_reference',provider_reference),lease_until=null,
  next_attempt_at=clock_timestamp()+make_interval(secs=>30*(2^greatest(attempts-1,0))::int),version=version+1 where id=q.id returning * into q;
 update private.invitation_delivery_state set safe_error_code=case when q.state='succeeded' then null when q.state='cancelled' then 'INVITATION_UNAVAILABLE' else 'TEMPORARY_FAILURE' end where job_id=q.id;
 return jsonb_build_object('state',q.state);
end$function$;
