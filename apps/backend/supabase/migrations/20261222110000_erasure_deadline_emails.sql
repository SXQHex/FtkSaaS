begin;

-- Platform owners get one email 7 days before and one after the 30-day erasure target.
-- Rows name the request and the owner only; the address leaves the row with its payload.
create table private.erasure_deadline_emails(
 id uuid primary key,request_id uuid not null references core.privacy_requests(id),
 auth_user_id uuid not null references private.platform_operators(auth_user_id) on delete cascade,
 stage text not null check(stage in ('approaching','overdue')),
 state text not null default 'pending' check(state in ('pending','running','retry_wait','succeeded','failed','cancelled')),
 attempts int not null default 0 check(attempts between 0 and 10),
 created_at timestamptz not null default clock_timestamp(),next_attempt_at timestamptz not null default clock_timestamp(),
 first_attempt_at timestamptz,lease_until timestamptz,lease_hash text,
 payload jsonb,resend_secret_id uuid,provider_reference uuid,safe_error_code text,
 unique(request_id,auth_user_id,stage),
 check((state='running')=(lease_until is not null)),
 check(state not in ('succeeded','failed','cancelled') or (payload is null and resend_secret_id is null))
);
create index erasure_deadline_emails_due_idx on private.erasure_deadline_emails(created_at,id) where state in ('pending','running','retry_wait');
create index erasure_deadline_emails_owner_idx on private.erasure_deadline_emails(auth_user_id);
alter table private.erasure_deadline_emails enable row level security;
revoke all on private.erasure_deadline_emails
 from public,anon,authenticated,service_role,ftk_p07_privacy_worker,ftk_p07_storage_attestor;

-- An organization request leaves the warning once its live database and file receipts both exist.
-- Accounts have no single receipt, so they stay until the request itself is completed.
create function private.erasure_deadline_requests()
returns table(request_id uuid,kind text,requested_at timestamptz,due_at timestamptz,stage text)
language sql stable security invoker set search_path='' as $$
 select r.id,r.kind,r.requested_at,r.requested_at+interval '30 days',
  case when r.requested_at+interval '30 days'<=statement_timestamp() then 'overdue' else 'approaching' end
 from core.privacy_requests r
 where r.kind in ('organization_delete','account_delete') and r.completed_at is null
  and r.requested_at+interval '23 days'<=statement_timestamp()
  and not (r.kind='organization_delete'
   and exists(select 1 from private.organization_live_database_erasure_receipts d where d.request_id=r.id and d.org_id=r.org_id)
   and exists(select 1 from private.organization_managed_file_erasure_receipts f where f.request_id=r.id and f.org_id=r.org_id))
$$;

