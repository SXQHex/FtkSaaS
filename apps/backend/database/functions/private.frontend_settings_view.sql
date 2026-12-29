CREATE OR REPLACE FUNCTION private.frontend_settings_view(r jsonb, account uuid, person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare doc private.frontend_settings;values jsonb;ver bigint;row record;org uuid:=(r->>'org_id')::uuid;
begin
 select * into doc from private.frontend_settings where scope_key=private.frontend_settings_key(r,account,person);
 values:=private.frontend_settings_defaults(r->>'scope')||private.settings_effective_values(private.frontend_settings_key(r,account,person),doc.values);ver:=coalesce(doc.version,0);
 if r->>'scope'='center' then
  if not private.reminder_field_writable('center','lesson_reminder_hours',org) then doc.values:=doc.values-array['lesson_reminders_enabled','lesson_reminder_hours','package_reminders_enabled','package_reminder_days','payment_reminders_enabled','payment_reminder_days'];end if;
  values:=values||(select jsonb_object_agg(key,value) from jsonb_each(private.reminder_settings(org,(r->>'center_id')::uuid)) where key in ('lesson_reminders_enabled','lesson_reminder_hours','package_reminders_enabled','package_reminder_days','payment_reminders_enabled','payment_reminder_days'));
 end if;

 if r->>'scope'='member' then
  -- Existing notification API remains authoritative; a trigger advances the scoped settings version.
  for row in select purpose,enabled,version from core.notification_preferences where org_id=org and person_id=person and channel='in_app' and purpose in ('reminder','marketing') order by purpose loop
   values:=jsonb_set(values,array[case row.purpose when 'reminder' then 'in_app_reminders' else 'in_app_marketing' end],to_jsonb(row.enabled));
  end loop;
 end if;
 if r->>'scope'='user' and not private.frontend_startup_context_allowed(values->'startup_context',account) then
  values:=jsonb_set(values,'{startup_context}','null'::jsonb);
 end if;
 return jsonb_build_object('scope',r->>'scope','version',ver,'values',values,'overridden_fields',coalesce((select jsonb_agg(k order by k) from (select jsonb_object_keys(coalesce(doc.values,'{}')) k union select case n.purpose when 'reminder' then 'in_app_reminders' else 'in_app_marketing' end from core.notification_preferences n where r->>'scope'='member' and n.org_id=org and n.person_id=person and n.channel='in_app' and n.purpose in ('reminder','marketing')) s),'[]'),'as_of',clock_timestamp())||case when r->>'scope'='member' then jsonb_build_object('sharing_notices',private.sharing_notice_views(org,account),'sharing_notice_errors',private.sharing_notice_errors(org,account),
 'sharing_approved_fields',coalesce((select jsonb_agg(f order by f) from unnest(array['profile_visible','photo_visible','email_visible','phone_visible']) f
 where coalesce((values->>f)::boolean,false) and private.sharing_consent_valid(org,account,person,f)),'[]'::jsonb)) else '{}'::jsonb end||case when r->>'scope'='center' then jsonb_build_object('inherited_fields',private.settings_template_sources(private.frontend_settings_key(r,account,person))) else '{}'::jsonb end||case when r->>'scope'='center' then jsonb_build_object('program_duration_source',private.program_preparation_source(org,(r->>'center_id')::uuid),'preparation_sources',private.domain_preparation_sources(r)) else '{}'::jsonb end||case when r->>'scope'='organization' then jsonb_build_object('logo',private.settings_media_asset('organization:'||org)) else '{}'::jsonb end;
end$function$;
