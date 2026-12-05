begin;

-- Resolve the current address, publication state and profile fields in one read snapshot.
create function private.public_calendar_page_metadata(r jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
 context_only boolean:=coalesce(r->>'mode'='context',false);
 include_disciplines boolean:=coalesce((r->>'include_disciplines')::boolean,false);
 org uuid:=private.settings_public_slug(r->>'slug');
 center uuid:=(r->>'center_id')::uuid;
 page_context jsonb:=case when context_only or coalesce((r->>'include_details')::boolean,false)
  then private.public_program_page_context(r) else '{}'::jsonb end;
begin
 if not context_only then
  page_context:=page_context||jsonb_build_object('regional_defaults',private.organization_public_regional_context(org));
 end if;
 if context_only and page_context->>'publication_state'='unavailable' then
  return page_context;
 end if;
 if page_context->>'publication_state'='unavailable' or org is null
  or (center is not null and not private.center_accessible(org,center)) then
  return page_context||jsonb_build_object('organization_profile',null,'center_profile',null);
 end if;
 return page_context||jsonb_build_object(
  'organization_profile',private.settings_public_profile(org)
   || case when include_disciplines then jsonb_build_object('disciplines',private.disciplines_public(org,null)) else '{}'::jsonb end,
  'center_profile',case when center is not null then private.settings_public_profile(org,center)
   || case when include_disciplines then jsonb_build_object('disciplines',private.disciplines_public(org,center)) else '{}'::jsonb end end
 );
end;
$$;
revoke all on function private.public_calendar_page_metadata(jsonb) from public,anon,authenticated;
grant execute on function private.public_calendar_page_metadata(jsonb) to service_role;

do $patch$
declare
 body text:=pg_get_functiondef('private.p04_public(text,jsonb,uuid[],jsonb)'::regprocedure);
 context_body text:=pg_get_functiondef('private.public_program_page_context(jsonb)'::regprocedure);
 context_reply constant text:=$old$    return jsonb_build_object('ok',true,'data',private.public_program_page_context(r)||$old$;
 calendar_reply constant text:=
  $old$  return jsonb_build_object('ok',true,'data',case when coalesce((r->>'include_details')::bool,false) then private.public_program_page_context(r) else '{}'::jsonb end$old$
  ||$old$||jsonb_build_object('items',items,'next_cursor',token,'as_of',asof$old$
  ||$old$,'organization_profile',private.settings_public_profile(private.settings_public_slug(r->>'slug'))$old$
  ||$old$||case when coalesce((r->>'include_disciplines')::boolean,false) then jsonb_build_object('disciplines',private.disciplines_public(private.settings_public_slug(r->>'slug'),null)) else '{}'::jsonb end$old$
  ||$old$,'regional_defaults',private.organization_public_regional_context(private.settings_public_slug(r->>'slug'))$old$
  ||$old$,'center_profile',case when r->>'center_id' is not null then private.settings_public_profile(private.settings_public_slug(r->>'slug'),(r->>'center_id')::uuid)$old$
  ||$old$||case when coalesce((r->>'include_disciplines')::boolean,false) then jsonb_build_object('disciplines',private.disciplines_public(private.settings_public_slug(r->>'slug'),(r->>'center_id')::uuid)) else '{}'::jsonb end end),'trace_id',trace);$old$;
 context_plan constant text:=$old$   and exists(select 1 from core.saas_subscriptions z join core.saas_plan_versions v on v.id=z.plan_version_id where z.org_id=p.org_id and 'F25'=any(v.features))$old$;
 calendar_plan constant text:=$current$   and (private.current_plan_name(p.org_id)='starter' or exists(select 1 from core.saas_subscriptions z join core.saas_plan_versions v on v.id=z.plan_version_id where z.org_id=p.org_id and 'F25'=any(v.features)))
   and (private.current_plan_name(p.org_id)<>'starter' or (p.event_id is null and p.session_id is not null and not private.starter_scope_required(p.org_id) and private.starter_session_allowed(p.org_id,p.session_id)))$current$;
begin
 if cardinality(string_to_array(body,context_reply))<>2
  or cardinality(string_to_array(body,calendar_reply))<>2
  or cardinality(string_to_array(body,calendar_plan))<>2
  or cardinality(string_to_array(context_body,context_plan))<>2 then
  raise exception 'Public calendar page profile anchor changed';
 end if;

 -- Page availability uses the publication plan gates already applied to program rows.
 execute replace(context_body,context_plan,calendar_plan);
 body:=replace(body,context_reply,$new$    return jsonb_build_object('ok',true,'data',private.public_calendar_page_metadata(r)||$new$);
 execute replace(body,calendar_reply,$new$  return jsonb_build_object('ok',true,'data',private.public_calendar_page_metadata(r)
   ||jsonb_build_object('items',items,'next_cursor',token,'as_of',asof),'trace_id',trace);$new$);
end
$patch$;

commit;
