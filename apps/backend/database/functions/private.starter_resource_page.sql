CREATE OR REPLACE FUNCTION private.starter_resource_page(r jsonb, org uuid, center uuid, person uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare scoped_resources jsonb; op text:=r->>'operation';k jsonb:=r#>'{selector,key}';lim int:=coalesce((r#>>'{page,limit}')::int,50);
 cur jsonb;last_at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();items jsonb;token text;item jsonb;
 relation core.center_disciplines;center_version bigint;
 h text:=md5(jsonb_build_object('account',account,'request',r-'request_id'-'page')::text);
begin
 if center is null or not private.is_manager(org,person,center) and not
  (op='availability_exception_save_v1' and private.own_instructor_resource(org,center,person,k->'resource')) then perform private.fail('FORBIDDEN');end if;
 if not private.center_accessible(org,center) then perform private.fail('NOT_FOUND');end if;
 if op not in ('center_discipline_set_v1','availability_exception_save_v1') or r#>>'{selector,operation}' is distinct from op
  or lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 perform private.require_feature(org,case when op='center_discipline_set_v1' then 'F01' else 'F02' end);
 perform private.starter_request_guard(op,k||jsonb_build_object('center_id',center),org);
 if op='center_discipline_set_v1' then
  if r#>>'{page,cursor}' is not null then perform private.fail('VALIDATION_FAILED');end if;
  if not exists(select 1 from core.disciplines d where d.org_id=org and d.id=(k->>'discipline_id')::uuid) then perform private.fail('NOT_FOUND');end if;
  select * into relation from core.center_disciplines d where d.org_id=org and d.center_id=center and d.discipline_id=(k->>'discipline_id')::uuid;
  if r->'entity' is not null and r->'entity'<>'null'::jsonb and (relation.id is null or r->'entity'<>jsonb_build_object('type','center_disciplines','id',relation.id)) then perform private.fail('NOT_FOUND');end if;
  item:=jsonb_build_object('operation',op,'entity',case when relation.id is null then null else jsonb_build_object('type','center_disciplines','id',relation.id) end,
   'exists',relation.id is not null,'state',relation.state,'as_of',asof,
   'versions',case when relation.id is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','center_disciplines','id',relation.id),'version',relation.version)) end,
   'current',jsonb_build_object('operation',op,'values',jsonb_build_object('discipline_id',k->'discipline_id')||case when relation.id is null then '{}'::jsonb else jsonb_build_object('state',relation.state) end));
  if coalesce((k->>'include_deactivation_effects')::boolean,false) then item:=jsonb_set(item,'{current,values}',item#>'{current,values}'||jsonb_build_object('deactivation_effects',private.discipline_deactivation_effects(org,(k->>'discipline_id')::uuid,center)));end if;
  return jsonb_build_object('items',jsonb_build_array(item),'next_cursor',null,'as_of',asof);
 end if;
 scoped_resources:=private.management_read_resources(org,center,r->>'operation',k);
 select c.version into center_version from core.centers c where c.org_id=org and c.id=center;
 if k?'impact_interval' then
  if k?'resources' or r->>'entity' is not null then perform private.fail('VALIDATION_FAILED');end if;
  return private.studio_impact(org,center,person,k->'resource',k->'impact_interval',r->'page',center_version);
 end if;
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if cur->>'scope' is distinct from h or last_at is null or last_id is null or asof is null
    or not isfinite(last_at) or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 if r->'entity' is not null and r->'entity'<>'null'::jsonb and (r#>>'{entity,type}'<>'availability_exceptions' or not exists(
  select 1 from core.availability_exceptions a where a.org_id=org and a.center_id=center and exists (select 1 from jsonb_to_recordset(scoped_resources) x(kind text,id uuid) where x.kind=a.resource_kind and x.id=a.resource_id) and a.id=(r#>>'{entity,id}')::uuid)) then perform private.fail('NOT_FOUND');end if;
 with page as(
  select a.* from core.availability_exceptions a where a.org_id=org and a.center_id=center and exists (select 1 from jsonb_to_recordset(scoped_resources) x(kind text,id uuid) where x.kind=a.resource_kind and x.id=a.resource_id) and a.created_at<=asof
   and (r#>>'{entity,id}' is null or a.id=(r#>>'{entity,id}')::uuid)
   and (cur is null or (a.created_at,a.id)>(last_at,last_id)) order by a.created_at,a.id limit lim+1
 ) select coalesce(jsonb_agg(jsonb_build_object('operation',op,'entity',jsonb_build_object('type','availability_exceptions','id',id),'exists',true,'state',state,
  'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','centers','id',center),'version',center_version)),
  'as_of',asof,'current',jsonb_build_object('operation',op,'values',jsonb_build_object('exception_id',id,'resource',jsonb_build_object('kind',resource_kind,'id',resource_id),'interval',jsonb_build_object('starts_at',starts_at,'ends_at',ends_at))),
  '_at',created_at) order by created_at,id),'[]'::jsonb) into items from page;
 if jsonb_array_length(items)>lim then
  items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',(items->-1)#>'{entity,id}','as_of',asof)::text,'utf8'),'hex');
 end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality a(x,n);
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',asof,'center_version',center_version);
end$function$;
