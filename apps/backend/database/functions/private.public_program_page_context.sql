CREATE OR REPLACE FUNCTION private.public_program_page_context(r jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare org uuid:=private.settings_public_slug(r->>'slug');center uuid:=(r->>'center_id')::uuid;app jsonb;available boolean:=false;
begin
 if org is not null then
  app:=private.public_form_discovery(org,center);
  available:=app->>'state'='open' or private.settings_public_profile(org,center) is not null or exists(
   select 1 from core.publications p left join core.sessions s on s.org_id=p.org_id and s.id=p.session_id left join core.events e on e.org_id=p.org_id and e.id=p.event_id
   where p.org_id=org and private.publication_address_visible((select private.public_page_value(org)),p.slug,r->>'slug') and p.published and p.public_details is not null and (center is null or p.center_id=center)
   and private.access_mode(p.org_id) in ('normal','grace') and private.center_accessible(p.org_id,p.center_id)
   and (private.current_plan_name(p.org_id)='starter' or exists(select 1 from core.saas_subscriptions z join core.saas_plan_versions v on v.id=z.plan_version_id where z.org_id=p.org_id and 'F25'=any(v.features)))
   and (private.current_plan_name(p.org_id)<>'starter' or (p.event_id is null and p.session_id is not null and not private.starter_scope_required(p.org_id) and private.starter_session_allowed(p.org_id,p.session_id)))
   and ((s.id is not null and s.state='planned') or (e.id is not null and e.state='published')));
 end if;
 return jsonb_build_object('publication_state',case when available then 'available' else 'unavailable' end,'application',coalesce(app,jsonb_build_object('state','closed','form',null)));
end$function$;
