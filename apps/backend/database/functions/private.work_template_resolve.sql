CREATE OR REPLACE FUNCTION private.work_template_resolve(r jsonb, org uuid, account uuid, person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare source jsonb:=r->'template';skey text;doc private.frontend_settings;value jsonb;c uuid:=(r->>'center_id')::uuid;request jsonb;
begin
 if source->>'scope'='member' then skey:='member:'||org||':'||account;
 elsif source->>'scope'='organization' then skey:='organization:'||org;
 elsif source->>'scope'='center' then
  if c is not null and c is distinct from (source->>'center_id')::uuid then perform private.fail('NOT_FOUND');end if;
  c:=(source->>'center_id')::uuid;perform private.assert_center(org,c);skey:='center:'||org||':'||c;source:=jsonb_set(source,'{center_id}',to_jsonb(c));
 else perform private.fail('VALIDATION_FAILED');end if;
 select * into doc from private.frontend_settings where scope_key=skey;
 value:=private.settings_template_value(doc.scope_key,case r->>'kind' when 'report' then 'report_templates' when 'import' then 'import_templates' end,source->>'key',true);
 if value is null then perform private.fail('NOT_FOUND');end if;
 request:=private.work_template_request(r->>'kind',value,coalesce(r->'overrides','{}'),org,c,person);
 -- Authorize the actual prepared scope before exposing its version/state.
 if doc.version is distinct from (source->>'version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 return jsonb_build_object('kind',r->>'kind','source',source,'request',request);
end$function$;
