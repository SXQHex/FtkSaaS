CREATE OR REPLACE FUNCTION private.studio_management_page(r jsonb, org uuid, center uuid, person uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare op text:=r->>'operation';k jsonb:=r#>'{selector,key}';lim int:=coalesce((r#>>'{page,limit}')::int,50);
 instructor uuid:=(k->>'class_assignment_instructor_id')::uuid;feature text;
 class_scope uuid[]; cur jsonb;last_at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();items jsonb;token text;
 h text:=md5(jsonb_build_object('account',account,'request',r-'request_id'-'page')::text);
begin
 if center is null or not private.center_grant(org,person,center,'schedule.manage') then perform private.fail('FORBIDDEN');end if;
 if not private.center_accessible(org,center) then perform private.fail('NOT_FOUND');end if;
 if op not in ('class_save_v1','program_preview_v1') or r#>>'{selector,operation}' is distinct from op
  or lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 perform private.require_feature(org,'F10');
 if instructor is not null then
  if op<>'class_save_v1' then perform private.fail('VALIDATION_FAILED');end if;
  for feature in select unnest(o.features) from private.runtime_operations o where o.name='class_assignment_set_v1' loop
   perform private.require_feature(org,feature);
  end loop;
  perform private.assert_resource(org,center,'person',instructor);
  perform private.starter_request_guard('class_assignment_set_v1',
   jsonb_build_object('center_id',center,'class_id',null,'person_id',instructor,'duty','instructor'),org);
 end if;
 if op='program_preview_v1' then
  perform private.require_feature(org,'F08');
  if k?'all_classes' then
   if k->'all_classes'<>'true'::jsonb or k?'class_id' or k?'class_ids' then perform private.fail('VALIDATION_FAILED');end if;
   class_scope:=array(select c.id from core.classes c where c.org_id=org and c.center_id=center
    and private.starter_selected(org,'discipline',c.discipline_id));
  elsif k?'class_ids' then
   class_scope:=array(select value::uuid from jsonb_array_elements_text(k->'class_ids'));
   if k?'class_id' or cardinality(class_scope) not between 1 and 50
    or cardinality(class_scope)<>(select count(distinct id) from unnest(class_scope) ids(id))
   then perform private.fail('VALIDATION_FAILED');end if;
  else
   class_scope:=array[(k->>'class_id')::uuid];
  end if;
  if (select count(*) from core.classes c where c.org_id=org and c.center_id=center and c.id=any(class_scope)
   and private.starter_selected(org,'discipline',c.discipline_id))<>cardinality(class_scope)
   then perform private.fail('NOT_FOUND');end if;
 end if;
 if r->'entity' is not null and r->'entity'<>'null'::jsonb then
  if op='class_save_v1' and (k->>'class_id' is null or r->'entity'<>jsonb_build_object('type','classes','id',k->'class_id'))
   or op='program_preview_v1' and (k->>'program_id' is null or r->'entity'<>jsonb_build_object('type','program_versions','id',k->'program_id')) then perform private.fail('NOT_FOUND');end if;
 end if;
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if cur->>'scope' is distinct from h or last_at is null or last_id is null or asof is null
    or not isfinite(last_at) or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 with candidates as(
  select c.created_at,c.id,jsonb_build_object('operation',op,'entity',jsonb_build_object('type','classes','id',c.id),'exists',true,'state',c.state,
   'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','classes','id',c.id),'version',c.version)),
   'as_of',asof,'current',jsonb_build_object('operation',op,'values',jsonb_build_object('class_id',c.id,'discipline_id',c.discipline_id,'name',c.name,'external_open',c.external_open) ||case when coalesce((k->>'include_waitlist')::boolean,false) then jsonb_build_object('waitlist_enabled',c.waitlist_enabled,'waitlist_impact',private.class_waitlist_impact(org,c.id)) else '{}'::jsonb end)) item
  from core.classes c where op='class_save_v1' and c.org_id=org and c.center_id=center
   and (k->>'class_id' is null or c.id=(k->>'class_id')::uuid) and (k->>'discipline_id' is null or c.discipline_id=(k->>'discipline_id')::uuid)
   and (instructor is null or c.state='active')
   and private.starter_selected(org,'discipline',c.discipline_id)
  union all
  select p.created_at,p.id,jsonb_build_object('operation',op,'entity',jsonb_build_object('type','program_versions','id',p.id),'exists',true,'state',p.state,
   'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','program_versions','id',p.id),'version',p.version),jsonb_build_object('entity',jsonb_build_object('type','classes','id',c.id),'version',c.version)),
   'as_of',asof,'current',jsonb_build_object('operation',op,'values',jsonb_build_object('class_id',c.id,'program_id',p.id)
    ||case when p.timezone is null then '{}'::jsonb else jsonb_build_object('timezone',p.timezone) end
    ||case when p.spec_snapshot is null then '{}'::jsonb else jsonb_build_object('schedule',
     case when p.spec_snapshot#>'{capacity,nominal}' is null then p.spec_snapshot else jsonb_set(p.spec_snapshot,'{capacity}',
      jsonb_build_object('total',p.spec_snapshot#>'{capacity,nominal}')||case when p.spec_snapshot#>'{capacity,categories}' is null or p.spec_snapshot#>'{capacity,categories}'='null'::jsonb then '{}'::jsonb else jsonb_build_object('categories',p.spec_snapshot#>'{capacity,categories}') end) end) end)) item
  from core.program_versions p join core.classes c on c.org_id=p.org_id and c.center_id=p.center_id and c.id=p.class_id
  where op='program_preview_v1' and p.org_id=org and p.center_id=center and p.class_id=any(class_scope)
   and (k->>'program_id' is null or p.id=(k->>'program_id')::uuid) and private.starter_selected(org,'discipline',c.discipline_id)
 ),page as(select * from candidates where created_at<=asof and (cur is null or (created_at,id)>(last_at,last_id)) order by created_at,id limit lim+1)
 select coalesce(jsonb_agg(item||jsonb_build_object('_at',created_at) order by created_at,id),'[]'::jsonb) into items from page;
 if jsonb_array_length(items)>lim then
  items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',(items->-1)#>'{entity,id}','as_of',asof)::text,'utf8'),'hex');
 end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality a(x,n);
 if instructor is not null then
  select coalesce(jsonb_agg(jsonb_set(x,'{current,values,instructor_assignment}',jsonb_build_object(
   'person_id',instructor,'id',a.id,'state',a.state,'version',a.version)) order by n),'[]'::jsonb)
  into items from jsonb_array_elements(items) with ordinality t(x,n)
  left join core.class_assignments a on a.org_id=org and a.center_id=center and a.class_id=(x#>>'{entity,id}')::uuid
   and a.person_id=instructor and a.duty='instructor';
 end if;
 if not private.is_manager(org,person,center) then
  select coalesce(jsonb_agg(case when x#>'{current,values,schedule,assignments}' is null then x
    else jsonb_set(x,'{current,values,schedule,assignments}',private.duties_without_pay(x#>'{current,values,schedule,assignments}')) end order by n),'[]'::jsonb)
  into items from jsonb_array_elements(items) with ordinality t(x,n);
 end if;
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',asof);
end$function$;
