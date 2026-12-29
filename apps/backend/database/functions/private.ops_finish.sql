CREATE OR REPLACE FUNCTION private.ops_finish(lane text, status text, code text, claims integer, successes integer, failures integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 perform private.ops_identity(lane);
 if code is not null and code not in ('FORBIDDEN','NOT_FOUND','TEMPORARY_FAILURE','VALIDATION_FAILED','INTEGRITY_VIOLATION','IDEMPOTENCY_PAYLOAD_MISMATCH','PLAN_FEATURE_UNAVAILABLE','PLAN_LIMIT_REACHED','POLICY_NOT_CONFIGURED','PREVIEW_STALE','DOCUMENT_REQUIRED','SERVICE_UNAVAILABLE','SESSION_REVOKED','BILLING_OPERATION_RESTRICTED','SUBSCRIPTION_NOT_STARTED','VERSION_CONFLICT') then code:='TEMPORARY_FAILURE';end if;
 if status not in ('idle','succeeded','job_error','claim_error') or claims<0 or successes<0 or failures<0 or successes+failures>claims then perform private.fail('VALIDATION_FAILED');end if;
 update private.ops_worker_health w set last_finished_at=clock_timestamp(),last_status=ops_finish.status,last_error_code=ops_finish.code,claimed=w.claimed+claims,succeeded=w.succeeded+successes,failed=w.failed+failures where w.lane=ops_finish.lane;
 -- Bounded retention of this scheduler's own technical cron history only.
 perform private.cron_history_prune();
end$function$;
