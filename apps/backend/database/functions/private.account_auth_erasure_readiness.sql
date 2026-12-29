CREATE OR REPLACE FUNCTION private.account_auth_erasure_readiness(request uuid, worker name)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare p core.privacy_requests;a core.accounts;binding private.account_auth_erasure_scopes;
begin
 select * into p from core.privacy_requests where id=request and org_id is null for update;
 select * into a from core.accounts where id=p.requester_account_id for update;
 if p.id is null or p.kind<>'account_delete' or p.scope->>'kind'<>'account'
  or p.scope->>'account_id' is distinct from a.id::text or p.state not in ('requested','running','partial')
  or a.id is null or a.state<>'deletion_pending' or a.auth_user_id is null
  or private.p07_lifecycle_owner_blocked(a.id)
  or exists(select 1 from core.account_links l where l.account_id=a.id and l.state='active')
  or exists(select 1 from private.platform_operators o where o.auth_user_id=a.auth_user_id) then perform private.fail('FORBIDDEN');end if;
 select * into binding from private.account_auth_erasure_scopes where db_role=worker and account_id=a.id;
 if not pg_has_role(worker,'ftk_p07_privacy_worker','member')
  or not exists(select 1 from private.p07_privacy_worker_scopes s where s.db_role=worker and s.org_id is null)
  or binding.account_id is null or binding.instance_id is distinct from (pg_catalog.pg_control_system()).system_identifier::text then
  return jsonb_build_object('state','unbound');
 end if;
 if not exists(select 1 from private.account_profile_erasures e where e.request_id=p.id and e.account_id=a.id and e.completed_at is not null) then
  return jsonb_build_object('state','blocked_profile');
 end if;
 lock table core.retention_holds in share mode;
 if exists(select 1 from core.retention_holds h where
  (h.subject_table in ('accounts','core.accounts') and h.subject_id=a.id)
  or (h.subject_table in ('users','auth.users') and h.subject_id=a.auth_user_id)
  or (h.subject_table in ('identities','auth.identities') and h.subject_id in (select i.id from auth.identities i where i.user_id=a.auth_user_id))
  or (h.subject_table in ('sessions','auth.sessions') and h.subject_id in (select s.id from auth.sessions s where s.user_id=a.auth_user_id))
  or (h.subject_table in ('mfa_factors','auth.mfa_factors') and h.subject_id in (select f.id from auth.mfa_factors f where f.user_id=a.auth_user_id))) then
  return jsonb_build_object('state','held');
 end if;
 if exists(select 1 from core.retention_holds h where
  (h.subject_table in ('flow_state','auth.flow_state') and h.subject_id in (select f.id from auth.flow_state f where f.user_id=a.auth_user_id or to_jsonb(f)->>'linking_target_id'=a.auth_user_id::text))
  or (h.subject_table in ('audit_log_entries','auth.audit_log_entries') and h.subject_id in (select e.id from auth.audit_log_entries e where lower(e.payload->>'actor_id')=a.auth_user_id::text or lower(e.payload#>>'{traits,user_id}')=a.auth_user_id::text))) then return jsonb_build_object('state','held');end if;
 if exists(select 1 from auth.flow_state f where
  (f.user_id=a.auth_user_id and to_jsonb(f)->>'linking_target_id' is not null and to_jsonb(f)->>'linking_target_id'<>a.auth_user_id::text)
  or (to_jsonb(f)->>'linking_target_id'=a.auth_user_id::text and f.user_id is not null and f.user_id<>a.auth_user_id)) then perform private.fail('INTEGRITY_VIOLATION');end if;
 if exists(
  select 1
  from auth.one_time_tokens t
  join core.retention_holds h on h.subject_id=t.id
  where t.user_id=a.auth_user_id and h.subject_table in ('one_time_tokens','auth.one_time_tokens')
 ) then
  return jsonb_build_object('state','held');
 end if;
 -- Native ownership is a blocker, never permission to erase business objects or
 -- to edit Storage metadata. Physical object removal belongs to the Storage API.
 if exists(select 1 from storage.objects o where coalesce(to_jsonb(o)->>'owner_id',to_jsonb(o)->>'owner')=a.auth_user_id::text) then
  return jsonb_build_object('state','blocked_storage');
 end if;
 return jsonb_build_object('state','ready','auth_user_id',a.auth_user_id,'provider_origin',binding.provider_origin);
end$function$;
