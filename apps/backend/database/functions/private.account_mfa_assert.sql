CREATE OR REPLACE FUNCTION private.account_mfa_assert(auth_id uuid, session uuid, aux jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 claims jsonb:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
begin
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role'
  and coalesce(claims->>'role','')<>'service_role'
  and not coalesce(
   aux->'centers_list_data_api'='true'::jsonb
   and claims->>'role'='authenticated'
   and claims->>'sub'=auth_id::text
   and claims->>'session_id'=session::text
   and aux->>'verified_aal'=case when claims->>'aal'='aal2' then 'aal2' else 'aal1' end,
   false)
 then perform private.fail('FORBIDDEN');end if;
 if aux->>'mfa_required'='true' and not exists(select 1 from auth.mfa_factors f where f.user_id=auth_id and f.status::text='verified') then perform private.fail('AUTH_REQUIRED');end if;
 if exists(select 1 from auth.mfa_factors f where f.user_id=auth_id and f.status::text='verified')
  and (aux->>'verified_aal' is distinct from 'aal2' or not exists(select 1 from auth.sessions s where s.id=session and s.user_id=auth_id and to_jsonb(s)->>'aal'='aal2')) then perform private.fail('AUTH_REQUIRED');end if;
end$function$;
