CREATE OR REPLACE FUNCTION private.p06_original_authorize(op text, r jsonb, auth_id uuid, session_id uuid, ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare response jsonb;
begin
 if not private.p06_trackable(op) then perform private.fail('NOT_FOUND');end if;
 response:=private.execute_operation(op,private.capacity_recovery_request(op,r),auth_id,session_id,ids,jsonb_build_object('phase','p06_authorize_original','verified_aal',(select to_jsonb(s)->>'aal' from auth.sessions s where s.id=session_id and s.user_id=auth_id and (s.not_after is null or s.not_after>clock_timestamp()))));
 if response->>'_internal_authorized' is distinct from 'true' then
  if response#>>'{error,code}' in ('FORBIDDEN','NOT_FOUND','SESSION_REVOKED','SERVICE_UNAVAILABLE','PLAN_FEATURE_UNAVAILABLE','SUBSCRIPTION_NOT_STARTED','BILLING_OPERATION_RESTRICTED') then perform private.fail(response#>>'{error,code}');else perform private.fail('FORBIDDEN');end if;
 end if;
end$function$;
