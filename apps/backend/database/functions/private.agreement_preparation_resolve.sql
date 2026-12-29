CREATE OR REPLACE FUNCTION private.agreement_preparation_resolve(r jsonb, org uuid, center uuid, person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare doc private.frontend_settings;value jsonb;
begin
 -- The existing earnings.manage writer requires the live center manager;
 -- organization template ownership never grants center publication authority.
 perform private.domain_preparation_access(r,org,center,person);
 perform private.require_feature(org,'F20');
 select * into doc from private.frontend_settings where scope_key=case r#>>'{source,scope}' when 'organization' then 'organization:'||org when 'center' then 'center:'||org||':'||center end;
 if coalesce(doc.version,0) is distinct from (r#>>'{source,version}')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 value:=private.settings_template_value(doc.scope_key,'agreement_templates',r#>>'{source,key}',true);
 if value is null then perform private.fail('NOT_FOUND');end if;
 perform private.agreement_preparation_validate(value,org);
 if not exists(select 1 from core.center_disciplines d where d.org_id=org and d.center_id=center and d.discipline_id=(value->>'discipline_id')::uuid and d.state='active') then perform private.fail('NOT_FOUND');end if;
 return jsonb_build_object('kind','agreement','source',r->'source','agreement_request',jsonb_build_object('discipline_id',value->'discipline_id','format',value->'format','terms',value->'terms'));
end$function$;
