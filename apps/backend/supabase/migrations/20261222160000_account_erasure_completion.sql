begin;

-- A member's own confirmed deletion request authorizes the physical deletion of
-- that account. Requests made before automatic_from need an explicit approval.
-- managed_backup_days tells how long copies managed by FtkSaaS itself may outlive
-- the live data; zero means none is kept. While it is null no request can close.
-- withdrawal_days is the period in which the member may take the request back.
create table private.account_erasure_policy(
 singleton boolean primary key default true check(singleton),
 automatic_from timestamptz,
 withdrawal_days integer not null default 14 check(withdrawal_days between 0 and 20),
 managed_backup_days integer check(managed_backup_days between 0 and 30)
);
insert into private.account_erasure_policy(automatic_from) values(clock_timestamp());

create table private.account_erasure_approvals(
 request_id uuid primary key references core.privacy_requests(id),
 account_id uuid not null unique references core.accounts(id),
 db_role name not null,
 approval_reference text not null check(length(btrim(approval_reference)) between 1 and 200),
 approved_at timestamptz not null default clock_timestamp()
);

-- The end of the period is fixed per request, so a later policy change never
-- shortens it. Requests made before this migration have no period.
alter table private.p07_privacy_jobs add column cancellable_until timestamptz;
alter table private.p07_privacy_jobs drop constraint p07_privacy_jobs_state_check;
alter table private.p07_privacy_jobs add constraint p07_privacy_jobs_state_check
 check(state in ('pending','running','retry_wait','succeeded','failed','cancelled'));
alter table core.privacy_requests drop constraint privacy_requests_state_check;
alter table core.privacy_requests add constraint privacy_requests_state_check
 check(state in ('requested','running','partial','completed','failed','cancelled'));

-- Links that the deletion request itself closed; only these can come back. There
-- is no reference to the link, so organization erasure stays independent.
create table private.account_delete_links(
 request_id uuid not null references core.privacy_requests(id) deferrable initially deferred,
 account_link_id uuid not null,
 primary key(request_id,account_link_id)
);

create table private.account_record_erasures(
 request_id uuid primary key references core.privacy_requests(id),
 account_id uuid not null references core.accounts(id),
 receipt_results bigint not null check(receipt_results>=0),
 studio_requests bigint not null check(studio_requests>=0),
 completed_at timestamptz not null default clock_timestamp()
);

create table private.account_erasure_completions(
 request_id uuid primary key references core.privacy_requests(id),
 account_id uuid not null unique references core.accounts(id),
 operation_id uuid not null unique references core.operation_receipts(id),
 live_erased_at timestamptz not null,
 backup_retention_days integer not null check(backup_retention_days between 0 and 30),
 completed_at timestamptz not null default clock_timestamp(),
 check(completed_at>=live_erased_at+make_interval(days=>backup_retention_days))
);

alter table private.account_auth_erasure_permits
 add column dispatch_id uuid unique,
 add column dispatch_key uuid,
 add column claimed_at timestamptz;

alter table private.account_erasure_approvals enable row level security;
alter table private.account_erasure_policy enable row level security;
alter table private.account_record_erasures enable row level security;
alter table private.account_erasure_completions enable row level security;
alter table private.account_delete_links enable row level security;
revoke all on private.account_delete_links,private.account_erasure_approvals,private.account_erasure_policy,private.account_record_erasures,private.account_erasure_completions
 from public,anon,authenticated,service_role,ftk_p07_privacy_worker;
grant select,insert on private.account_delete_links to service_role;
grant select on private.account_erasure_policy to service_role;
create trigger account_record_erasures_immutable before update or delete on private.account_record_erasures
 for each row execute function private.append_only();
create trigger account_erasure_completions_immutable before update or delete on private.account_erasure_completions
 for each row execute function private.append_only();

