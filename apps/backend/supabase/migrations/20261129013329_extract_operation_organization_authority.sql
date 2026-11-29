begin;

-- The organization lock remains held until the enclosing operation ends.
create function private.operation_organization_authority(
 operation text,request jsonb,org uuid,account uuid,session_id uuid,aux jsonb,platform boolean,data_api boolean,
 out owner_person_id uuid,out person_id uuid
) returns record
language plpgsql security invoker set search_path='' as $$
declare
 suspended boolean;
begin
 if data_api or operation in (
  'centers_list_v1','people_list_v1','roles_list_v1',
  'settings_catalog_get_v1','settings_get_v1','subscription_get_v1',
  'products_list_v1','person_get_v1','calendar_get_v1','report_export_start_v1'
 ) or (
  operation='management_state_get_v1'
  and request->>'operation' in ('center_discipline_set_v1','availability_exception_save_v1')
  and request#>>'{selector,operation}'=request->>'operation'
 ) then
  select o.owner_person_id,o.platform_suspended into owner_person_id,suspended
  from core.organizations o where o.id=org for share;
 else
  select o.owner_person_id,o.platform_suspended into owner_person_id,suspended
  from core.organizations o where o.id=org for update;
 end if;
 if not found then perform private.fail('NOT_FOUND');end if;
 if operation='account_access_accept_v1' and suspended then
  perform private.fail('INVITATION_UNAVAILABLE');
 end if;

 person_id:=private.person_for(org,account);
 perform private.organization_security_assert(operation,request,org,person_id,account,session_id,aux);
 if person_id is null and not platform and operation<>'account_access_accept_v1' then
  perform private.fail('NOT_FOUND');
 end if;
end$$;

revoke all on function private.operation_organization_authority(text,jsonb,uuid,uuid,uuid,jsonb,boolean,boolean)
 from public,anon,authenticated;
grant execute on function private.operation_organization_authority(text,jsonb,uuid,uuid,uuid,jsonb,boolean,boolean)
 to service_role;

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
  (x='owner' and exists(select 1 from core.organizations where id=org and owner_person_id=person)) or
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

-- Attach the extracted authority at the existing point in the operation.
do $patch$
declare
 body text:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 previous text:=$old$  -- Shared access gate. Revocations and commands take the same organization lock.
  if data_api or p_operation in (
   'centers_list_v1','people_list_v1','roles_list_v1',
   'settings_catalog_get_v1','settings_get_v1','subscription_get_v1',
   'products_list_v1','person_get_v1','calendar_get_v1','report_export_start_v1'
  ) or (
   p_operation='management_state_get_v1'
   and r->>'operation' in ('center_discipline_set_v1','availability_exception_save_v1')
   and r#>>'{selector,operation}'=r->>'operation'
  ) then
   -- Reads can overlap, but still conflict with organization writes and revocations.
   select owner_person_id into owner from core.organizations where id=org for share;
  else
   select owner_person_id into owner from core.organizations where id=org for update;
  end if;
  if not found then perform private.fail('NOT_FOUND');end if;
  if p_operation='account_access_accept_v1' and exists(select 1 from core.organizations where id=org and platform_suspended)
  then perform private.fail('INVITATION_UNAVAILABLE');end if;
  person:=private.person_for(org,actor.id);
  perform private.organization_security_assert(p_operation,r,org,person,actor.id,p_session_id,p_aux);
  if person is null and not platform and p_operation<>'account_access_accept_v1' then perform private.fail('NOT_FOUND');end if;$old$;
 replacement text:=$new$  select s.owner_person_id,s.person_id into owner,person
  from private.operation_organization_authority(p_operation,r,org,actor.id,p_session_id,p_aux,platform,data_api) s;$new$;
begin
 if cardinality(string_to_array(body,previous))<>2 then
  raise exception 'Organization authority dispatcher anchor changed';
 end if;
 execute replace(body,previous,replacement);
end$patch$;

commit;