create function private.erasure_deadline_email_worker(r jsonb,aux jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare phase text:=aux->>'email_phase';m private.erasure_deadline_emails;sender private.invitation_sender_config;
 due record;address text;token text;api_key text;reference text:=aux->>'provider_reference';allowed boolean;
begin
 if phase='claim' then
  -- Every sender is configured by the platform; the most used one also carries platform mail.
  select c.* into sender from private.invitation_sender_config c where c.enabled
  order by count(*) over(partition by c.from_email) desc,c.from_email,c.org_id limit 1;
  if sender.org_id is null then return null;end if;
  insert into private.erasure_deadline_emails(id,request_id,auth_user_id,stage)
  select (private.ops_uuid_bank(1))[1],d.request_id,o.auth_user_id,d.stage
  from private.erasure_deadline_requests() d cross join private.platform_operators o
  join auth.users u on u.id=o.auth_user_id left join core.accounts a on a.auth_user_id=u.id
  where private.platform_identity_eligible(u,a.state) and u.email is not null
   and not exists(select 1 from private.erasure_deadline_emails e
    where e.request_id=d.request_id and e.auth_user_id=o.auth_user_id and e.stage=d.stage)
  on conflict do nothing;
  select e.* into m from private.erasure_deadline_emails e
  where (e.state in ('pending','retry_wait') and e.next_attempt_at<=clock_timestamp())
   or (e.state='running' and e.lease_until<=clock_timestamp())
  order by e.created_at,e.id limit 1 for update skip locked;
  if m.id is null then return null;end if;
 elsif phase in ('authorize','finish') then
  select e.* into m from private.erasure_deadline_emails e where e.id=(r->>'job_id')::uuid for update;
  if m.id is null or m.lease_hash is distinct from encode(extensions.digest(r->>'lease_token','sha256'),'hex') then perform private.fail('FORBIDDEN');end if;
  if phase='finish' and m.state='succeeded' and m.provider_reference::text=reference then return jsonb_build_object('state',m.state);end if;
  if m.state<>'running' or m.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 else perform private.fail('FORBIDDEN');
 end if;

 select d.* into due from private.erasure_deadline_requests() d where d.request_id=m.request_id and d.stage=m.stage;
 select lower(btrim(u.email)) into address from private.platform_operators o join auth.users u on u.id=o.auth_user_id
 left join core.accounts a on a.auth_user_id=u.id
 where o.auth_user_id=m.auth_user_id and private.platform_identity_eligible(u,a.state) and u.email like '%@%' and u.email !~ '[\r\n]';
 allowed:=due.request_id is not null and address is not null and (m.payload is null or m.payload#>>'{to,0}'=address);
 if phase='authorize' then return jsonb_build_object('authorized',allowed);end if;

 if phase='finish' then
  if reference is not null and reference !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then perform private.fail('VALIDATION_FAILED');end if;
  m.state:=case when reference is not null then 'succeeded' when not allowed then 'cancelled'
   when aux->>'retryable'='true' and m.attempts<10 then 'retry_wait' else 'failed' end;
  update private.erasure_deadline_emails e set state=m.state,lease_until=null,provider_reference=reference::uuid,
   next_attempt_at=clock_timestamp()+make_interval(secs=>30*(2^greatest(m.attempts-1,0))::int),
   payload=case when m.state='retry_wait' then e.payload end,resend_secret_id=case when m.state='retry_wait' then e.resend_secret_id end,
   safe_error_code=case m.state when 'succeeded' then null when 'cancelled' then 'NOTIFICATION_UNAVAILABLE'
    when 'failed' then case when aux->>'retryable'='true' then 'DELIVERY_OUTCOME_UNKNOWN' else 'EMAIL_REJECTED' end else 'DELIVERY_OUTCOME_UNKNOWN' end
  where e.id=m.id;
  return jsonb_build_object('state',m.state);
 end if;

 select decrypted_secret into api_key from vault.decrypted_secrets where id=coalesce(m.resend_secret_id,sender.resend_secret_id);
 -- The provider forgets idempotency keys after 24 hours, so an older attempt is never repeated.
 if not allowed or m.attempts>=10 or m.first_attempt_at<clock_timestamp()-interval '23 hours' or coalesce(api_key,'')='' then
  update private.erasure_deadline_emails e set state=case when allowed then 'failed' else 'cancelled' end,lease_until=null,payload=null,resend_secret_id=null,
   safe_error_code=case when not allowed then 'NOTIFICATION_UNAVAILABLE' when coalesce(api_key,'')='' then 'SERVICE_UNAVAILABLE' else 'DELIVERY_OUTCOME_UNKNOWN' end
  where e.id=m.id;
  return null;
 end if;
 token:=encode(extensions.gen_random_bytes(32),'hex');
 update private.erasure_deadline_emails e set state='running',attempts=e.attempts+1,lease_until=clock_timestamp()+interval '2 minutes',
  lease_hash=encode(extensions.digest(token,'sha256'),'hex'),first_attempt_at=coalesce(e.first_attempt_at,clock_timestamp()),safe_error_code=null,
  resend_secret_id=coalesce(e.resend_secret_id,sender.resend_secret_id),payload=coalesce(e.payload,jsonb_build_object(
   'from',sender.from_email,'to',jsonb_build_array(address),
   'subject',case m.stage when 'overdue' then '[FtkSaaS] Silme talebinin süresi geçti' else '[FtkSaaS] Silme talebinin süresi yaklaşıyor' end,
   'text',concat_ws(E'\n',
    case due.kind when 'organization_delete' then 'Bir organizasyon silme talebi henüz tamamlanmadı.' else 'Bir hesap silme talebi henüz tamamlanmadı.' end,'',
    'Talep numarası: '||due.request_id,
    'Talep tarihi: '||to_char(due.requested_at at time zone 'Europe/Istanbul','DD.MM.YYYY'),
    'Son tarih (30 gün): '||to_char(due.due_at at time zone 'Europe/Istanbul','DD.MM.YYYY'),'',
    'Bekleyen silme adımlarını ve varsa yasal saklama gerekçesini kontrol edin.')))
 where e.id=m.id returning e.* into m;
 return jsonb_build_object('_internal_email',jsonb_build_object('job_id',m.id,'org_id',null,'lease_token',token,'api_key',api_key,'payload',m.payload));
end$$;
revoke all on function private.erasure_deadline_requests(),private.erasure_deadline_email_worker(jsonb,jsonb)
 from public,anon,authenticated,service_role,ftk_p07_privacy_worker,ftk_p07_storage_attestor;

do $migration$
declare source text;prior text;
begin
 -- The signed minute tick asks for a due warning first; warnings are few and end after their attempts.
 source:=pg_get_functiondef('private.invitation_worker(jsonb,jsonb)'::regprocedure);
 prior:=$prior$  if not found then return jsonb_build_object('_internal_invitation',null);end if;
$prior$;
 if array_length(string_to_array(source,prior),1)<>2 then raise exception 'Unexpected invitation_worker definition';end if;
 source:=replace(source,prior,prior||$added$  warning:=private.erasure_deadline_email_worker(r,jsonb_build_object('email_phase','claim'));
  if warning is not null then return warning;end if;
$added$);
 prior:='declare q core.outbox_jobs;';
 if array_length(string_to_array(source,prior),1)<>2 then raise exception 'Unexpected invitation_worker definition';end if;
 execute replace(source,prior,'declare warning jsonb;q core.outbox_jobs;');

 source:=pg_get_functiondef('private.transactional_email_worker(jsonb,jsonb)'::regprocedure);
 prior:=$prior$ if phase is null or phase not in ('authorize','finish') then perform private.fail('FORBIDDEN');end if;
$prior$;
 if array_length(string_to_array(source,prior),1)<>2 then raise exception 'Unexpected transactional_email_worker definition';end if;
 execute replace(source,prior,prior||$added$ if exists(select 1 from private.erasure_deadline_emails e where e.id=(r->>'job_id')::uuid) then
  return private.erasure_deadline_email_worker(r,aux);
 end if;
$added$);

 source:=pg_get_functiondef('private.organization_live_database_footprint(text)'::regprocedure);
 prior:=$prior$  when 'private.p07_privacy_manifests' then 'r.request_id=$6'
$prior$;
 if array_length(string_to_array(source,prior),1)<>2 then raise exception 'Unexpected organization_live_database_footprint definition';end if;
 execute replace(source,prior,prior||$added$  when 'private.erasure_deadline_emails' then 'r.request_id=$6'
$added$);

 -- A warning that could not be delivered joins the existing exhausted-delivery incidents.
 source:=pg_get_functiondef('ops_monitor.snapshot()'::regprocedure);
 prior:=$prior$ ),terminal_keys as ($prior$;
 if array_length(string_to_array(source,prior),1)<>2 then raise exception 'Unexpected ops_monitor.snapshot definition';end if;
 execute replace(source,prior,$added$  union all
  select 'erasure_deadline/'||w.id::text||'/'||w.attempts::text||'/'||coalesce(d.damage,0)::text
  from private.erasure_deadline_emails w left join delivery d on d.reference=w.provider_reference::text where w.state='failed' or d.reference is not null
$added$||prior);
end$migration$;

commit;
