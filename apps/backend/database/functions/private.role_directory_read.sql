CREATE OR REPLACE FUNCTION private.role_directory_read(r jsonb, org uuid, center uuid, person uuid, account uuid, org_reader boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
 if not org_reader and not private.duty_directory_reader(org,person,center,r->>'role') and not exists(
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
    and (private.is_manager(org,person,a.scope_center_id) or private.duty_directory_reader(org,person,a.scope_center_id,a.role))))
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
 if not org_reader and not coalesce(private.is_manager(org,person,center),false) and private.duty_directory_reader(org,person,center,r->>'role') then
  select coalesce(jsonb_agg(v-'account_access_granted' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality a(v,n);
 end if;
 result:=jsonb_build_object('items',items,'next_cursor',next_cursor);
 if r->'include_person_display_names'='true'::jsonb then
  result:=jsonb_set(result,'{items}',private.page_person_names(items,org,center,person,false));
 end if;
 return result;
end$function$;
