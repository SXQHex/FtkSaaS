CREATE OR REPLACE FUNCTION private.crm_application_page(r jsonb, org uuid, c uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare k jsonb:=r#>'{selector,key}';lim int:=coalesce((r#>>'{page,limit}')::int,50);cur jsonb;last_at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();items jsonb;token text;
 h text:=md5(jsonb_build_object('actor',actor,'request',r-'request_id'-'page')::text);
begin
 if r#>>'{selector,operation}' is distinct from 'public_application_review_v1' or lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 perform private.crm_application_access(r||k,org,c,actor);
 perform private.require_feature(org,'F21');perform private.require_feature(org,'F25');
 if r#>>'{page,cursor}' is not null then
  begin cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'id' is null or cur->>'as_of' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if not isfinite(last_at) or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 select coalesce(jsonb_agg(x.item order by x.at,x.id),'[]'::jsonb) into items from (
  select a.id,a.created_at at,jsonb_build_object('operation','public_application_review_v1','entity',jsonb_build_object('type','public_applications','id',a.id),'exists',true,'state',a.state,
  'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','public_applications','id',a.id),'version',a.version)),
  'as_of',asof,'current',jsonb_build_object('operation','public_application_review_v1','values',
   jsonb_build_object('application_id',a.id,'person_id',a.person_id,'contact',a.target_contact,'received_at',a.created_at)||
   case when a.publication_id is not null then jsonb_build_object('publication_id',a.publication_id) else
    jsonb_build_object('center_id',a.center_id,'source',a.source_snapshot,'routing_history',a.routing_history)||case when a.intake_format='phone' then jsonb_build_object('intake',a.intake) when coalesce((k->>'include_contact_intake')::boolean,false) then jsonb_build_object('contact_intake',a.intake) else '{}'::jsonb end||case when a.crm_form_id is not null then jsonb_build_object('form_id',a.crm_form_id) else '{}'::jsonb end||private.crm_phone_matches(org,c,actor,a.intake->>'phone') end),'_at',a.created_at) item
  from core.public_applications a where a.org_id=org and (c is null or a.center_id=c) and (a.center_id is null or private.center_accessible(org,a.center_id))
   and (private.current_plan_name(org)<>'starter' or a.publication_id is not null)
   and (k->>'application_id' is null or a.id=(k->>'application_id')::uuid) and (k->>'person_id' is null or a.person_id=(k->>'person_id')::uuid)
   and (not k?'states' or k->'states' ? a.state)
   and a.created_at<=asof and (cur is null or (a.created_at,a.id)>(last_at,last_id)) order by a.created_at,a.id limit lim+1
 ) x;
 if jsonb_array_length(items)>lim then items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',(items->-1)#>'{entity,id}','as_of',asof)::text,'utf8'),'hex');end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]') into items from jsonb_array_elements(items) with ordinality z(x,n);
 return jsonb_build_object('data',jsonb_build_object('items',items,'next_cursor',token,'as_of',asof),'primary_id',coalesce(c,org),'subject',case when c is null then 'organizations' else 'centers' end);
end$function$;