-- Binds the exact account to the three erasure stages. Every stage checks holds,
-- ownership and links again. Only the database owner may call this directly.
create function private.account_erasure_approve(request uuid,reference text,worker name default 'ftk_ops_p07_privacy')
returns void language plpgsql security invoker set search_path='' as $$
#variable_conflict use_variable
declare p core.privacy_requests;a core.accounts;origin text;
begin
 select * into p from core.privacy_requests where id=request and org_id is null for update;
 select * into a from core.accounts where id=p.requester_account_id for update;
 if p.id is null or p.kind<>'account_delete' or p.scope->>'account_id' is distinct from a.id::text
  or p.state not in ('requested','running','partial') or a.state is distinct from 'deletion_pending' or a.auth_user_id is null
  or private.p07_lifecycle_owner_blocked(a.id)
  or exists(select 1 from core.account_links l where l.account_id=a.id and l.state='active')
  or exists(select 1 from private.p07_privacy_jobs j where j.request_id=p.id and j.cancellable_until>clock_timestamp()) then perform private.fail('FORBIDDEN');end if;
 if not exists(select 1 from private.p07_privacy_worker_scopes s where s.db_role=worker and s.org_id is null)
  or not pg_has_role(worker,'ftk_p07_privacy_worker','member') then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 select c.backend_origin into origin from private.invitation_dispatch_config c where c.singleton;
 if origin is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 insert into private.account_erasure_approvals(request_id,account_id,db_role,approval_reference) values(p.id,a.id,worker,reference);
 insert into private.account_profile_erasure_scopes(db_role,account_id) values(worker,a.id) on conflict do nothing;
 insert into private.account_export_erasure_scopes(db_role,account_id) values(worker,a.id) on conflict do nothing;
 insert into private.account_auth_erasure_scopes(db_role,account_id,provider_origin) values(worker,a.id,origin) on conflict do nothing;
end$$;

-- Runs inside the leased hosted worker, so a request also starts by itself when
-- the delivery channel is configured after the member asked for the deletion.
create function private.account_erasure_authorize(request uuid)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if session_user<>'ftk_ops_p07_privacy' or exists(select 1 from private.account_erasure_approvals a where a.request_id=request)
  or not exists(select 1 from private.account_erasure_policy y join core.privacy_requests p on p.requested_at>=y.automatic_from where p.id=request)
  or not exists(select 1 from private.invitation_dispatch_config c where c.singleton and c.enabled) then return;end if;
 perform private.account_erasure_approve(request,'member_request',session_user);
end$$;

-- Hands one prepared lease to the signed Edge step, which holds the native Auth
-- admin key. The provider transaction checks the lease and live holds again.
-- An unconfirmed provider answer is settled by the proof that this transaction
-- writes, so a later lease may prepare the same principal again.
create function private.account_auth_erasure_dispatch(r jsonb)
returns text language plpgsql security invoker set search_path='' as $$
#variable_conflict use_variable
declare j private.p07_privacy_jobs;cfg private.invitation_dispatch_config;status jsonb;origin text;
 signing text;anon_key text;at text;dispatch uuid;
begin
 select * into j from private.p07_privacy_jobs where id=(r->>'job_id')::uuid and org_id is null for update;
 perform 1 from private.account_erasure_approvals a where a.request_id=j.request_id and a.db_role=session_user for share;
 if not found or exists(select 1 from private.account_auth_erasures e where e.request_id=j.request_id)
  or not exists(select 1 from private.account_profile_erasures e where e.request_id=j.request_id and e.completed_at is not null)
  or not exists(select 1 from private.account_export_erasures e where e.request_id=j.request_id and e.completed_at is not null) then return null;end if;
 if exists(select 1 from private.account_auth_erasure_permits p where p.request_id=j.request_id and p.dispatch_key=j.operation_key) then return 'dispatched';end if;

 select * into cfg from private.invitation_dispatch_config where singleton and enabled;
 if cfg.singleton is null or to_regproc('net.http_post') is null then return 'unconfigured';end if;
 select decrypted_secret into signing from vault.decrypted_secrets where id=cfg.signing_secret_id;
 select decrypted_secret into anon_key from vault.decrypted_secrets where id=cfg.anon_secret_id;
 if signing is null or anon_key is null then return 'unconfigured';end if;

 status:=private.p07_auth_erasure_prepare(r);
 if status->>'state'<>'ready' then return status->>'state';end if;
 origin:=status->>'provider_origin';
 if origin is distinct from cfg.backend_origin then return 'unconfigured';end if;
 dispatch:=(private.ops_uuid_bank(1))[1];
 update private.account_auth_erasure_permits set dispatch_id=dispatch,dispatch_key=j.operation_key,claimed_at=null where request_id=j.request_id;
 -- Waiting for the provider is not a failed attempt of the erasure job.
 update private.p07_privacy_jobs set attempts=greatest(0,attempts-1) where id=j.id;
 at:=floor(extract(epoch from clock_timestamp()))::bigint::text;
 perform net.http_post(url:=cfg.backend_origin||'/functions/v1/backend-v1/account_erasure_tick',
  body:=jsonb_build_object('request_id',dispatch),
  headers:=jsonb_build_object('content-type','application/json','authorization','Bearer '||anon_key,'x-ftk-worker-time',at,
   'x-ftk-worker-signature',encode(extensions.hmac('account_erasure.'||at||'.'||dispatch,signing,'sha256'),'hex')),
  timeout_milliseconds:=60000);
 return 'dispatched';
