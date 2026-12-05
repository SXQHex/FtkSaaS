begin;

create function private.closed_public_page_profiles(p_slug text,p_center uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 with current_address as materialized (
  select a.org_id
  from private.public_page_addresses a
  where a.slug=p_slug and a.managed
   and private.public_page_value(a.org_id) @> jsonb_build_object('slug',p_slug,'enabled',false)
   and (p_center is null or private.center_accessible(a.org_id,p_center))
 )
 select jsonb_object_agg(scope.key,header.profile)
 from current_address a
 cross join (values ('organization_profile',null::uuid),('center_profile',p_center)) scope(key,center_id)
 cross join lateral (
  select jsonb_object_agg(field.key,field.value) as profile
  from jsonb_each(private.settings_public_profile(a.org_id,scope.center_id)) field
  where field.key in ('name','contact')
 ) header
 where (scope.center_id is not null or scope.key='organization_profile') and header.profile is not null
$$;
revoke all on function private.closed_public_page_profiles(text,uuid) from public,anon,authenticated;
grant execute on function private.closed_public_page_profiles(text,uuid) to service_role;

create or replace function private.public_calendar_page_metadata(r jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
 context_only boolean:=coalesce(r->>'mode'='context',false);
 include_disciplines boolean:=coalesce((r->>'include_disciplines')::boolean,false);
 org uuid:=private.settings_public_slug(r->>'slug');
 center uuid:=(r->>'center_id')::uuid;
 page_context jsonb:=case when context_only or coalesce((r->>'include_details')::boolean,false)
  then private.public_program_page_context(r) else '{}'::jsonb end;
 empty_profiles constant jsonb:='{"organization_profile":null,"center_profile":null}';
begin
 if not context_only then
  page_context:=page_context||jsonb_build_object('regional_defaults',private.organization_public_regional_context(org));
 end if;
 if org is null then
  -- Keep address admission for rows and submissions separate from closed-page identity.
  return page_context||case when context_only then '{}'::jsonb else empty_profiles end
   ||coalesce(private.closed_public_page_profiles(r->>'slug',center),'{}'::jsonb);
 end if;
 if page_context->>'publication_state'='unavailable' then
  return page_context||case when context_only then '{}'::jsonb else empty_profiles end;
 end if;
 if center is not null and not private.center_accessible(org,center) then
  return page_context||empty_profiles;
 end if;
 return page_context||jsonb_build_object(
  'organization_profile',private.settings_public_profile(org)
   || case when include_disciplines then jsonb_build_object('disciplines',private.disciplines_public(org,null)) else '{}'::jsonb end,
  'center_profile',case when center is not null then private.settings_public_profile(org,center)
   || case when include_disciplines then jsonb_build_object('disciplines',private.disciplines_public(org,center)) else '{}'::jsonb end end
 );
end;
$$;

commit;
