CREATE OR REPLACE FUNCTION private.frontend_settings_access(r jsonb, account uuid, person uuid, platform boolean, operation text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare scope text:=r->>'scope';org uuid:=(r->>'org_id')::uuid;center uuid:=(r->>'center_id')::uuid;keys jsonb;scope_lock bigint;
begin
 if scope not in ('user','member','center','organization','platform') or scope is null then perform private.fail('VALIDATION_FAILED');end if;
 if scope in ('user','platform') then
  if org is not null or center is not null then perform private.fail('VALIDATION_FAILED');end if;
  if scope='platform' and not platform then perform private.fail('FORBIDDEN');end if;
 else
  if org is null or (scope='center') is distinct from (center is not null) then perform private.fail('VALIDATION_FAILED');end if;
  if scope='member' and person is null then perform private.fail('NOT_FOUND');end if;
  if scope='center' and not private.is_manager(org,person,center) then perform private.fail('FORBIDDEN');end if;
  if scope='organization' and not private.is_org_reader(org,person) then perform private.fail('FORBIDDEN');end if;
 end if;
 if r?'history_source' then r:=jsonb_set(r,'{patch}',private.settings_history_patch(r,account,person));end if;
 if r?'inherit_fields' then
  if scope<>'center' or r?'history_source' or jsonb_typeof(r->'inherit_fields')<>'array' or jsonb_array_length(r->'inherit_fields') not between 1 and 8
   or exists(select 1 from jsonb_array_elements_text(r->'inherit_fields') k where k not in ('report_templates','import_templates','agreement_templates','permission_templates','event_templates','collection_templates','crm_templates','automation_templates') or r->'patch'?k)
   or (select count(*)<>count(distinct x) from jsonb_array_elements(r->'inherit_fields') x) then perform private.fail('VALIDATION_FAILED');end if;
  perform private.frontend_settings_field_access(scope,r->'inherit_fields',org,person);
 end if;
 if operation is distinct from 'p06_authorize_original' or scope='member' then perform private.sharing_settings_access(r,account,person);end if;
 if r->>'scope'='user' and (r->'patch')?'startup_context' then
  if not private.frontend_setting_valid(r#>'{patch,startup_context}',(select f->'schema' from jsonb_array_elements(private.frontend_settings_fields()) f where f->>'scope'='user' and f->>'key'='startup_context')) then perform private.fail('VALIDATION_FAILED');end if;
  if not private.frontend_startup_context_allowed(r#>'{patch,startup_context}',account) then perform private.fail('NOT_FOUND');end if;
 end if;
 scope_lock:=hashtextextended('frontend.settings.'||private.frontend_settings_key(r,account,person),0);
 if private.is_settings_read_operation(operation) and not (r ? 'operation_key') or operation='p06_authorize_original' then
  perform pg_advisory_xact_lock_shared(scope_lock);
 else
  perform pg_advisory_xact_lock(scope_lock);
 end if;
 if r?'patch' then select coalesce(jsonb_agg(k),'[]') into keys from jsonb_object_keys(r->'patch') k;
 elsif r?'fields' then keys:=r->'fields';
 elsif r?'preview' then
  -- Applied/expired previews are deliberately still usable for receipt replay.
  -- Validate only actor/scope/token binding and current field authority here.
  select p.fields into keys from private.frontend_settings_previews p where p.id=(r#>>'{preview,id}')::uuid and p.actor_account_id=account and p.scope_key=private.frontend_settings_key(r,account,person) and p.token_hash=encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex');
  if not found then perform private.fail('PREVIEW_STALE');end if;
 end if;
 if keys is not null then perform private.frontend_settings_field_access(scope,keys,org,person);end if;
end$function$;
