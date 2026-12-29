CREATE OR REPLACE FUNCTION private.notification_selection_read_set(r jsonb, org uuid, actor uuid, operation uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare n core.notifications;entry jsonb;refs jsonb:='[]';changes jsonb:='[]';primary_id uuid:=(r#>>'{notifications,0,id}')::uuid;root_version bigint;
begin
 perform private.notification_read_scope(r,org,actor);
 for entry in select * from jsonb_array_elements(r->'notifications') x order by x->>'id' loop
  select * into n from core.notifications where org_id=org and id=(entry->>'id')::uuid and private.p07_same_person(org,recipient_person_id,actor) for update;
  if n.id is null then perform private.fail('NOT_FOUND');end if;
  if n.version<>(entry->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  update core.notifications set read_at=case when r?'visibility' then read_at when (r->>'read')::bool then coalesce(read_at,statement_timestamp()) else null end,
  inbox_visibility=coalesce(r->>'visibility',inbox_visibility),version=version+1 where org_id=org and id=n.id returning version into n.version;
  refs:=refs||jsonb_build_array(jsonb_build_object('type','notifications','id',n.id));changes:=changes||jsonb_build_array(jsonb_build_object('id',n.id,'version',n.version));
  if n.id=primary_id then root_version:=n.version;end if;
 end loop;
 return jsonb_build_object('data',jsonb_build_object('operation_id',operation,'primary_id',primary_id,'version',root_version,'related',refs,'replayed',false),
  'primary_id',primary_id,'version',root_version,'subject','notifications','audit',jsonb_strip_nulls(jsonb_build_object('read',r->'read','visibility',r->'visibility','notifications',changes)));
end$function$;
