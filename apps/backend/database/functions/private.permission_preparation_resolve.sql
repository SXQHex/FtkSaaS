CREATE OR REPLACE FUNCTION private.permission_preparation_resolve(r jsonb, org uuid, center uuid, person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare doc private.frontend_settings;value jsonb;
begin
 perform private.domain_preparation_access(r,org,center,person);
 perform private.require_feature(org,'F05');
 select * into doc from private.frontend_settings where scope_key=case r#>>'{source,scope}' when 'organization' then 'organization:'||org when 'center' then 'center:'||org||':'||center end;
 if coalesce(doc.version,0) is distinct from (r#>>'{source,version}')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 value:=private.settings_template_value(doc.scope_key,'permission_templates',r#>>'{source,key}',true);
 if value is null then perform private.fail('NOT_FOUND');end if;
 perform private.permission_preparation_validate(value,org);
 return jsonb_build_object('kind','permission','source',r->'source','permission_requests',value->'grants');
end$function$;
