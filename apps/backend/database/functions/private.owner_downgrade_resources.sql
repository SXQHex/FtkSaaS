CREATE OR REPLACE FUNCTION private.owner_downgrade_resources(r jsonb, org uuid, actor uuid, item jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare k jsonb:=r#>'{selector,key}';family text:=r#>>'{selector,resources}';number text:=r#>>'{selector,subscriber_number}';center uuid:=(k->>'kept_center_id')::uuid;items jsonb;result jsonb;at timestamptz:=clock_timestamp();
begin
 if actor is distinct from (select owner_person_id from core.organizations where id=org) then perform private.fail('FORBIDDEN');end if;
 if k->>'expected_version' is null then perform private.fail('VALIDATION_FAILED');end if;
 if family not in ('rooms','disciplines','instructors','students') or (number is not null and family<>'students') then perform private.fail('VALIDATION_FAILED');end if;
 if not exists(select 1 from jsonb_array_elements(private.subscription_downgrade_options(org,actor)) x where x->>'plan'='starter' and x#>>'{target,id}'=k->>'target_plan_id') then perform private.fail('NOT_FOUND');end if;
 if center is null or not exists(select 1 from core.centers c where c.org_id=org and c.id=center and c.state='active') then perform private.fail('NOT_FOUND');end if;
 if r->>'center_id' is not null and (r->>'center_id')::uuid<>center then perform private.fail('NOT_FOUND');end if;
 if k->>'expected_version' is not null and (k->>'expected_version')::bigint<>(item#>>'{versions,0,version}')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 select coalesce(jsonb_agg((item-'as_of')||jsonb_build_object('retained_resource',x) order by n),'[]'::jsonb) into items
  from jsonb_array_elements(private.downgrade_resource_rows(org,center,family,number)) with ordinality v(x,n);
 if family in ('rooms','disciplines','instructors') and jsonb_array_length(items)=1 then
  item:=jsonb_build_object('suggested_resource_id',items#>'{0,retained_resource,id}');
 else item:='{}'::jsonb;end if;
 result:=private.p06_page(items,r->'page',md5(jsonb_build_object('actor',actor,'request',r-'page'-'request_id')::text),at);
 select coalesce(jsonb_agg(x||jsonb_build_object('as_of',at) order by n),'[]'::jsonb) into items from jsonb_array_elements(result->'items') with ordinality v(x,n);
 return jsonb_set(result,'{items}',items)||item;
end$function$;
