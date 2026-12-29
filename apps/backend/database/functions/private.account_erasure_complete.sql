CREATE OR REPLACE FUNCTION private.account_erasure_complete(request uuid, operation uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
 perform private.organization_account_deletion_close(request,'completed');
 update core.accounts set state='deleted',disabled_at=coalesce(disabled_at,clock_timestamp()),version=version+1 where id=account;
end$function$;
