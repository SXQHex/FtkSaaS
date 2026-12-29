CREATE OR REPLACE FUNCTION private.frontend_setting_valid(v jsonb, s jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare item jsonb;kind text:=s->>'type';txt text:=v#>>'{}';field record;needed text;
begin
 if s->>'$ref'='#/$defs/PayTerms' then return private.frontend_setting_valid(v,private.agreement_pay_terms_schema());end if;
 if s->>'$ref'='#/$defs/PermissionPreparationTemplate' then return private.frontend_setting_valid(v,private.permission_preparation_schema());end if;
 if s->>'$ref'='#/$defs/OrganizationRegionalDefaults' then return private.frontend_setting_valid(v,private.organization_regional_schema());end if;
 if s->>'$ref'='#/$defs/OrganizationSecurityPolicy' then return private.frontend_setting_valid(v,private.organization_security_schema());end if;
 if s->>'$ref' in ('#/$defs/CrmPipelineConfiguration','#/$defs/CrmPipelineStage','#/$defs/CrmTag','#/$defs/CrmLossReason','#/$defs/LeadPipelineInput') then return private.frontend_setting_valid(v,private.crm_pipeline_schema(split_part(s->>'$ref','/',3)));end if;
 if s->>'$ref'='#/$defs/SharingNotice' then return private.sharing_notice_valid(v);end if;
 if s->>'$ref'='#/$defs/SharingField' then return jsonb_typeof(v)='string' and v#>>'{}' in ('profile_visible','photo_visible','email_visible','phone_visible');end if;
 if s->>'$ref'='#/$defs/FtkUuid' then return jsonb_typeof(v)='string' and txt~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';end if;
 if s?'anyOf' then for item in select * from jsonb_array_elements(s->'anyOf') loop if private.frontend_setting_valid(v,item) then return true;end if;end loop;return false;end if;
 if kind='null' then return v='null';end if;
 if kind='integer' then if jsonb_typeof(v)<>'number' or txt::numeric<>trunc(txt::numeric) then return false;end if;
 elsif jsonb_typeof(v) is distinct from kind then return false;end if;
 if s?'enum' and not s->'enum' @> jsonb_build_array(v) then return false;end if;
 if kind='string' then
  if s?'maxLength' and length(txt)>(s->>'maxLength')::int or s?'minLength' and length(txt)<(s->>'minLength')::int then return false;end if;
  if s?'pattern' and txt!~(s->>'pattern') then return false;end if;
  if s->>'format'='email' and txt!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then return false;end if;
 elsif kind in ('integer','number') then
  if s?'minimum' and txt::numeric<(s->>'minimum')::numeric or s?'maximum' and txt::numeric>(s->>'maximum')::numeric then return false;end if;
 elsif kind='array' then
  if jsonb_array_length(v)>coalesce((s->>'maxItems')::int,100) or jsonb_array_length(v)<coalesce((s->>'minItems')::int,0) then return false;end if;
  if s->>'uniqueItems'='true' and (select count(*)<>count(distinct x) from jsonb_array_elements(v) x) then return false;end if;
  for item in select * from jsonb_array_elements(v) loop if not private.frontend_setting_valid(item,s->'items') then return false;end if;end loop;
 elsif kind='object' then
  for needed in select jsonb_array_elements_text(coalesce(s->'required','[]')) loop if not v?needed then return false;end if;end loop;
  for field in select * from jsonb_each(v) loop
   if not (s->'properties')?field.key then if s->>'additionalProperties'='false' then return false;end if;
   elsif not private.frontend_setting_valid(field.value,s#>array['properties',field.key]) then return false;end if;
  end loop;
 end if;
 return true;
end$function$;
