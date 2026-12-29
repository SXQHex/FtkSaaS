CREATE OR REPLACE FUNCTION private.frontend_settings_patch(r jsonb, patch jsonb, person uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare item record;field jsonb;scope text:=r->>'scope';org uuid:=(r->>'org_id')::uuid;selected_id text;
begin perform private.sharing_notice_patch(r,patch);
 if jsonb_typeof(patch)<>'object' or patch='{}' then perform private.fail('VALIDATION_FAILED');end if;
 perform private.frontend_settings_field_access(scope,(select jsonb_agg(k) from jsonb_object_keys(patch) k),org,person);
 perform private.work_template_patch(r,patch,person);
 if patch?'public_hours' and exists(select 1 from jsonb_array_elements(patch->'public_hours') h where h->>'local_start'=h->>'local_end' or not exists(select 1 from pg_timezone_names z where z.name=h->>'timezone')) then perform private.fail('VALIDATION_FAILED');end if;
 perform private.organization_security_patch(r,patch); perform private.domain_preparation_patch(r,patch);perform private.agreement_preparation_patch(r,patch);perform private.permission_preparation_patch(r,patch);perform private.pro_preparation_patch(r,patch);perform private.center_work_calendar_patch(r,patch);perform private.crm_form_rules_patch(r,patch);perform private.public_form_binding_validate(r,patch,person);perform private.crm_pipeline_patch(r,patch);
 if patch?'regional_defaults' and not exists(select 1 from pg_timezone_names where name=patch#>>'{regional_defaults,new_center_timezone}') then perform private.fail('VALIDATION_FAILED');end if;
 for item in select * from jsonb_each(patch) loop
  select f into field from jsonb_array_elements(private.frontend_settings_fields()) f where f->>'scope'=scope and f->>'key'=item.key;
  if not found or not private.frontend_setting_valid(item.value,field->'schema') then perform private.fail('VALIDATION_FAILED');end if;
  if scope='user' and item.key='timezone_name' and item.value<>'null' and not exists(select 1 from pg_timezone_names where name=item.value#>>'{}') then perform private.fail('VALIDATION_FAILED');end if;
  if scope='member' and item.key in ('interest_center_ids','interest_discipline_ids') then
   for selected_id in select jsonb_array_elements_text(item.value) loop
    if item.key='interest_center_ids' and not exists(select 1 from core.centers where org_id=org and id=selected_id::uuid and state='active') then perform private.fail('NOT_FOUND');end if;
    if item.key='interest_discipline_ids' and not exists(select 1 from core.disciplines where org_id=org and id=selected_id::uuid and state='active') then perform private.fail('NOT_FOUND');end if;
   end loop;
  end if;
 end loop;
end$function$;
