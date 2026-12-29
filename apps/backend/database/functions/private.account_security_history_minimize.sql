CREATE OR REPLACE FUNCTION private.account_security_history_minimize(request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare p core.privacy_requests;a core.accounts;j private.p07_privacy_jobs;
 proof private.account_security_history_minimizations;n bigint;previous text;
begin
 perform private.p07_privacy_scope(null);
 select * into j from private.p07_privacy_jobs where request_id=request and org_id is null for update;
 if j.id is null or j.state<>'running' or j.lease_until is null or j.lease_until<=clock_timestamp() then
  perform private.fail('OPERATION_IN_PROGRESS');
 end if;
 select * into p from core.privacy_requests where id=request and org_id is null for update;
 select * into a from core.accounts where id=p.requester_account_id for update;
 if p.id is null or p.kind<>'account_delete' or p.scope->>'kind'<>'account'
  or p.scope->>'account_id' is distinct from a.id::text or p.state not in ('requested','running','partial')
  or a.id is null or a.state<>'deletion_pending' or a.auth_user_id is null
  or private.p07_lifecycle_owner_blocked(a.id) or exists(select 1 from core.account_links where account_id=a.id and state='active')
  or exists(select 1 from private.platform_operators where auth_user_id=a.auth_user_id) then
  perform private.fail('FORBIDDEN');
 end if;
 perform 1 from private.account_auth_erasure_scopes
 where db_role=session_user and account_id=a.id and instance_id=(pg_catalog.pg_control_system()).system_identifier::text for share;
 if not found then return jsonb_build_object('state','unbound');end if;
 if not exists(select 1 from private.account_profile_erasures e where e.request_id=request and e.account_id=a.id and e.completed_at is not null)
  or not exists(select 1 from private.account_auth_erasures e where e.request_id=request and e.account_id=a.id and e.auth_user_id=a.auth_user_id)
  or exists(select 1 from auth.users where id=a.auth_user_id) then
  perform private.fail('INTEGRITY_VIOLATION');
 end if;

 lock table core.retention_holds in share mode;
 if exists(
  select 1 from core.retention_holds h
  where (h.subject_table in ('accounts','core.accounts') and h.subject_id=a.id)
   or (h.subject_table in ('users','auth.users') and h.subject_id=a.auth_user_id)
   or exists(
    select 1 from private.account_security_events e where e.account_id=a.id and e.session_id is not null
     and ((h.subject_table in ('account_security_events','private.account_security_events') and h.subject_id=e.id)
      or (h.subject_table in ('sessions','auth.sessions') and h.subject_id=e.session_id)
      or (h.subject_table in ('operation_receipts','core.operation_receipts') and h.subject_id=e.operation_id))
   )
 ) then return jsonb_build_object('state','held');end if;
 if exists(
  select 1 from private.account_security_events e where e.account_id=a.id and e.session_id is not null
   and (exists(select 1 from auth.sessions s where s.id=e.session_id)
    or exists(select 1 from private.account_security_events x where x.session_id=e.session_id and x.account_id<>a.id))
 ) then perform private.fail('INTEGRITY_VIOLATION');end if;
 if j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;

 previous:=current_setting('ftk.security_history_erasure_request',true);
 perform set_config('ftk.security_history_erasure_request',request::text,true);
 update private.account_security_events set session_id=null where account_id=a.id and session_id is not null;
 get diagnostics n=row_count;
 update private.audit_event_sessions set session_id=null,session_started_at=null,device=null,country=null,city=null,asn=null,provider=null,country_changed=false
 where account_id=a.id and (session_id is not null or session_started_at is not null or device is not null
  or country is not null or city is not null or asn is not null or provider is not null or country_changed);
 update private.account_sign_ins set session_id=null,device=null,country=null,city=null,asn=null,provider=null,country_changed=false
 where account_id=a.id and (session_id is not null or device is not null or country is not null or city is not null or asn is not null or provider is not null or country_changed);
 delete from private.account_last_countries where account_id=a.id;
 delete from private.account_link_usage u using core.account_links l where l.id=u.link_id and l.account_id=a.id;
 update private.audit_attempts set session_id=null,session_started_at=null,device=null
 where actor_account_id=a.id and (session_id is not null or session_started_at is not null or device is not null);
 perform set_config('ftk.security_history_erasure_request',coalesce(previous,''),true);
 if j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 if exists(select 1 from private.account_security_events where account_id=a.id and session_id is not null) then
  perform private.fail('INTEGRITY_VIOLATION');
 end if;
 insert into private.account_security_history_minimizations(request_id,account_id,minimized_rows)
 values(request,a.id,n) on conflict(request_id) do nothing;
 select * into proof from private.account_security_history_minimizations where request_id=request;
 if proof.account_id is distinct from a.id then perform private.fail('INTEGRITY_VIOLATION');end if;
 return jsonb_build_object('state','completed','completed_at',proof.completed_at,'minimized_rows',proof.minimized_rows,'pass_rows',n);
end$function$;
