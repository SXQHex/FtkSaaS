CREATE OR REPLACE FUNCTION private.availability_lifecycle(op text, r jsonb, org uuid, center uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare item record;selected_id uuid;v bigint;
begin
 if center is null or not private.is_manager(org,actor,center) and not
  (op='availability_save_v1' and private.own_instructor_resource(org,center,actor,r->'resource')) then perform private.fail('FORBIDDEN');end if;
 if r->>'reason' is null or btrim(r->>'reason')='' or length(r->>'reason')>2000 then perform private.fail('VALIDATION_FAILED');end if;
 if op='availability_exception_save_v1' and r#>>'{resource,kind}'='center' then
  if (r#>>'{resource,id}')::uuid is distinct from center then perform private.fail('NOT_FOUND');end if;
 else perform private.assert_resource(org,center,r#>>'{resource,kind}',(r#>>'{resource,id}')::uuid);end if;
 if op='availability_save_v1' and r->>'action'='retire' then
  selected_id:=(r->>'rule_id')::uuid;
  select * into item from core.availability_rules a where a.org_id=org and a.center_id=center and a.id=selected_id and a.resource_kind=r#>>'{resource,kind}' and a.resource_id=(r#>>'{resource,id}')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if item.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if item.state<>'active' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  update core.availability_rules a set state='inactive',version=a.version+1 where a.org_id=org and a.id=selected_id returning a.version into v;
  return jsonb_build_object('primary_id',selected_id,'version',v,'subject','availability_rules','audit',jsonb_build_object('before',to_jsonb(item),'state','inactive'));
 elsif op='availability_exception_save_v1' and r->>'action'='cancel' then
  -- Same lock/version aggregate as append: cancellation cannot race a closure edit.
  perform 1 from core.centers c where c.org_id=org and c.id=center for update;
  selected_id:=(r->>'exception_id')::uuid;
  select * into item from core.availability_exceptions a where a.org_id=org and a.center_id=center and a.id=selected_id and a.resource_kind=r#>>'{resource,kind}' and a.resource_id=(r#>>'{resource,id}')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if item.state<>'active' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  update core.centers c set version=c.version+1 where c.org_id=org and c.id=center and c.version=(r->>'expected_version')::bigint returning c.version into v;
  if not found then perform private.fail('VERSION_CONFLICT');end if;
  update core.availability_exceptions a set state='cancelled',version=a.version+1 where a.org_id=org and a.id=selected_id;
  return jsonb_build_object('primary_id',selected_id,'version',v,'subject','availability_exceptions','audit',jsonb_build_object('before',to_jsonb(item),'state','cancelled'));
 end if;
 perform private.fail('VALIDATION_FAILED');
end$function$;
