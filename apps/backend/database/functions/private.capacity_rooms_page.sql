CREATE OR REPLACE FUNCTION private.capacity_rooms_page(r jsonb, org uuid, center uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare lim int:=coalesce((r#>>'{page,limit}')::int,50);cur jsonb;last_at timestamptz;last_id uuid;h text:=md5(jsonb_build_object('org',org,'center',center,'actor',actor,'request',r-'request_id'-'page')::text);items jsonb;token text;v jsonb;
begin
 if center is null or not private.program_editor(org,actor,center) then perform private.fail('FORBIDDEN');end if;
 if not private.center_accessible(org,center) then perform private.fail('NOT_FOUND');end if;
 if r#>>'{selector,operation}'<>'room_save_v1' or lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 if r#>>'{page,cursor}' is not null then
  begin cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;
   if last_at is null or last_id is null then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 select coalesce(jsonb_agg(q.item order by q.created_at,q.id),'[]'::jsonb) into items from (
  select z.created_at,z.id,jsonb_build_object('operation','room_save_v1','entity',jsonb_build_object('type','rooms','id',z.id),'exists',true,'state',z.state,
   'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','rooms','id',z.id),'version',z.version)),'as_of',clock_timestamp(),
   'current',jsonb_build_object('operation','room_save_v1','values',jsonb_build_object('room_id',z.id,'name',z.name,'capacity',z.capacity) ||case when coalesce((r#>>'{selector,key,include_details}')::boolean,false) then jsonb_build_object('description',z.description,'location',z.location,'usage_preference',z.usage_preference,'state',z.state,'deactivation_effects',private.room_deactivation_effects(org,center,z.id)) else '{}'::jsonb end)) item
  from core.rooms z where z.org_id=org and z.center_id=center and (r#>>'{selector,key,room_id}' is null or z.id=(r#>>'{selector,key,room_id}')::uuid)
  and (last_id is null or (z.created_at,z.id)>(last_at,last_id)) order by z.created_at,z.id limit lim+1
 ) q;
 if jsonb_array_length(items)>lim then
  items:=items-(jsonb_array_length(items)-1);v:=items->-1;
  token:=encode(convert_to(jsonb_build_object('scope',h,'at',(select z.created_at from core.rooms z where z.org_id=org and z.id=(v#>>'{entity,id}')::uuid),'id',v#>'{entity,id}')::text,'utf8'),'hex');
 end if;
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',clock_timestamp());
end$function$;
