CREATE OR REPLACE FUNCTION private.instructor_management_page(r jsonb, org uuid, center uuid, person uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare k jsonb:=r#>'{selector,key}';lim int:=coalesce((r#>>'{page,limit}')::int,50);
 cur jsonb;last_at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();items jsonb;token text;
 h text:=md5(jsonb_build_object('account',account,'request',r-'request_id'-'page')::text);
begin
 if center is null or not private.is_manager(org,person,center) then perform private.fail('FORBIDDEN');end if;
 if not private.center_accessible(org,center) then perform private.fail('NOT_FOUND');end if;
 if r#>>'{selector,operation}' is distinct from 'role_assign_v1' or (k#>>'{scope,center_id}')::uuid is distinct from center
  or lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 perform private.require_feature(org,'F04');
 if k->>'role' is distinct from 'instructor' then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 if r->'entity' is not null and r->'entity'<>'null'::jsonb and r#>>'{entity,type}'<>'role_assignments' then perform private.fail('NOT_FOUND');end if;
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if cur->>'scope' is distinct from h or last_at is null or last_id is null or asof is null
    or not isfinite(last_at) or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 with page as(
  select a.* from core.role_assignments a
  where a.org_id=org and a.scope_center_id=center and a.role='instructor'
   and (k->>'person_id' is null or a.person_id=(k->>'person_id')::uuid)
   and (r#>>'{entity,id}' is null or a.id=(r#>>'{entity,id}')::uuid)
   and a.created_at<=asof and (cur is null or (a.created_at,a.id)>(last_at,last_id))
  order by a.created_at,a.id limit lim+1
 )
 select coalesce(jsonb_agg(jsonb_build_object('operation','role_assign_v1','entity',jsonb_build_object('type','role_assignments','id',id),'exists',true,'state',state,'account_access_granted',private.role_account_access_granted(org,id),
  'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','role_assignments','id',id),'version',version)),
  'as_of',asof,'current',jsonb_build_object('operation','role_assign_v1','values',jsonb_build_object('person_id',person_id,'role','instructor','scope',jsonb_build_object('center_id',center))),
  '_at',created_at) order by created_at,id),'[]'::jsonb) into items from page;
 if jsonb_array_length(items)>lim then
  items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',(items->-1)#>'{entity,id}','as_of',asof)::text,'utf8'),'hex');
 end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality a(x,n);
 if k->'include_person'='true'::jsonb then items:=private.instructor_page_people(org,center,person,items);end if;
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',asof);
end$function$;
