CREATE OR REPLACE FUNCTION private.pro_preparation_resolve(r jsonb, org uuid, center uuid, person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare doc private.frontend_settings;value jsonb;kind text:=r->>'kind';
begin
 perform private.domain_preparation_access(r,org,center,person);
 select * into doc from private.frontend_settings where scope_key=case r#>>'{source,scope}' when 'organization' then 'organization:'||org when 'center' then 'center:'||org||':'||center end;
 if coalesce(doc.version,0) is distinct from (r#>>'{source,version}')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 value:=private.settings_template_value(doc.scope_key,(kind||'_templates'),r#>>'{source,key}',true);
 if value is null then perform private.fail('NOT_FOUND');end if;
 perform private.pro_preparation_validate(kind,value,org,center);
 return jsonb_build_object('kind',kind,'source',r->'source','defaults',value->'defaults');
end$function$;
