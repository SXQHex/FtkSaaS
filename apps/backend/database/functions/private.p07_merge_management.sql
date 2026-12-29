CREATE OR REPLACE FUNCTION private.p07_merge_management(r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare op text:=r->>'operation';k jsonb:=r#>'{selector,key}';ctx jsonb;payload jsonb;pv core.previews;source uuid;target uuid;c uuid;data jsonb;vals jsonb;versions jsonb;at timestamptz:=clock_timestamp();
begin
 if r#>>'{selector,operation}' is distinct from op then perform private.fail('VALIDATION_FAILED');end if;
 if op='person_merge_preview_v1' and k->>'directory'='center' then return private.merge_review_directory(r,org,center,actor,account);
 elsif op='person_merge_preview_v1' then
  ctx:=private.p07_merge_access(op,k,org,center,actor,account);source:=(ctx->>'source_id')::uuid;target:=(ctx->>'target_id')::uuid;vals:=k;
 elsif op='person_merge_approve_v1' then return private.merge_approval_discovery(r,org,center,actor,account);
 else perform private.fail('FORBIDDEN');end if;
 if r?'entity' and r->'entity'<>'null'::jsonb and r->'entity' is distinct from jsonb_build_object('type','people','id',target) then perform private.fail('NOT_FOUND');end if;
 select jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','people','id',p.id),'version',p.version) order by p.id) into versions from core.people p where p.org_id=org and p.id in (source,target);
 data:=jsonb_build_object('operation',op,'entity',jsonb_build_object('type','people','id',target),'exists',true,'state',(select state from core.people where org_id=org and id=target),'versions',versions,'as_of',at,'current',jsonb_build_object('operation',op,'values',vals));
 return jsonb_build_object('data',jsonb_build_object('items',jsonb_build_array(data),'next_cursor',null,'as_of',at),'primary_id',target,'subject','people');
end$function$;
