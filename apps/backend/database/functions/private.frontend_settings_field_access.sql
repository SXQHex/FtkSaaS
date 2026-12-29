CREATE OR REPLACE FUNCTION private.frontend_settings_field_access(scope text, keys jsonb, org uuid, person uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare key text;field jsonb;
begin
 if scope='center' and keys ? 'sharing_restrictions' and not coalesce((select (values->>'allow_center_sharing_restrictions')::boolean from private.frontend_settings where scope_key='organization:'||org),false) then perform private.fail('FORBIDDEN');end if;

 for key in select jsonb_array_elements_text(keys) loop
  if key='public_page' then perform private.require_feature(org,'F25');end if;
 if key='public_application_form' then
  if private.current_plan_name(org) not in ('pro','business') then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
  perform private.require_feature(org,'F21');perform private.require_feature(org,'F25');perform private.require_feature(org,'F30');end if;
 if key='application_form_rules' then perform private.require_feature(org,'F21');perform private.require_feature(org,'F25');end if;
  select f into field from jsonb_array_elements(private.frontend_settings_fields()) f where f->>'scope'=$1 and f->>'key'=key;
  if not found then perform private.fail('VALIDATION_FAILED');end if;
  if key in ('lesson_reminders_enabled','lesson_reminder_hours','package_reminders_enabled','package_reminder_days','payment_reminders_enabled','payment_reminder_days','reminder_center_overrides_enabled') and scope in ('organization','center','member') then
   perform private.require_feature(org,'F27');
   if private.current_plan_name(org) not in ('pro','business') then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
   if scope='center' and (private.current_plan_name(org)<>'business' or not coalesce((select (values->>'reminder_center_overrides_enabled')::bool from private.frontend_settings where scope_key='organization:'||org),false)) then perform private.fail('FORBIDDEN');end if;
  end if;
  if key in ('program_templates','event_templates','collection_templates','crm_templates','automation_templates') and not private.pro_preparation_licensed(org,split_part(key,'_',1)) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
  if key in ('crm_pipeline','crm_local_tags') then
   perform private.crm_pipeline_feature(org);
   if key='crm_local_tags' and not coalesce((private.crm_pipeline_catalog(org)->>'allow_center_tags')::boolean,false) then perform private.fail('FORBIDDEN');end if;
  end if;
  if key='permission_templates' then perform private.require_feature(org,'F05');end if;
  if key='agreement_templates' then perform private.require_feature(org,'F20');end if;
  if scope='organization' and key like 'billing_%' and not exists(select 1 from core.organizations where id=org and owner_person_id=person) then perform private.fail('FORBIDDEN');end if;
  if field#>>'{schema,type}'='null' then perform private.fail('SERVICE_UNAVAILABLE');end if;
 end loop;
end$function$;
