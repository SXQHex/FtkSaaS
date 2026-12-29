CREATE OR REPLACE FUNCTION private.p05_activity_page(r jsonb, org uuid, center uuid, actor uuid, management boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare lim int:=coalesce((r#>>'{page,limit}')::int,50);sorting text:=coalesce(r#>>'{page,sort}',case when management then 'created_at_asc' else 'due_at_asc' end);cur jsonb;last_at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();token text;items jsonb;k jsonb:=coalesce(r#>'{selector,key}','{}');h text:=md5(jsonb_build_object('actor',actor,'request',r-'request_id'-'page','sort',sorting)::text);
begin
 if lim<1 or lim>200 or sorting not in ('created_at_asc','due_at_asc') then perform private.fail('VALIDATION_FAILED');end if;
 if management then perform private.p05_person_activity_access(org,center,actor,r||k);end if;
 if r#>>'{page,cursor}' is not null then
  begin cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'UTF8')::jsonb;last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if cur->>'scope' is distinct from h or last_at is null or last_id is null or asof is null or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 with rows as(select a.*,coalesce(a.person_id,l.person_id) target,l.assigned_person_id,case when sorting='created_at_asc' then a.created_at else coalesce(a.due_at,a.created_at) end at
 from core.crm_activities a left join core.leads l on l.org_id=a.org_id and l.id=a.lead_id where a.org_id=org and (center is null or a.center_id=center) and a.created_at<=asof and private.center_accessible(org,a.center_id)
 and (private.is_manager(org,actor,a.center_id) or (l.id is not null and private.staff_read_grant(org,actor,a.center_id,'crm.read')))
 and ((management and a.lead_id is null and a.person_id=(k->>'person_id')::uuid and (k->>'activity_id' is null or a.id=(k->>'activity_id')::uuid)) or (not management and a.kind='followup' and a.completed_at is null and exists(select 1 from private.p05_automation_activities generated where generated.activity_id=a.id)))
 and (r->'interval' is null or r->'interval'='null'::jsonb or (a.due_at>=(r#>>'{interval,starts_at}')::timestamptz and a.due_at<(r#>>'{interval,ends_at}')::timestamptz))),
 page as(select * from rows where cur is null or (at,id)>(last_at,last_id) order by at,id limit lim+1)
 select coalesce(jsonb_agg(case when management then jsonb_build_object('operation','crm_activity_save_v1','entity',jsonb_build_object('type','crm_activities','id',id),'exists',true,'state',case when completed_at is null then 'open' else 'completed' end,'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','crm_activities','id',id),'version',version)),'as_of',asof,'current',jsonb_build_object('operation','crm_activity_save_v1','values',jsonb_build_object('person_id',person_id,'lead_id',lead_id,'activity_id',id,'kind',kind,'due_at',due_at,'outcome',outcome,'note',note)),'_at',at)
 else jsonb_build_object('id',id,'person_id',target,'subscriber_number',private.subscriber_number(org,target),'center_id',center_id,'lead_id',lead_id,'assigned_to',assigned_person_id,'kind','automation_followup','due_at',coalesce(due_at,created_at),'_at',at) end order by at,id),'[]'::jsonb) into items from page;
 if jsonb_array_length(items)>lim then items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',case when management then (items->-1)#>'{entity,id}' else items->-1->'id' end,'as_of',asof)::text,'UTF8'),'hex');end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality a(x,n);
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',asof);
end$function$;