end$$;

-- The provider transaction itself ends the lease of a dispatched step, so a
-- finished step never looks like a stuck job until the next worker window.
create function private.account_auth_erasure_settle()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 update private.p07_privacy_jobs j set state='retry_wait',next_attempt_at=clock_timestamp(),lease_until=null
 from private.account_auth_erasure_permits p
 where p.request_id=new.request_id and p.job_id=j.id and p.dispatch_key=j.operation_key and j.org_id is null and j.state='running';
 return null;
end$$;
create trigger settle_dispatched_auth_erasure after insert on private.account_auth_erasures
 for each row execute function private.account_auth_erasure_settle();

-- Single use: a replayed tick receives no principal.
create function private.account_auth_erasure_claim(r jsonb,origin text)
returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare principal uuid;
begin
 update private.account_auth_erasure_permits p set claimed_at=clock_timestamp()
 where p.dispatch_id=(r->>'request_id')::uuid and p.claimed_at is null and p.expires_at>clock_timestamp()
  and exists(select 1 from private.account_auth_erasure_scopes s where s.db_role=p.db_role and s.account_id=p.account_id and s.provider_origin=origin)
 returning p.auth_user_id into principal;
 return jsonb_build_object('auth_user_id',principal);
end$$;

-- Personal content that no earlier stage owns: stored answers of account-level
-- commands and an unopened studio request. The receipt rows stay as evidence.
create function private.account_record_erasure(request uuid,account uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
#variable_conflict use_variable
declare proof private.account_record_erasures;answers bigint;studios bigint;
begin
 perform private.account_export_lease(request);
 lock table core.retention_holds in share mode;
 if exists(
  select 1 from core.retention_holds h where (h.subject_table in ('accounts','core.accounts') and h.subject_id=account)
   or (h.subject_table in ('operation_receipts','core.operation_receipts') and exists(
    select 1 from core.operation_receipts o where o.id=h.subject_id and o.actor_account_id=account and o.org_id is null and o.result is not null))
   or (h.subject_table in ('studio_setup_requests','private.studio_setup_requests') and exists(
    select 1 from private.studio_setup_requests s where s.id=h.subject_id and s.account_id=account and s.organization_id is null))
 ) then return jsonb_build_object('state','held');end if;
 update core.operation_receipts set result=null,state=case when state='succeeded' then 'result_expired' else state end,version=version+1
 where actor_account_id=account and org_id is null and result is not null;
 get diagnostics answers=row_count;
 delete from private.studio_setup_requests where account_id=account and organization_id is null;
 get diagnostics studios=row_count;
 insert into private.account_record_erasures(request_id,account_id,receipt_results,studio_requests)
 values(request,account,answers,studios) on conflict(request_id) do nothing;
 select * into proof from private.account_record_erasures where request_id=request;
 if proof.account_id is distinct from account then perform private.fail('INTEGRITY_VIOLATION');end if;
 return jsonb_build_object('state','completed','completed_at',proof.completed_at);
end$$;

-- Marks each surface complete only from its own live check. Anything left keeps
-- the surface pending, and the next lease checks it again.
create function private.account_erasure_surfaces(request uuid,scopes jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
#variable_conflict use_variable
declare a core.accounts;records jsonb;live_at timestamptz;days integer;
begin
 if scopes#>>'{database,security_history,state}' is distinct from 'completed'
  or scopes#>>'{database,profile,state}' is distinct from 'completed'
  or scopes#>>'{auth,principal_erasure,state}' is distinct from 'completed'
  or scopes#>>'{auth,residue_erasure,state}' is distinct from 'completed'
  or scopes#>>'{exports,database_exports,state}' is distinct from 'completed' then return scopes;end if;
 select x.* into a from core.accounts x join core.privacy_requests p on p.requester_account_id=x.id where p.id=request;
 records:=private.account_record_erasure(request,a.id);
 scopes:=jsonb_set(scopes,'{database,account_records}',records);

 if records->>'state'='completed'
  and not exists(select 1 from private.p07_profiles where account_id=a.id)
  and not exists(select 1 from private.account_identity_names where account_id=a.id)
  and not exists(select 1 from private.account_contact_projections where account_id=a.id)
  and not exists(select 1 from private.account_session_labels where account_id=a.id)
  and not exists(select 1 from private.account_session_locations where account_id=a.id)
  and not exists(select 1 from private.account_last_countries where account_id=a.id)
  and not exists(select 1 from private.p07_account_inbox where account_id=a.id)
  and not exists(select 1 from private.settings_media_assets where scope_key='user:'||a.id)
  and not exists(select 1 from private.frontend_settings where scope_key='user:'||a.id or (scope='member' and scope_account_id=a.id))
  and not exists(select 1 from private.transactional_email_jobs where account_id=a.id) then
  scopes:=jsonb_set(scopes,'{database,state}','"completed"');
 end if;
 if not exists(select 1 from auth.users where id=a.auth_user_id) then
  scopes:=jsonb_set(scopes,'{auth,state}','"completed"');
 end if;
 if not exists(select 1 from storage.objects o where coalesce(to_jsonb(o)->>'owner_id',to_jsonb(o)->>'owner')=a.auth_user_id::text)
  and not exists(select 1 from private.p06_files u join core.files f on f.id=u.file_id join storage.objects o on o.name=f.object_key
   where u.account_id=a.id and f.purpose='import' and f.state='pending_upload' and o.bucket_id='ftksaas-imports')
  and not exists(select 1 from private.p07_storage_erasure_intents i where i.request_id=request
   and not exists(select 1 from private.p07_storage_erasures e where e.file_id=i.file_id)) then
  scopes:=jsonb_set(scopes,'{storage,state}','"completed"');
 end if;
 if not exists(select 1 from private.account_export_candidates(a.id)) then
  scopes:=jsonb_set(scopes,'{exports,state}','"completed"');
 end if;

 select y.managed_backup_days into days from private.account_erasure_policy y where y.singleton;
 if days is not null and scopes#>>'{database,state}'='completed' and scopes#>>'{auth,state}'='completed'
  and scopes#>>'{storage,state}'='completed' and scopes#>>'{exports,state}'='completed' then
  live_at:=private.account_live_erased_at(request);
  scopes:=jsonb_set(scopes,'{backups,managed_copies}',jsonb_build_object('retention_days',days,'clear_at',live_at+make_interval(days=>days)));
  if live_at+make_interval(days=>days)<=clock_timestamp() then scopes:=jsonb_set(scopes,'{backups,state}','"completed"');end if;
 end if;
 return scopes;
end$$;

create function private.account_live_erased_at(request uuid)
returns timestamptz language sql stable security invoker set search_path='' as $$
 select greatest(
  (select completed_at from private.account_profile_erasures where request_id=request),
  (select completed_at from private.account_export_erasures where request_id=request),
  (select completed_at from private.account_auth_erasures where request_id=request),
  (select completed_at from private.account_auth_residue_erasures where request_id=request),
  (select completed_at from private.account_security_history_minimizations where request_id=request),
  (select completed_at from private.account_record_erasures where request_id=request),
  (select max(completed_at) from private.p07_storage_erasures where request_id=request))
$$;

create function private.account_erasure_complete(request uuid,operation uuid)
returns void language plpgsql security invoker set search_path='' as $$
#variable_conflict use_variable
declare account uuid;
begin
 perform private.account_export_lease(request);
 select requester_account_id into account from core.privacy_requests where id=request;
 insert into private.account_erasure_completions(request_id,account_id,operation_id,live_erased_at,backup_retention_days)
 select request,account,operation,private.account_live_erased_at(request),y.managed_backup_days from private.account_erasure_policy y
 where y.singleton and y.managed_backup_days is not null;
 if not found then perform private.fail('INTEGRITY_VIOLATION');end if;
 update core.privacy_requests p set state='completed',version=p.version+1,
  completed_at=(select c.completed_at from private.account_erasure_completions c where c.request_id=request) where p.id=request;
 update core.accounts set state='deleted',disabled_at=coalesce(disabled_at,clock_timestamp()),version=version+1 where id=account;
end$$;

create or replace function private.p07_privacy_enqueue(request uuid,org uuid,job uuid)
returns void language plpgsql set search_path='' as $$
#variable_conflict use_variable
declare until timestamptz;
begin
 if not exists(select 1 from core.privacy_requests r where r.id=request and r.org_id is not distinct from org and ((org is null and r.kind='account_delete' and r.scope->>'kind'='account') or (org is not null and r.kind='organization_delete' and r.scope->>'org_id'=org::text))) then perform private.fail('NOT_FOUND');end if;
 if org is null then
  select r.requested_at+make_interval(days=>y.withdrawal_days) into until
  from core.privacy_requests r,private.account_erasure_policy y where r.id=request and y.withdrawal_days>0;
 end if;
 insert into private.p07_privacy_jobs(id,request_id,org_id,state,next_attempt_at,cancellable_until)
 values(job,request,org,'pending',coalesce(until,clock_timestamp()),until);
end$$;

-- The account stays closed during the withdrawal period, so these two commands
-- are the only ones a fresh native session of a closing account may use here.
create function private.account_delete_withdrawal(op text,r jsonb,account uuid,ids uuid[])
returns jsonb language plpgsql security invoker set search_path='' as $$
#variable_conflict use_variable
declare a core.accounts;p core.privacy_requests;j private.p07_privacy_jobs;receipt core.operation_receipts;link core.account_links;
 digest text;key_digest text;operation uuid:=private.new_id(ids,3);out jsonb;restored bigint:=0;
begin
 if op='account_delete_cancel_v1' then
  digest:=encode(extensions.digest((r-'operation_key'-'request_id')::text,'sha256'),'hex');
  key_digest:=encode(extensions.digest(r->>'operation_key','sha256'),'hex');
  select * into receipt from core.operation_receipts o where o.org_id is null and o.actor_fingerprint=account::text and o.operation=op and o.key_hash=key_digest;
  if receipt.id is not null then
   if receipt.payload_hash<>digest then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
   if receipt.result is null or receipt.result_expires_at<=clock_timestamp() then perform private.fail('OPERATION_RESULT_EXPIRED');end if;
   return jsonb_build_object('ok',true,'data',receipt.result->'data'||'{"replayed":true}','trace_id',private.new_id(ids,1));
  end if;
 end if;
 select * into a from core.accounts x where x.id=account;
 if a.state is distinct from 'deletion_pending' then perform private.fail('NOT_FOUND');end if;
 select * into p from core.privacy_requests x where x.requester_account_id=account and x.kind='account_delete' and x.state<>'cancelled'
 order by x.requested_at desc,x.id desc limit 1;
 if op='account_delete_status_get_v1' then
  select * into j from private.p07_privacy_jobs x where x.request_id=p.id;
  if j.id is null then perform private.fail('NOT_FOUND');end if;
  return jsonb_build_object('ok',true,'data',jsonb_build_object('job_id',j.id,'state',p.state,'requested_at',p.requested_at,
   'cancellable_until',case when p.state='requested' and j.cancellable_until>clock_timestamp() then j.cancellable_until end),'trace_id',private.new_id(ids,1));
 end if;

 -- Same order as the worker: job, then request.
 select * into j from private.p07_privacy_jobs x where x.request_id=p.id for update;
 select * into p from core.privacy_requests x where x.id=j.request_id for update;
 if j.id is null then perform private.fail('NOT_FOUND');end if;
 if p.state<>'requested' or j.cancellable_until is null or j.cancellable_until<=clock_timestamp() then perform private.fail('INVALID_STATE_TRANSITION');end if;
 update private.p07_privacy_jobs set state='cancelled',lease_until=null where id=j.id;
 update core.privacy_requests set state='cancelled',version=version+1 where id=p.id;
 update core.accounts set state='active',disabled_at=null,version=version+1 where id=account returning * into a;
 -- Membership returns; roles, permissions and settlement grants stay closed. A
 -- link stays closed when its person or organization has moved on meanwhile.
 perform 1 from core.organizations o where o.id in (select l.org_id from core.account_links l join private.account_delete_links d on d.account_link_id=l.id where d.request_id=p.id) order by o.id for update;
 for link in select l.* from core.account_links l join private.account_delete_links d on d.account_link_id=l.id
  join core.organizations o on o.id=l.org_id and o.state in ('active','closed')
  join core.people person on person.org_id=l.org_id and person.id=l.person_id and person.state='active'
  where d.request_id=p.id and l.account_id=account and l.state='revoked'
   and not exists(select 1 from core.account_links x where x.org_id=l.org_id and x.state='active' and (x.account_id=account or x.person_id=l.person_id))
  order by l.org_id,l.id for update of l loop
  update core.account_links set state='active',version=version+1 where id=link.id;
  restored:=restored+1;
 end loop;
 out:=jsonb_build_object('ok',true,'data',jsonb_build_object('operation_id',operation,'primary_id',account,'version',a.version,'replayed',false,'related','[]'::jsonb),'trace_id',private.new_id(ids,1));
 insert into core.operation_receipts(id,org_id,actor_account_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at,result,business_reference)
 values(operation,null,account,account::text,op,key_digest,digest,'succeeded',clock_timestamp()+interval '30 days',out,p.id);
 insert into private.p07_lifecycle_events(id,account_id,operation_id,action,detail)
 values(private.new_id(ids,11),account,operation,op,jsonb_build_object('privacy_request_id',p.id,'state','cancelled','restored_links',restored));
 return out;
end$$;

insert into private.runtime_operations(name,permission,billing_class,features) values('account_delete_status_get_v1','account.self','exempt',array[]::text[]);
insert into private.runtime_operations(name,permission,billing_class,features) values('account_delete_cancel_v1','account.self','exempt',array[]::text[]);
create function api_v1.account_delete_status_get_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null) returns jsonb language sql security invoker set search_path='' as $$select private.execute_operation('account_delete_status_get_v1',p_request,p_actor_auth_id,p_session_id,p_ids,p_aux)$$;
create function api_v1.account_delete_cancel_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null) returns jsonb language sql security invoker set search_path='' as $$select private.execute_operation('account_delete_cancel_v1',p_request,p_actor_auth_id,p_session_id,p_ids,p_aux)$$;
revoke all on function api_v1.account_delete_status_get_v1(jsonb,uuid,uuid,uuid[],jsonb),api_v1.account_delete_cancel_v1(jsonb,uuid,uuid,uuid[],jsonb) from public,anon,authenticated;
grant execute on function api_v1.account_delete_status_get_v1(jsonb,uuid,uuid,uuid[],jsonb),api_v1.account_delete_cancel_v1(jsonb,uuid,uuid,uuid[],jsonb) to service_role;

