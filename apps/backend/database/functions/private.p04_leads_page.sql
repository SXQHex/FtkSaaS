CREATE OR REPLACE FUNCTION private.p04_leads_page(op text, r jsonb, org uuid, center uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare lim int:=coalesce((r#>>'{page,limit}')::int,50);sorting text:=coalesce(r#>>'{page,sort}','created_at_asc');
 h text:=md5(jsonb_build_object('op',op,'actor',actor,'request',r-'request_id'-'page','sort',sorting)::text);cur jsonb;asof timestamptz:=clock_timestamp();last_at timestamptz;last_id uuid;items jsonb;token text;days bigint;
begin
 if r?'stage_key' then perform private.crm_pipeline_feature(org);end if;
 if coalesce((r->>'include_pipeline_summary')::bool,false) then
  if op<>'leads_list_v1' or center is null then perform private.fail('VALIDATION_FAILED');end if;
  perform private.crm_pipeline_feature(org);
 end if;
 if coalesce((r->>'include_summary')::bool,false) and center is null then perform private.fail('VALIDATION_FAILED');end if;
 if lim<1 or lim>200 or sorting not in ('created_at_asc','created_at_desc','due_at_asc') then perform private.fail('VALIDATION_FAILED');end if;
 if r#>>'{page,cursor}' is not null then
  begin cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'id' is null or cur->>'as_of' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 select coalesce(jsonb_agg(q.data order by case when sorting<>'created_at_desc' then q.at end,case when sorting='created_at_desc' then q.at end desc,
 case when sorting<>'created_at_desc' then q.id end,case when sorting='created_at_desc' then q.id end desc),'[]'::jsonb) into items from (
 select l.id,t.at,private.p04_lead_view(l,f.due)||case when coalesce((r->>'include_details')::bool,false) then jsonb_build_object('created_at',l.created_at,'display_name',p.display_name,
  'assigned_name',(select n.display_name from core.people n where n.org_id=org and n.id=private.p07_person_root(org,l.assigned_person_id))) else '{}'::jsonb end||jsonb_build_object('_at',t.at) data from private.crm_visible_leads(r,org,center,actor,asof) l
 join core.people p on p.org_id=l.org_id and p.id=l.person_id
 cross join lateral(select min(a.due_at) due from core.crm_activities a where a.org_id=org and a.lead_id=l.id and a.completed_at is null) f
 cross join lateral(select case when sorting='due_at_asc' then coalesce(f.due,'infinity'::timestamptz) else l.created_at end at) t
 where (cur is null or (sorting<>'created_at_desc' and (t.at,l.id)>(last_at,last_id)) or (sorting='created_at_desc' and (t.at,l.id)<(last_at,last_id)))
 order by case when sorting<>'created_at_desc' then t.at end,case when sorting='created_at_desc' then t.at end desc,
 case when sorting<>'created_at_desc' then l.id end,case when sorting='created_at_desc' then l.id end desc limit lim+1) q;
 if jsonb_array_length(items)>lim then items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',items->-1->'id','as_of',asof)::text,'utf8'),'hex');end if;
 select coalesce(jsonb_agg((x-'_at')-case when coalesce((r->>'include_pipeline')::boolean,false) then '' else 'pipeline' end order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality z(x,n);
 return case when coalesce((r->>'include_pipeline_summary')::bool,false)
  then jsonb_build_object('pipeline_summary',private.crm_pipeline_summary(r,org,center,actor,asof)) else '{}'::jsonb end||
  case when coalesce((r->>'include_summary')::bool,false) then jsonb_build_object('summary',private.crm_lead_summary(r,org,center,actor,asof)) else '{}'::jsonb end||jsonb_build_object('items',items,'next_cursor',token,'as_of',asof)||case when coalesce((r->>'include_pipeline')::boolean,false) then jsonb_build_object('pipeline_catalog',private.crm_pipeline_catalog(org,center)) else '{}'::jsonb end;
end$function$;
