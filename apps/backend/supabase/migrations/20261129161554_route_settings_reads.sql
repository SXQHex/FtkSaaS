begin;

-- These three RPCs only project settings. The reset preview persists an actor-bound record.
create function private.is_settings_read_operation(operation text) returns boolean
language sql immutable strict security invoker set search_path=''
return operation in ('settings_get_v1','settings_catalog_get_v1','settings_history_get_v1');

create function private.frontend_settings_access(r jsonb,account uuid,person uuid,platform boolean,operation text)
returns void language plpgsql security invoker set search_path='' as $$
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
 perform private.sharing_settings_access(r,account,person);
 if r->>'scope'='user' and (r->'patch')?'startup_context' then
  if not private.frontend_setting_valid(r#>'{patch,startup_context}',(select f->'schema' from jsonb_array_elements(private.frontend_settings_fields()) f where f->>'scope'='user' and f->>'key'='startup_context')) then perform private.fail('VALIDATION_FAILED');end if;
  if not private.frontend_startup_context_allowed(r#>'{patch,startup_context}',account) then perform private.fail('NOT_FOUND');end if;
 end if;
 scope_lock:=hashtextextended('frontend.settings.'||private.frontend_settings_key(r,account,person),0);
 if private.is_settings_read_operation(operation) and not (r ? 'operation_key') then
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
end$$;

-- Preserve exclusive access for existing callers which do not specify an operation.
create or replace function private.frontend_settings_access(r jsonb,account uuid,person uuid,platform boolean)
returns void language sql security invoker set search_path='' as $$
 select private.frontend_settings_access(r,account,person,platform,null::text)
$$;

-- Values, catalog and cursor-bound history share the public RPC authorization gate.
create function private.frontend_settings_read(op text,r jsonb,account uuid,person uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
#variable_conflict use_variable
declare
 org uuid:=(r->>'org_id')::uuid;
 skey text:=private.frontend_settings_key(r,account,person);
 descriptor jsonb;
 history_cursor jsonb;
 history_at timestamptz;
 history_id uuid;
 history_asof timestamptz:=clock_timestamp();
 history_items jsonb;
 next_token text;
 more boolean;
begin
 if op='settings_get_v1' then return private.frontend_settings_view(r,account,person);end if;
 if op='settings_catalog_get_v1' then
  select coalesce(jsonb_agg(jsonb_build_object(
   'key',f->>'key','group',f->>'group','consumer',f->>'consumer',
   'writable',
    (f->>'key'<>'sharing_restrictions' or coalesce((select (values->>'allow_center_sharing_restrictions')::boolean
     from private.frontend_settings where scope_key='organization:'||org),false))
    and (f->>'key'<>'application_form_rules' or private.pro_preparation_licensed(org,'crm'))
    and (f->>'key' not in ('crm_pipeline','crm_local_tags') or coalesce(private.current_plan_name(org),'') in ('pro','business'))
    and (f->>'key'<>'crm_local_tags' or coalesce((private.crm_pipeline_catalog(org)->>'allow_center_tags')::boolean,false))
    and (f->>'key' not in ('program_templates','event_templates','collection_templates','crm_templates','automation_templates')
     or private.pro_preparation_licensed(org,split_part(f->>'key','_',1)))
    and (f->>'key'<>'permission_templates' or private.permission_preparation_licensed(org))
    and (f->>'key'<>'agreement_templates' or private.agreement_preparation_licensed(org))
    and private.reminder_field_writable(r->>'scope',f->>'key',org)
    and (f#>>'{schema,type}' is distinct from 'null')
    and (not (r->>'scope'='organization' and f->>'key' like 'billing_%')
     or exists(select 1 from core.organizations where id=org and owner_person_id=person))
  ) order by f->>'key'),'[]') into descriptor
  from jsonb_array_elements(private.frontend_settings_fields()) f where f->>'scope'=r->>'scope';

  return jsonb_build_object(
   'scope',r->>'scope','catalog_version',25,'fields',descriptor,
   'defaults',private.frontend_settings_defaults(r->>'scope'),
   'work_templates',private.work_templates_available(org,account,person,coalesce((r->>'template_center_id')::uuid,(r->>'center_id')::uuid)),
   'preparation_templates',private.domain_preparations_available(org,(r->>'center_id')::uuid,person)
    ||private.pro_preparations_available(org,(r->>'center_id')::uuid,person),
   'notification_delivery',private.notification_delivery_support(org),'brand_packages','[]'::jsonb,
   'limitations',jsonb_build_array(
    'Only the returned closed fields are writable. Domain commands retain their existing APIs.',
    'Only system color/font packages are approved. Logo images use logo_image and authenticated media_get_v1. External providers remain unavailable.',
    'Consent is separate from stored advertising or analytics preferences.'
   )
  ) || case when coalesce((r->>'include_configured_forms')::boolean,false)
   then jsonb_build_object('configured_forms',private.configured_forms_page(r,org,person)) else '{}'::jsonb end;
 end if;

 if op='settings_history_get_v1' then
  if r->>'cursor' is not null then
   begin
    history_cursor:=convert_from(decode(r->>'cursor','hex'),'UTF8')::jsonb;
    history_at:=(history_cursor->>'at')::timestamptz;
    history_id:=(history_cursor->>'id')::uuid;
    history_asof:=(history_cursor->>'as_of')::timestamptz;
    if history_cursor->>'scope' is distinct from md5(skey) or history_at is null or history_id is null
     or history_asof is null or not isfinite(history_at) or not isfinite(history_asof)
     or history_at>history_asof or history_asof>clock_timestamp() then
     perform private.fail('VALIDATION_FAILED');
    end if;
   exception when others then perform private.fail('VALIDATION_FAILED');
   end;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
   'id',h.id,'actor_account_id',h.actor_account_id,'at',h.at,
   'before',h.before_values,'after',h.after_values,'reason',h.reason,
   'media_change',private.settings_media_change(h.operation_id)
  ) || case when h.sharing_consents<>'[]'
   then jsonb_build_object('sharing_consents',private.sharing_content_expand(h.sharing_consents)) else '{}'::jsonb end
   order by h.at desc,h.id desc),'[]') into history_items
  from (select * from private.frontend_settings_history
   where lower(scope_key)=skey and at<=history_asof and (history_at is null or (at,id)<(history_at,history_id))
   order by at desc,id desc limit 51) h;

  more:=jsonb_array_length(history_items)>50;
  if more then
   history_items:=history_items-50;
   next_token:=encode(convert_to(jsonb_build_object(
    'scope',md5(skey),'at',history_items#>>'{49,at}','id',history_items#>>'{49,id}','as_of',history_asof
   )::text,'UTF8'),'hex');
  end if;
  return jsonb_build_object('items',history_items,'next_cursor',next_token,'as_of',history_asof);
 end if;
 perform private.fail('NOT_FOUND');
end$$;

create or replace function private.frontend_settings_execute(
 op text,r jsonb,account uuid,person uuid,operation uuid,ids uuid[],aux jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
#variable_conflict use_variable
declare
 skey text:=private.frontend_settings_key(r,account,person);
 view jsonb;before jsonb;after jsonb;local jsonb;ver bigint;
 keys jsonb;field text;patch jsonb;pid uuid:=private.new_id(ids,2);
 p private.frontend_settings_previews;token text:=aux->>'token';org uuid:=(r->>'org_id')::uuid;
begin
 -- Keyed service calls still enter through the receipt and audit protocol.
 if private.is_settings_read_operation(op) then
  return private.frontend_settings_read(op,r,account,person);
 end if;
 view:=private.frontend_settings_view(r,account,person);
 before:=view->'values';
 ver:=(view->>'version')::bigint;
 if op='settings_update_v1' and r?'history_source' then r:=jsonb_set(r,'{patch}',private.settings_history_patch(r,account,person));end if;
 select values into local from private.frontend_settings where scope_key=skey;local:=coalesce(local,'{}');
 if op='settings_reset_preview_v1' then
  keys:=r->'fields';
  if jsonb_typeof(keys)<>'array' or jsonb_array_length(keys)=0 or jsonb_array_length(keys)>50 or (select count(*)<>count(distinct v) from jsonb_array_elements(keys) v) then perform private.fail('VALIDATION_FAILED');end if;
  patch:='{}';for field in select jsonb_array_elements_text(keys) loop
   if not before?field then perform private.fail('VALIDATION_FAILED');end if;
   patch:=patch||jsonb_build_object(field,private.reminder_reset_defaults(r)->field);
  end loop;
  -- Reset cannot reopen a disabled advertising/analytics choice.
  for field in select jsonb_array_elements_text(keys) loop if field in ('ad_personalization','ad_measurement','optional_analytics') and before->field='false' then patch:=jsonb_set(patch,array[field],'false');end if;end loop;
  perform private.frontend_settings_patch(r,patch,person);perform private.reminder_settings_validate(r,before||patch);after:=before||patch;
  if r->>'scope'='user' and after->>'timezone_mode'='manual' and (after->>'timezone_name') is null then perform private.fail('VALIDATION_FAILED');end if;
  if token is null or length(token)<32 then perform private.fail('TEMPORARY_FAILURE');end if;
  insert into private.frontend_settings_previews values(pid,skey,account,ver,keys,encode(extensions.digest(token,'sha256'),'hex'),clock_timestamp()+interval '15 minutes',false);
  if r->>'scope'='center' and exists(select 1 from jsonb_array_elements_text(keys) k where k like '%reminder%') then
   insert into private.reminder_reset_versions values(pid,org,coalesce((select version from private.frontend_settings where scope_key='organization:'||org),0));
  end if;
  return jsonb_build_object('id',pid,'token',token,'scope',r->>'scope','version',ver,'fields',keys,'before',before,'after',after,'expires_at',clock_timestamp()+interval '15 minutes');
 end if;
 if ver is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 if op='settings_update_v1' then
  delete from private.settings_template_inheritance i where i.scope_key=skey and r->'patch'?i.field;
  if r?'inherit_fields' then
   for field in select jsonb_array_elements_text(r->'inherit_fields') loop
    local:=local-field;
    insert into private.settings_template_inheritance(scope_key,field,org_id) values(skey,field,org) on conflict on constraint settings_template_inheritance_pkey do nothing;
   end loop;
  end if;

  patch:=r->'patch';
  if patch<>'{}'::jsonb then perform private.frontend_settings_patch(r,patch,person);perform private.reminder_settings_validate(r,before||patch);
  elsif not (r?'logo_image' or r?'inherit_fields') then perform private.fail('VALIDATION_FAILED');end if;
  if r?'logo_image' then
   if r->>'scope'<>'organization' then perform private.fail('VALIDATION_FAILED');end if;
   perform private.settings_media_set(skey,r->'logo_image',operation,ids,aux);
  end if;
  perform private.domain_preparation_local(r,patch);
  local:=local||patch;
 elsif op='settings_reset_apply_v1' then
  select * into p from private.frontend_settings_previews where id=(r#>>'{preview,id}')::uuid for update;
  if not found or p.scope_key<>skey or p.actor_account_id<>account or p.version<>ver or p.applied or p.expires_at<=clock_timestamp() or p.token_hash is distinct from encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex') then perform private.fail('PREVIEW_STALE');end if;
  if exists(select 1 from private.reminder_reset_versions z where z.preview_id=p.id and z.organization_version<>coalesce((select version from private.frontend_settings where scope_key='organization:'||org),0)) then perform private.fail('PREVIEW_STALE');end if;
  delete from private.settings_template_inheritance i where i.scope_key=skey and p.fields ? i.field;
  keys:=p.fields;patch:='{}';for field in select jsonb_array_elements_text(keys) loop local:=local-field;patch:=patch||jsonb_build_object(field,private.reminder_reset_defaults(r)->field);end loop;
  for field in select jsonb_array_elements_text(keys) loop if field in ('ad_personalization','ad_measurement','optional_analytics') and before->field='false' then local:=jsonb_set(local,array[field],'false');patch:=jsonb_set(patch,array[field],'false');end if;end loop;
  perform private.frontend_settings_patch(r,patch,person);perform private.reminder_settings_validate(r,before||patch);
  update private.frontend_settings_previews set applied=true where id=p.id;
 else perform private.fail('NOT_FOUND');end if;
 if r->>'scope'='user' and local->>'timezone_mode'='manual' and (local->>'timezone_name') is null then perform private.fail('VALIDATION_FAILED');end if;
 -- Legacy preference writes still work; the shared trigger also invalidates settings previews.
 if r->>'scope'='member' then
  for field in select k from jsonb_object_keys(patch) k where k in ('in_app_reminders','in_app_marketing') loop
   update core.notification_preferences set enabled=(patch->>field)::boolean,version=version+1 where org_id=org and person_id=person and channel='in_app' and purpose=case field when 'in_app_reminders' then 'reminder' else 'marketing' end;
  end loop;
 end if;
 if r->>'scope'='center' and patch?'program_duration_minutes' then
  update private.center_preparation_origins set active=false where 'center:'||org_id||':'||center_id=skey and active;
 end if;
 insert into private.frontend_settings(scope_key,scope,values,version) values(skey,r->>'scope',local,1)
 on conflict(scope_key) do update set values=excluded.values,version=private.frontend_settings.version+1;
 view:=private.frontend_settings_view(r,account,person);after:=view->'values';
 perform private.sharing_notice_revision(r,before,after);if r->>'scope'='organization' then perform private.sharing_catalog_publish(org,ids);end if;
 insert into private.frontend_settings_history(id,scope_key,actor_account_id,before_values,after_values,reason,operation_id,sharing_consents) values(private.new_id(ids,11),skey,account,before,after,coalesce(r->>'reason',''),operation,private.sharing_evidence(r,account,person,before,after,(aux->>'catalog_session_id')::uuid));
 return jsonb_build_object('operation_id',operation,'primary_id',account,'version',(view->>'version')::bigint,'replayed',false,'related','[]'::jsonb);
end$$;

revoke all on function private.is_settings_read_operation(text),
 private.frontend_settings_read(text,jsonb,uuid,uuid),
 private.frontend_settings_access(jsonb,uuid,uuid,boolean,text) from public,anon,authenticated;
grant execute on function private.is_settings_read_operation(text),
 private.frontend_settings_read(text,jsonb,uuid,uuid),
 private.frontend_settings_access(jsonb,uuid,uuid,boolean,text) to service_role;

-- Preserve the organization fence against revocation and all content publication checks.
do $patch$
declare
 authority text:=pg_get_functiondef('private.operation_organization_authority(text,jsonb,uuid,uuid,uuid,jsonb,boolean,boolean)'::regprocedure);
 previous_reads text:=$old$ if data_api or operation in (
  'centers_list_v1','people_list_v1','roles_list_v1',
  'settings_catalog_get_v1','settings_get_v1','subscription_get_v1',$old$;
 content_store text:=pg_get_functiondef('private.content_store(jsonb,uuid)'::regprocedure);
 publication_lock text:=$old$ perform pg_advisory_xact_lock(hashtextextended('content.'||sk||':'||(r->>'code')||':'||(r->>'channel')||':'||(r->>'language'),0));
 select * into t from private.content_templates c where c.scope_key=sk and c.code=r->>'code' and c.channel=r->>'channel' and c.language=r->>'language' and c.version=(r->>'version')::bigint and (c.source_version=r->>'source_version' or c.channel<>'document') for update;$old$;
begin
 if cardinality(string_to_array(authority,previous_reads))<>2
  or cardinality(string_to_array(content_store,publication_lock))<>2 then
  raise exception 'Settings organization or notice lock anchor changed';
 end if;
 execute replace(authority,previous_reads,$new$ if data_api or private.is_settings_read_operation(operation) or operation in (
  'centers_list_v1','people_list_v1','roles_list_v1','subscription_get_v1',$new$);
 execute replace(content_store,publication_lock,$new$ -- Reusing the immutable published notice only needs a shared row lock.
 if action='publish' and r->>'channel'='document' and r->>'code' like 'notice.sharing.%' then
  select c.* into t from private.content_templates c
  where c.scope_key=sk and c.code=r->>'code' and c.channel='document' and c.language=r->>'language'
   and c.version=(r->>'version')::bigint and c.source_version=r->>'source_version' and c.state='published'
  for share;
 end if;
 if t.id is null then
  -- A missing publication or a draft must be re-read under the existing writer lock.
$new$||publication_lock||E'\n end if;');
end$patch$;

do $patch$
declare
 dispatcher text:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 roles text:=$old$  cm:=center is not null and private.is_manager(org,person,center);org_reader:=private.is_org_reader(org,person);$old$;
 access_call text:='perform private.frontend_settings_access(r,actor.id,person,platform);';
 domain_dispatch text:=E'\n case p_operation\n';
begin
 if cardinality(string_to_array(dispatcher,roles))<>2
  or cardinality(string_to_array(dispatcher,access_call))<>2
  or cardinality(string_to_array(dispatcher,domain_dispatch))<>2 then
  raise exception 'Settings dispatcher anchor changed';
 end if;
 -- The settings gate resolves exactly the role its scope requires.
 dispatcher:=replace(dispatcher,roles,$new$  if perm_code is distinct from 'settings.access' then
   cm:=center is not null and private.is_manager(org,person,center);
   org_reader:=private.is_org_reader(org,person);
  end if;$new$);
 dispatcher:=replace(dispatcher,access_call,'perform private.frontend_settings_access(r,actor.id,person,platform,p_operation);');
 -- All access and recovery checks have run. Only unkeyed reads bypass the command branches.
 dispatcher:=replace(dispatcher,domain_dispatch,$new$
 if perm_code='settings.access' and not mutable and private.is_settings_read_operation(p_operation) then
  out:=private.frontend_settings_read(p_operation,r,actor.id,person);
  return jsonb_build_object('ok',true,'data',out,'trace_id',trace);
 end if;$new$||domain_dispatch);
 execute dispatcher;
end$patch$;

commit;
