CREATE OR REPLACE FUNCTION private.account_native_delete_proof()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare p private.account_auth_erasure_permits;status jsonb;
begin
 select * into p from private.account_auth_erasure_permits where auth_user_id=OLD.id;
 if p.request_id is null then return OLD;end if;
 status:=private.account_auth_residue_erasure(p.request_id,p.db_role,true);
 if status->>'state'<>'completed' then perform private.fail('FORBIDDEN');end if;
 if exists(select 1 from auth.users u where u.id=OLD.id)
  or exists(select 1 from auth.identities i where i.user_id=OLD.id)
  or exists(select 1 from auth.sessions s where s.user_id=OLD.id)
  or exists(select 1 from auth.mfa_factors f where f.user_id=OLD.id)
  or exists(select 1 from auth.refresh_tokens t where t.user_id=OLD.id::text)
  or exists(select 1 from auth.one_time_tokens t where t.user_id=OLD.id) then perform private.fail('INTEGRITY_VIOLATION');end if;
 insert into private.account_auth_erasures(request_id,account_id,auth_user_id,policy_version) values(p.request_id,p.account_id,OLD.id,1);
 return OLD;
end$function$;
