CREATE OR REPLACE FUNCTION private.p07_subscription_management(r jsonb, org uuid, actor uuid, platform boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.saas_subscriptions;c core.saas_change_requests;op text:=r->>'operation';vals jsonb:='{}';id uuid;typ text;v bigint;state text;
begin
 if r#>>'{selector,operation}' is distinct from op then perform private.fail('VALIDATION_FAILED');end if;
 if op='saas_grace_extend_v1' then if not platform then perform private.fail('FORBIDDEN');end if;
 elsif actor is distinct from (select owner_person_id from core.organizations where id=org) then perform private.fail('FORBIDDEN');end if;
 select * into s from core.saas_subscriptions where org_id=org order by created_at desc,id desc limit 1;
 id:=s.id;typ:='saas_subscriptions';v:=s.version;state:=s.state;
 if op='subscription_change_cancel_v1' then
  select * into c from core.saas_change_requests where org_id=org and id=(r#>>'{selector,key,change_id}')::uuid;if c.id is null then perform private.fail('NOT_FOUND');end if;id:=c.id;typ:='saas_change_requests';v:=c.version;state:=c.state;vals:=jsonb_build_object('change_id',id);
 elsif op='subscription_period_change_request_v1' then
  select x into vals from jsonb_array_elements(private.subscription_billing(org)->'period_change_options') x
   where x->>'id'=r#>>'{selector,key,target_plan_id}';
  if vals is null then perform private.fail('NOT_FOUND');end if;
  vals:=(vals-'id'-'period')||jsonb_build_object('target_plan_id',vals->'id','expected_version',s.version,'effective_at',s.period_end);
 elsif op='subscription_renewal_set_v1' then vals:=jsonb_build_object('renew',not s.cancel_at_period_end);
 elsif op='saas_grace_extend_v1' then
  select jsonb_strip_nulls(jsonb_build_object('until',s.grace_until))
   ||jsonb_build_object('eligible',f.floor is not null,'until_after',f.floor) into vals
   from (select private.p07_grace_extension_floor(s,clock_timestamp()) as floor) f;
 elsif op in ('subscription_upgrade_quote_v1','subscription_downgrade_request_v1') then
  if r#>>'{selector,operation}' is distinct from op then perform private.fail('VALIDATION_FAILED');end if;vals:=r#>'{selector,key}';if op='subscription_downgrade_request_v1' then vals:=vals||jsonb_build_object('expected_version',s.version);end if;
  if not exists(select 1 from core.saas_plan_versions where id=(vals->>'target_plan_id')::uuid) then perform private.fail('NOT_FOUND');end if;
 else perform private.fail('FORBIDDEN');end if;
 if id is null then perform private.fail('NOT_FOUND');end if;
 if r?'entity' and r->'entity'<>'null'::jsonb and r->'entity'<>jsonb_build_object('type',typ,'id',id) then perform private.fail('NOT_FOUND');end if;
 if op='subscription_downgrade_request_v1' and r#>>'{selector,resources}' is not null then
  return jsonb_build_object('data',private.owner_downgrade_resources(r,org,actor,jsonb_build_object('operation',op,'entity',jsonb_build_object('type',typ,'id',id),'exists',true,'state',state,'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type',typ,'id',id),'version',v)),'as_of',statement_timestamp(),'current',jsonb_build_object('operation',op,'values',vals))),'primary_id',id,'subject',typ);
 end if;
 return jsonb_build_object('data',jsonb_build_object('items',jsonb_build_array(jsonb_build_object('operation',op,'entity',jsonb_build_object('type',typ,'id',id),'exists',true,'state',state,'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type',typ,'id',id),'version',v)),'as_of',clock_timestamp(),'current',jsonb_build_object('operation',op,'values',vals))),'next_cursor',null,'as_of',clock_timestamp()),'primary_id',id,'subject',typ);
end$function$;
