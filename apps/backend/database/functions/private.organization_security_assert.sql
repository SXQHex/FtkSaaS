CREATE OR REPLACE FUNCTION private.organization_security_assert(op text, r jsonb, org uuid, person uuid, account uuid, session uuid, aux jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare policy jsonb;auth_id uuid;required boolean;editing boolean;age int;proof_session uuid;
begin
 if org is null or person is null then return;end if;
 select auth_user_id into auth_id from core.accounts where id=account and state='active';
 policy:=coalesce((select values->'security_policy' from private.frontend_settings where scope_key='organization:'||org),private.frontend_settings_defaults('organization')->'security_policy');
 editing:=op in ('settings_update_v1','settings_reset_apply_v1') and r->>'scope'='organization' and
  (coalesce(r->'patch'?'security_policy',false) or coalesce(r#>'{history_source,fields}'?'security_policy',false) or
   exists(select 1 from private.frontend_settings_previews p where p.id=(r#>>'{preview,id}')::uuid and p.actor_account_id=account and p.scope_key='organization:'||org and p.fields?'security_policy'));
 select exists(select 1 from jsonb_array_elements_text(policy->'mfa_roles') x where
  (x in ('owner','center_manager') and exists(select 1 from core.organizations where id=org and owner_person_id=person)) or
  exists(
   select 1 from private.active_linked_role_assignments a
   where a.org_id=org and a.person_id=person and a.role=x
  ) or
  exists(select 1 from core.center_relationships a where a.org_id=org and a.person_id=person and a.state='active' and a.kind=x and x in ('instructor','student'))) into required;
 if editing or required then
  perform private.account_mfa_assert(auth_id,session,coalesce(aux,'{}'::jsonb)||jsonb_build_object('mfa_required',true));
 end if;
 age:=(policy->>'sensitive_reauth_max_age_seconds')::int;
 if age is not null and (editing or op in ('role_assign_v1','role_revoke_v1','permission_set_v1','center_manager_assign_v1','center_manager_revoke_v1','org_manager_assign_v1','org_manager_revoke_v1','account_link_remove_v1','person_merge_apply_v1','organization_close_apply_v1','organization_delete_apply_v1')) then
  proof_session:=case when aux->>'reauth_verified'='true' and aux->>'reauth_auth_id'=auth_id::text then (aux->>'reauth_session_id')::uuid else session end;
  if not exists(select 1 from auth.sessions s where s.id=proof_session and s.user_id=auth_id and s.created_at>=clock_timestamp()-make_interval(secs=>age) and s.created_at<=clock_timestamp() and (s.not_after is null or s.not_after>clock_timestamp())) then perform private.fail('AUTH_REQUIRED');end if;
 end if;
end$function$;