do $patch$
declare body text;item text[];
begin
 body:=pg_get_functiondef('private.p07_privacy_execute(jsonb,uuid[])'::regprocedure);
 foreach item slice 1 in array array[
  array[' progressed boolean;'||E'\n',' progressed boolean;'||E'\n closed boolean:=false;\n auth_stage text;\n'],
  array[E' scopes:=jsonb_build_object(\n  ''database''',
   E' if org is null and p.state=''requested'' and j.cancellable_until>clock_timestamp() then\n  out_result:=jsonb_build_object(''ok'',true,''data'',jsonb_build_object(''state'',''retry_wait'',''job_id'',j.id,\n   ''result_reference'',jsonb_build_object(''type'',''privacy_requests'',''id'',p.id)),''trace_id'',private.new_id(ids,1));\n  update private.p07_privacy_jobs set attempts=greatest(0,attempts-1),state=''retry_wait'',next_attempt_at=cancellable_until,\n   lease_until=null,payload_hash=h,result=out_result where id=j.id;\n  return out_result;\n end if;\n if org is null then\n  perform private.account_erasure_authorize(p.id);\n  auth_stage:=private.account_auth_erasure_dispatch(r);\n  -- The lease stays open for the provider step; the next lease reads its proof.\n  if auth_stage=''dispatched'' then\n   return jsonb_build_object(''ok'',true,''data'',jsonb_build_object(''job_id'',j.id,''state'',''running'',\n    ''result_reference'',jsonb_build_object(''type'',''privacy_requests'',''id'',p.id)),''trace_id'',private.new_id(ids,1));\n  end if;\n end if;\n\n scopes:=jsonb_build_object(\n  ''database'''],
  array[E'  scopes:=jsonb_set(scopes,''{exports,database_exports}''',
   E'  if not native_auth_erased and auth_stage is not null then\n   scopes:=jsonb_set(scopes,''{auth,principal_erasure}'',jsonb_build_object(''state'',auth_stage));\n  end if;\n  scopes:=jsonb_set(scopes,''{exports,database_exports}'''],
  array[E' select m.scopes,m.confirmed_storage_objects into previous_scopes',
   E' if org is null then\n  scopes:=private.account_erasure_surfaces(p.id,scopes);\n  closed:=not exists(select 1 from jsonb_each(scopes) s where s.value->>''state'' is distinct from ''completed'');\n end if;\n\n select m.scopes,m.confirmed_storage_objects into previous_scopes'],
  array[E'''job_id'',j.id,''state'',''retry_wait'',\n',E'''job_id'',j.id,''state'',case when closed then ''succeeded'' else ''retry_wait'' end,\n'],
  array[E'  update core.privacy_requests set state=''partial'',completed_at=null,version=version+1 where id=p.id;\n',
   E'  if closed then perform private.account_erasure_complete(p.id,receipt_id);\n  else update core.privacy_requests set state=''partial'',completed_at=null,version=version+1 where id=p.id;end if;\n'],
  array['''state'',''partial'',''physical_erasure_complete'',false','''state'',case when closed then ''completed'' else ''partial'' end,''physical_erasure_complete'',closed'],
  array['set state=''retry_wait'',attempts=greatest','set state=case when closed then ''succeeded'' else ''retry_wait'' end,attempts=greatest'],
  -- An account step without news waits for the next daily window.
  array['next_attempt_at=clock_timestamp()+interval ''5 minutes''',
   'next_attempt_at=clock_timestamp()+case when org is null and not progressed then interval ''6 hours'' else interval ''5 minutes'' end']
 ] loop
  if array_length(string_to_array(body,item[1]),1)<>2 then raise exception 'Privacy execution anchor mismatch: %',item[1];end if;
  body:=replace(body,item[1],item[2]);
 end loop;
 execute body;

 body:=pg_get_functiondef('api_v1.outbox_deliver_v1(jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 item:=array['when p_actor_auth_id is null and p_session_id is null and p_aux ? ''email_phase''',
  'when p_actor_auth_id is null and p_session_id is null and p_aux ? ''account_erasure_origin'' then private.account_auth_erasure_claim(p_request,p_aux->>''account_erasure_origin'') when p_actor_auth_id is null and p_session_id is null and p_aux ? ''email_phase'''];
 if array_length(string_to_array(body,item[1]),1)<>2 then raise exception 'Delivery wrapper anchor mismatch';end if;
 execute replace(body,item[1],item[2]);

 body:=pg_get_functiondef('private.p07_lifecycle_command(text,jsonb,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure);
 item:=array['  update core.account_links set state=''revoked'',version=version+1 where account_id=account and state=''active'';',
  '  insert into private.account_delete_links(request_id,account_link_id) select request_id_v,l.id from core.account_links l where l.account_id=account and l.state=''active'';'];
 if array_length(string_to_array(body,item[1]),1)<>2 then raise exception 'Lifecycle command anchor mismatch';end if;
 execute replace(body,item[1],item[2]||E'\n'||item[1]);

 body:=pg_get_functiondef('private.p07_privacy_status(jsonb,uuid,jsonb)'::regprocedure);
 item:=array[' select scopes into manifest from private.p07_privacy_manifests',
  ' if p.state=''cancelled'' then return jsonb_build_object(''id'',j.id,''state'',j.state,''progress_count'',0,''total_count'',null,''result_reference'',jsonb_build_object(''type'',''privacy_requests'',''id'',p.id),''safe_error_code'',null);end if;'];
 if array_length(string_to_array(body,item[1]),1)<>2 then raise exception 'Privacy status anchor mismatch';end if;
 execute replace(body,item[1],item[2]||E'\n'||item[1]);

 body:=pg_get_functiondef('private.erasure_deadline_requests()'::regprocedure);
 if array_length(string_to_array(body,'and r.completed_at is null'),1)<>2 then raise exception 'Deadline anchor mismatch';end if;
 execute replace(body,'and r.completed_at is null','and r.completed_at is null and r.state<>''cancelled''');

 body:=pg_get_functiondef('private.tracking_operation_module(text)'::regprocedure);
 item:=array['"account_delete_apply_v1":"M02"','"account_delete_apply_v1":"M02","account_delete_cancel_v1":"M02"'];
 if array_length(string_to_array(body,item[1]),1)<>2 then raise exception 'Operation module anchor mismatch';end if;
 execute replace(body,item[1],item[2]);

 body:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 item:=array['p_operation in (''account_profile_update_v1'',''account_delete_apply_v1'')',
  ' if actor.state=''deletion_pending'' and p_operation=''account_delete_apply_v1'' then'];
 if array_length(string_to_array(body,item[1]),1)<>3 or array_length(string_to_array(body,item[2]),1)<>2 then raise exception 'Operation anchor mismatch';end if;
 body:=replace(body,item[1],'p_operation in (''account_profile_update_v1'',''account_delete_apply_v1'',''account_delete_cancel_v1'')');
 execute replace(body,item[2],' if p_operation in (''account_delete_status_get_v1'',''account_delete_cancel_v1'') then return private.account_delete_withdrawal(p_operation,r,actor.id,p_ids);end if;'||E'\n'||item[2]);
end$patch$;

revoke all on function private.account_erasure_approve(uuid,text,name),private.account_erasure_authorize(uuid),private.account_auth_erasure_dispatch(jsonb),
 private.account_auth_erasure_claim(jsonb,text),private.account_record_erasure(uuid,uuid),private.account_erasure_surfaces(uuid,jsonb),
 private.account_live_erased_at(uuid),private.account_erasure_complete(uuid,uuid),private.account_auth_erasure_settle(),
 private.account_delete_withdrawal(text,jsonb,uuid,uuid[])
 from public,anon,authenticated,service_role,ftk_p07_privacy_worker;
grant execute on function private.account_auth_erasure_claim(jsonb,text),private.account_delete_withdrawal(text,jsonb,uuid,uuid[]) to service_role;
notify pgrst,'reload schema';

-- Deletion work runs in two one-hour windows a day, 00:00 and 12:00 UTC. The
-- five-minute steps inside a window let one request finish within it. Local and
-- CI stacks have no jobs and skip this block.
set local lock_timeout='35s';
do $cutover$
declare
 worker constant name:='ftk_ops_p07_privacy';
 windows constant text:='*/5 0,12 * * *';
 job record;
 operator name:=current_user;
 added_membership boolean;
 owned_membership boolean;
 added_usage boolean;
 added_execute boolean;
begin
 if pg_catalog.to_regclass('cron.job') is null then return;end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ftksaas.ops.p07_privacy',0));
 if exists(select 1 from cron.job j where j.jobname='ftksaas-ops-p07_privacy' and j.username<>worker) then
  raise exception 'UNEXPECTED_OPS_CRON_JOB_OWNER for p07_privacy';
 end if;
 select j.jobid,j.database,j.command,j.schedule into job from cron.job j where j.jobname='ftksaas-ops-p07_privacy' and j.username=worker;
 if job.jobid is null then return;end if;
 if job.database<>current_database() or job.command<>private.ops_cron_command('p07_privacy') or job.schedule not in ('*/5 * * * *',windows) then
  raise exception 'UNEXPECTED_OPS_CRON_JOB for p07_privacy';
 end if;
 added_membership:=not pg_has_role(operator,worker,'SET');
 added_usage:=not has_schema_privilege(worker,'cron','USAGE');
 added_execute:=not has_function_privilege(worker,'cron.alter_job(bigint,text,text,text,text,boolean)','EXECUTE');
 if added_membership then
  select exists(select 1 from pg_auth_members m where m.roleid=worker::regrole
   and m.member=operator::regrole and m.grantor=operator::regrole) into owned_membership;
  execute format('grant %I to %I with set true granted by %I',worker,operator,operator);
 end if;
 if added_usage then execute format('grant usage on schema cron to %I',worker);end if;
 if added_execute then
  execute format('grant execute on function cron.alter_job(bigint,text,text,text,text,boolean) to %I',worker);
 end if;
 execute format('set local role %I',worker);
 perform cron.alter_job(job.jobid,schedule:=windows);
 execute 'reset role';
 if added_execute then
  execute format('revoke execute on function cron.alter_job(bigint,text,text,text,text,boolean) from %I',worker);
 end if;
 if added_usage then execute format('revoke usage on schema cron from %I',worker);end if;
 if added_membership then
  if owned_membership then
   execute format('revoke set option for %I from %I granted by %I',worker,operator,operator);
  else
   execute format('revoke %I from %I granted by %I',worker,operator,operator);
  end if;
 end if;
end
$cutover$;
commit;
