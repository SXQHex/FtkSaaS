CREATE OR REPLACE FUNCTION private.management_center_command_authorize(op text, request jsonb, org uuid, center uuid, account uuid, auth_id uuid, session_id uuid, person uuid, owner uuid, cm boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare r jsonb;aux jsonb;platform boolean;permission text;billing text;
begin
 if op not in ('permission_set_v1','session_change_preview_v1','replacement_session_create_v1')
  or not private.p06_trackable(op) then perform private.fail('NOT_FOUND');end if;
 r:=private.capacity_request(op,private.capacity_recovery_request(op,request));
 if (r->>'org_id')::uuid is distinct from org or (r->>'center_id')::uuid is distinct from center then
  perform private.fail('FORBIDDEN');
 end if;
 -- Auth can change independently of the outer account and organization locks.
 aux:=jsonb_build_object('verified_aal',(
  select to_jsonb(s)->>'aal' from auth.sessions s
  where s.id=session_id and s.user_id=auth_id and (s.not_after is null or s.not_after>clock_timestamp())
 ));
 perform private.operation_auth_user(auth_id,session_id);
 perform private.account_mfa_assert(auth_id,session_id,aux);
 -- Platform operator changes do not use the organization lock.
 select exists(select 1 from private.platform_operators where auth_user_id=auth_id) into platform;
 select o.permission,o.billing_class into permission,billing from private.runtime_operations o where o.name=op;
 if not found then perform private.fail('NOT_FOUND');end if;
 perform private.organization_security_assert(op,r,org,person,account,session_id,aux);
 if person is null and not platform then perform private.fail('NOT_FOUND');end if;
 perform private.assert_center(org,center);
 perform private.organization_operation_mode(op,r,org,person,owner,platform,permission,billing);
 if permission not in ('center.manage','schedule.manage') then perform private.fail('FORBIDDEN');end if;
 if permission<>'schedule.manage' or not private.center_grant(org,person,center,permission) then
  perform private.assert_operation_center_manager(cm);
 end if;
exception when raise_exception then
 if SQLERRM in ('FORBIDDEN','NOT_FOUND','SESSION_REVOKED','SERVICE_UNAVAILABLE','PLAN_FEATURE_UNAVAILABLE','SUBSCRIPTION_NOT_STARTED','BILLING_OPERATION_RESTRICTED') then raise;end if;
 perform private.fail('FORBIDDEN');
when others then perform private.fail('FORBIDDEN');
end$function$;
