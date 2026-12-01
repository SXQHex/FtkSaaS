begin;

create function private.role_directory_read(
 r jsonb, org uuid, center uuid, person uuid, account uuid, org_reader boolean
) returns jsonb
language plpgsql security invoker set search_path='' as $$
#variable_conflict use_column
declare
 cursor_scope text;
 cursor_entry jsonb;
 cursor_at timestamptz;
 cursor_role uuid;
 page_limit bigint;
 items jsonb;
 next_cursor text;
 result jsonb;
begin
 if not org_reader and not exists(
  select 1 from core.role_assignments a
  where a.org_id=org and a.person_id=person and a.role='center_manager' and a.state='active'
   and a.scope_center_id is not null and private.center_accessible(org,a.scope_center_id)
   and private.is_manager(org,person,a.scope_center_id) and (center is null or a.scope_center_id=center)
 ) then perform private.fail('FORBIDDEN');end if;
 if r#>>'{page,sort}' is not null and r#>>'{page,sort}'<>'created_at_asc' then
  perform private.fail('VALIDATION_FAILED');
 end if;

 cursor_scope:=encode(extensions.digest(jsonb_build_object(
  'request',r-'request_id'-'page','actor',account,'operation','roles_list_v1'
 )::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin
   cursor_entry:=convert_from(decode(r#>>'{page,cursor}','hex'),'UTF8')::jsonb;
   if jsonb_typeof(cursor_entry)<>'object' or cursor_entry->>'scope' is distinct from cursor_scope
     or cursor_entry->>'at' is null or cursor_entry->>'id' is null then
    perform private.fail('VALIDATION_FAILED');
   end if;
   cursor_at:=(cursor_entry->>'at')::timestamptz;
   cursor_role:=(cursor_entry->>'id')::uuid;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;

 page_limit:=coalesce((r#>>'{page,limit}')::int,50);
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',x.id,'person_id',x.person_id,'subscriber_number',private.subscriber_number(org,x.person_id),
  'role',x.role,'account_access_granted',private.role_account_access_granted(org,x.id),
  'scope_center_id',x.scope_center_id,'state',x.state,'version',x.version,'_at',x.created_at
 ) order by x.created_at,x.id),'[]'::jsonb) into items from (
  select a.* from core.role_assignments a where a.org_id=org
   and (center is null or a.scope_center_id=center)
   and (r->>'person_id' is null or a.person_id=(r->>'person_id')::uuid)
   and (r->>'role' is null or a.role=r->>'role')
   and (r->>'state' is null or a.state=r->>'state')
   and (org_reader or (a.scope_center_id is not null and private.center_accessible(org,a.scope_center_id)
    and private.is_manager(org,person,a.scope_center_id)))
   and (cursor_entry is null or (a.created_at,a.id)>(cursor_at,cursor_role))
  order by a.created_at,a.id limit page_limit+1
 ) x;

 if jsonb_array_length(items)>page_limit then
  items:=items-(jsonb_array_length(items)-1);
  cursor_entry:=items->-1;
  next_cursor:=encode(convert_to(jsonb_build_object(
   'scope',cursor_scope,'at',cursor_entry->>'_at','id',cursor_entry->>'id'
  )::text,'UTF8'),'hex');
 end if;
 select coalesce(jsonb_agg(v-'_at' order by n),'[]'::jsonb)
 into items from jsonb_array_elements(items) with ordinality a(v,n);
 result:=jsonb_build_object('items',items,'next_cursor',next_cursor);
 if r->'include_person_display_names'='true'::jsonb then
  result:=jsonb_set(result,'{items}',private.page_person_names(items,org,center,person,false));
 end if;
 return result;
end$$;

revoke all on function private.role_directory_read(jsonb,uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function private.role_directory_read(jsonb,uuid,uuid,uuid,uuid,boolean) to service_role;

do $patch$
declare
 body text:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 first_case text:=$at$ when 'roles_list_v1' then$at$;
 next_case text:=$at$ when 'availability_save_v1' then$at$;
 old_labels text:=$at$ if p_operation in ('reservation_list_v1','roles_list_v1','crm_followup_list_v1')$at$;
 new_labels text:=$at$ if p_operation in ('reservation_list_v1','crm_followup_list_v1')$at$;
 case_at integer:=strpos(body,first_case);
 case_end integer:=strpos(body,next_case);
 new_case text:=$new$ when 'roles_list_v1' then
  out:=private.role_directory_read(r,org,center,person,actor.id,org_reader);

$new$;
begin
 if case_at=0 or case_end<=case_at
   or encode(sha256(convert_to(substr(body,case_at,case_end-case_at),'UTF8')),'hex')
      <>'9c9f635d5d274f9484254ed2f104e3f8336ad703e61c7b0a181e27976cb1a8a6'
   or cardinality(string_to_array(body,old_labels))<>2 then
  raise exception 'Role directory dispatcher block changed';
 end if;
 body:=overlay(body placing new_case from case_at for case_end-case_at);
 execute replace(body,old_labels,new_labels);
end$patch$;

commit;
