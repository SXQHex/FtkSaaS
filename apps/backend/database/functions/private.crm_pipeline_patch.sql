CREATE OR REPLACE FUNCTION private.crm_pipeline_patch(r jsonb, patch jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare org uuid:=(r->>'org_id')::uuid;center uuid:=(r->>'center_id')::uuid;config jsonb;tags jsonb;
begin
 if not(patch ?| array['crm_pipeline','crm_local_tags']) then return;end if;
 perform private.crm_pipeline_feature(org);
 config:=coalesce(patch->'crm_pipeline',private.crm_pipeline_catalog(org));
 tags:=coalesce(patch->'crm_local_tags','[]');
 if patch?'crm_pipeline' then
  if r->>'scope'<>'organization' or not private.frontend_setting_valid(config,private.crm_pipeline_schema('CrmPipelineConfiguration')) then perform private.fail('VALIDATION_FAILED');end if;
  if exists(select 1 from jsonb_array_elements(config->'stages') x group by x->>'key' having count(*)>1)
   or exists(select 1 from jsonb_array_elements(config->'tags') x group by x->>'key' having count(*)>1)
   or exists(select 1 from jsonb_array_elements(config->'stages') x where btrim(x->>'name')='')
   or exists(select 1 from jsonb_array_elements(config->'tags') x where btrim(x->>'name')='')
   or exists(select 1 from private.frontend_settings f where f.scope='center' and f.scope_org_id=org and jsonb_array_length(coalesce(f.values->'crm_local_tags','[]'))+jsonb_array_length(config->'tags')>100)
   or (select count(*) from jsonb_array_elements(config->'stages') x where x->>'kind'='won')<>1
   or (select count(*) from jsonb_array_elements(config->'stages') x where x->>'kind'='lost')<>1
   or not exists(select 1 from jsonb_array_elements(config->'stages') x where x->>'kind'='open') then perform private.fail('VALIDATION_FAILED');end if;
  -- Live records must be explicitly remapped before removing their stage/tag or
  -- changing its semantic kind. Immutable audit and converted history remain.
  if exists(select 1 from core.leads l where l.org_id=org and l.state='open' and l.pipeline is not null and
   (not exists(select 1 from jsonb_array_elements(config->'stages') s where s->>'key'=l.pipeline_stage_key and s->>'kind'=l.pipeline#>>'{stage,kind}')
    or exists(select 1 from private.lead_tags t where t.lead_id=l.id and
     not exists(select 1 from jsonb_array_elements(config->'tags') x where x->>'key'=t.tag_key) and
     not ((config->>'allow_center_tags')::boolean and exists(select 1 from private.frontend_settings f,jsonb_array_elements(coalesce(f.values->'crm_local_tags','[]')) x where f.scope_key='center:'||org||':'||l.center_id and x->>'key'=t.tag_key))))) then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if exists(select 1 from private.frontend_settings f,jsonb_array_elements(coalesce(f.values->'crm_local_tags','[]')) t
   where f.scope='center' and f.scope_org_id=org and exists(select 1 from jsonb_array_elements(config->'tags') x where x->>'key'=t->>'key')) then perform private.fail('VALIDATION_FAILED');end if;
 end if;
 if patch?'crm_local_tags' then
  if r->>'scope'<>'center' or not coalesce((config->>'allow_center_tags')::boolean,false) then perform private.fail('FORBIDDEN');end if;
  if not private.frontend_setting_valid(tags,(select f->'schema' from jsonb_array_elements(private.frontend_settings_fields()) f where f->>'scope'='center' and f->>'key'='crm_local_tags'))
   or jsonb_array_length(config->'tags')+jsonb_array_length(tags)>100
   or exists(select 1 from jsonb_array_elements(tags) x group by x->>'key' having count(*)>1)
   or exists(select 1 from jsonb_array_elements(tags) x where btrim(x->>'name')='' or exists(select 1 from jsonb_array_elements(config->'tags') y where y->>'key'=x->>'key')) then perform private.fail('VALIDATION_FAILED');end if;
  if exists(select 1 from core.leads l join private.lead_tags t on t.lead_id=l.id where l.org_id=org and l.center_id=center and l.state='open'
   and not exists(select 1 from jsonb_array_elements(config->'tags'||tags) x where x->>'key'=t.tag_key)) then perform private.fail('INVALID_STATE_TRANSITION');end if;
 end if;
end$function$;
