CREATE OR REPLACE FUNCTION private.domain_preparations_available(org uuid, center uuid, person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare doc private.frontend_settings;scope text;field text;value jsonb;source jsonb;availability jsonb:='[]';packages jsonb:='[]';
begin
 if center is null or not private.is_manager(org,person,center) or not private.center_accessible(org,center) then return (jsonb_build_object('availability',availability,'packages',packages,'package_currency_suggestion','TRY')||(jsonb_build_object('agreements',private.agreement_preparations_available(org,center,person))||jsonb_build_object('permissions',private.permission_preparations_available(org,center,person))));end if;
 foreach scope in array array['center','organization'] loop
  select * into doc from private.frontend_settings where scope_key=case scope when 'center' then 'center:'||org||':'||center else 'organization:'||org end;
  foreach field in array array['availability_templates','package_templates'] loop
   for value in select * from jsonb_array_elements(coalesce(doc.values->field,'[]')) loop
    begin perform private.domain_preparation_validate(case field when 'availability_templates' then 'availability' else 'package' end,value,org);exception when SQLSTATE 'P0001' then continue;end;
    source:=jsonb_build_object('scope',scope,'key',value->>'key','version',doc.version)||case when scope='center' then jsonb_build_object('center_id',center) else '{}'::jsonb end;
    if field='availability_templates' then availability:=availability||jsonb_build_array(jsonb_build_object('source',source,'template',value));else packages:=packages||jsonb_build_array(jsonb_build_object('source',source,'template',value));end if;
   end loop;
  end loop;
 end loop;return (jsonb_build_object('availability',availability,'packages',packages,'package_currency_suggestion','TRY')||(jsonb_build_object('agreements',private.agreement_preparations_available(org,center,person))||jsonb_build_object('permissions',private.permission_preparations_available(org,center,person))));
end$function$;
