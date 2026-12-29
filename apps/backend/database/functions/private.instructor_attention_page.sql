CREATE OR REPLACE FUNCTION private.instructor_attention_page(r jsonb, org uuid, center uuid, person uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare k jsonb:=r#>'{selector,key}';lim int:=coalesce((r#>>'{page,limit}')::int,50);cur jsonb;last_at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();items jsonb;token text;
 h text:=md5(jsonb_build_object('account',account,'request',r-'request_id'-'page')::text);
begin
 if center is null or not private.center_grant(org,person,center,'schedule.manage') then perform private.fail('FORBIDDEN');end if;
 if not private.center_accessible(org,center) then perform private.fail('NOT_FOUND');end if;
 perform private.require_feature(org,'F13');
 if r#>>'{selector,operation}' is distinct from 'session_assignment_set_v1' or lim<1 or lim>200 or coalesce(r#>>'{page,sort}','starts_at_asc')<>'starts_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 if k?'person_id' or k?'agreement_id' or (k?'duty' and k->>'duty'<>'instructor') then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 if r->'entity' is not null and r->'entity'<>'null'::jsonb and r#>>'{entity,type}'<>'sessions' then perform private.fail('NOT_FOUND');end if;
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if cur->>'scope' is distinct from h or last_at is null or last_id is null or asof is null or not isfinite(last_at) or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 with page as(
  select s.* from core.sessions s where s.org_id=org and s.center_id=center and s.created_at<=asof and private.session_needs_instructor(org,s.id)
   and private.starter_session_allowed(org,s.id,false) and (k->>'session_id' is null or s.id=(k->>'session_id')::uuid)
   and (r#>>'{entity,id}' is null or s.id=(r#>>'{entity,id}')::uuid) and (cur is null or (s.starts_at,s.id)>(last_at,last_id))
  order by s.starts_at,s.id limit lim+1
 ) select coalesce(jsonb_agg(jsonb_build_object('operation','session_assignment_set_v1','entity',jsonb_build_object('type','sessions','id',id),'exists',true,'state',state,
  'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','sessions','id',id),'version',version)),'as_of',asof,'management_attention','instructor_required',
  'current',jsonb_build_object('operation','session_assignment_set_v1','values',jsonb_build_object('session_id',id,'duty','instructor')),
  'session_detail',private.schedule_session_view(org,id,private.is_manager(org,person,center))||jsonb_build_object('management_attention','instructor_required'),'_at',starts_at) order by starts_at,id),'[]'::jsonb) into items from page;
 if jsonb_array_length(items)>lim then
  items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',(items->-1)#>'{entity,id}','as_of',asof)::text,'utf8'),'hex');
 end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality a(x,n);
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',asof);
end$function$;
