CREATE OR REPLACE FUNCTION private.account_profile_media_erasure_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare request uuid;account uuid;
begin
 if TG_OP='DELETE' and TG_TABLE_SCHEMA='private' and TG_TABLE_NAME in ('settings_media_assets','settings_media_history')
  and pg_has_role(session_user,'ftk_p07_privacy_worker','member') then
  if exists(
   select 1 from private.organization_media_erasures e
   join private.p07_privacy_jobs j on j.request_id=e.request_id and j.org_id=e.org_id
   where e.worker_role=session_user and e.completed_at is null and old.scope_key='organization:'||e.org_id::text
    and e.permit_transaction=pg_catalog.pg_current_xact_id_if_assigned()
    and j.state='running' and j.lease_until>clock_timestamp()
  ) then return old;end if;
  request:=nullif(current_setting('ftk.profile_erasure_request',true),'')::uuid;
  select e.account_id into account from private.account_profile_erasures e
   join core.privacy_requests p on p.id=e.request_id join core.accounts a on a.id=e.account_id
   where e.request_id=request and e.completed_at is null and p.kind='account_delete'
    and p.org_id is null and p.requester_account_id=e.account_id and p.state in ('requested','partial','running')
    and a.state='deletion_pending'
    and exists(select 1 from private.account_profile_erasure_scopes s where s.db_role=session_user and s.account_id=e.account_id);
  if account is not null and OLD.scope_key='user:'||account then
   perform private.p07_privacy_scope(null);return OLD;
  end if;
 end if;
 perform private.fail('INTEGRITY_VIOLATION');return null;
end$function$;
