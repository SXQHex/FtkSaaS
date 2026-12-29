CREATE OR REPLACE FUNCTION private.management_read_resources(p_org uuid, p_center uuid, p_op text, p_selector jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
 resources jsonb:=p_selector->'resources';
 resource jsonb;
begin
 if p_selector?'all_resources' then
  if p_selector->'all_resources'<>'true'::jsonb or p_selector?'resource' or p_selector?'resources' or p_selector?'impact_interval' then
   perform private.fail('VALIDATION_FAILED');
  end if;
  return private.center_read_resources(p_org,p_center,p_op);
 end if;
 if resources is null then resources:=jsonb_build_array(p_selector->'resource');end if;
 if jsonb_typeof(resources) is distinct from 'array' then perform private.fail('VALIDATION_FAILED');end if;
 if jsonb_array_length(resources) not between 1 and 50 or (p_selector?'resources' and p_selector?'resource')
  or (select count(distinct (kind,id)) from jsonb_to_recordset(resources) x(kind text,id uuid))<>jsonb_array_length(resources)
 then perform private.fail('VALIDATION_FAILED');end if;
 for resource in select value from jsonb_array_elements(resources) loop
  perform private.starter_request_guard(p_op,jsonb_build_object('resource',resource,'center_id',p_center),p_org);
  if p_op='availability_exception_save_v1' and resource->>'kind'='center' then
   if (resource->>'id')::uuid is distinct from p_center then perform private.fail('NOT_FOUND');end if;
  else perform private.assert_resource(p_org,p_center,resource->>'kind',(resource->>'id')::uuid);end if;
 end loop;
 return resources;
end$function$;
