CREATE OR REPLACE FUNCTION private.domain_preparation_resolve(r jsonb, org uuid, center uuid, person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare doc private.frontend_settings;value jsonb;field text:=case r->>'kind' when 'availability' then 'availability_templates' when 'package' then 'package_templates' end;terms jsonb;rule jsonb;
begin
 if r->>'kind' in ('program','event','collection','crm','automation') then return private.pro_preparation_resolve(r,org,center,person);end if;
 if r->>'kind'='permission' then return private.permission_preparation_resolve(r,org,center,person);end if;
 if r->>'kind'='agreement' then return private.agreement_preparation_resolve(r,org,center,person);end if;
 perform private.domain_preparation_access(r,org,center,person);
 select * into doc from private.frontend_settings where scope_key=case r#>>'{source,scope}' when 'organization' then 'organization:'||org when 'center' then 'center:'||org||':'||center end;
 if coalesce(doc.version,0) is distinct from (r#>>'{source,version}')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 value:=private.settings_template_value(doc.scope_key,field,r#>>'{source,key}',false);if value is null then perform private.fail('NOT_FOUND');end if;
 perform private.domain_preparation_validate(r->>'kind',value,org);
 if r->>'kind'='availability' then
  perform private.assert_resource(org,center,r#>>'{resource,kind}',(r#>>'{resource,id}')::uuid);rule:=value->'rules'->(r->>'rule_index')::int;if rule is null then perform private.fail('NOT_FOUND');end if;
  return jsonb_build_object('kind','availability','source',r->'source','request',jsonb_build_object('resource',r->'resource','rule',rule));
 end if;
 terms:=(value->'terms')||jsonb_build_object('scopes',jsonb_build_array(jsonb_build_object('scope_kind','center_discipline','center_id',center,'discipline_id',value->'discipline_id','usage_targets',jsonb_build_array('lesson'))));
 if not exists(select 1 from core.center_disciplines d where d.org_id=org and d.center_id=center and d.discipline_id=(value->>'discipline_id')::uuid and d.state='active') then perform private.fail('NOT_FOUND');end if;
 perform private.starter_request_guard('product_publish_v1',jsonb_build_object('center_id',center,'terms',terms),org);
 return jsonb_build_object('kind','package','source',r->'source','product_request',jsonb_build_object('terms',terms),'sale_dates',jsonb_build_object('start_date',value->'start_date','end_date',value->'end_date'));
end$function$;
