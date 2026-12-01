begin;

create function private.person_detail_read(
 r jsonb, org uuid, center uuid, person uuid, center_manager boolean, organization_reader boolean
) returns jsonb
language plpgsql security invoker set search_path='' as $$
#variable_conflict use_column
declare
 target uuid:=(r->>'person_id')::uuid;
 contacts_visible boolean;
 result jsonb;
begin
 if not exists(select 1 from core.people p where p.org_id=org and p.id=target) then
  perform private.fail('NOT_FOUND');
 end if;

 contacts_visible:=organization_reader or case when center_manager and target<>person then
  private.person_operational_scope_matches(org,center,target,true) or private.p07_same_person(org,target,person)
 else
  private.p07_same_person(org,target,person) or private.person_operational_access(org,person,center,target)
 end;
 if not contacts_visible and not private.person_assigned_access(org,person,center,target) then
  perform private.fail('NOT_FOUND');
 end if;

 result:=private.person_projection(org,target,center,contacts_visible,true);
 if coalesce((r->>'include_member_summary')::boolean,false) then
  if center is null then perform private.fail('VALIDATION_FAILED');end if;
  result:=result||jsonb_build_object('member_summary',private.member_page_summary(org,center,person,target));
 end if;
 if coalesce((r->>'include_membership_date')::boolean,false) then
  if center is null then perform private.fail('VALIDATION_FAILED');end if;
  result:=result||jsonb_build_object('membership_started_at',(
   select min(c.started_at) from core.center_relationships c
   where c.org_id=org and c.center_id=center and c.kind='student'
    and c.person_id=any(private.p07_person_members(org,target))
  ));
 end if;
 return result;
end$$;

create function private.people_list_read(
 r jsonb, org uuid, center uuid, person uuid, center_manager boolean, organization_reader boolean
) returns jsonb
language plpgsql security invoker set search_path='' as $$
#variable_conflict use_column
declare
 include_member_summary boolean:=coalesce((r->>'include_member_summary')::boolean,false);
 operational_reader boolean;
 cursor_scope text;
 cursor_entry jsonb;
 cursor_at timestamptz;
 cursor_person uuid;
 page_limit integer;
 items jsonb;
 has_more boolean;
 next_cursor text;
begin
 if include_member_summary and center is null then perform private.fail('VALIDATION_FAILED');end if;
 if r?'student_status' and (center is null or r->>'student_status' is null or r->>'student_status' not in ('active','inactive')
   or (r->>'relationship' is not null and r->>'relationship'<>'student')) then
  perform private.fail('VALIDATION_FAILED');
 end if;
 if r#>>'{page,sort}' is not null and r#>>'{page,sort}'<>'created_at_asc' then
  perform private.fail('VALIDATION_FAILED');
 end if;

 cursor_scope:=encode(extensions.digest((r-'request_id'-'page')::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin
   cursor_entry:=convert_from(decode(r#>>'{page,cursor}','hex'),'UTF8')::jsonb;
   if jsonb_typeof(cursor_entry)<>'object' or cursor_entry->>'scope' is distinct from cursor_scope
     or cursor_entry->>'at' is null or cursor_entry->>'id' is null then
    perform private.fail('VALIDATION_FAILED');
   end if;
   cursor_at:=(cursor_entry->>'at')::timestamptz;
   cursor_person:=(cursor_entry->>'id')::uuid;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 page_limit:=coalesce((r#>>'{page,limit}')::int,50);
 operational_reader:=not organization_reader and center is not null and (
  center_manager or private.staff_grant(org,person,center,'person.manage')
  or private.staff_grant(org,person,center,'reservation.write') or private.staff_grant(org,person,center,'finance.collect')
 );

 -- Keep the single-person lookup and the directory search index paths separate.
 if not organization_reader and not operational_reader and not private.person_assignment_candidate(org,person,center) then
  with candidates as materialized (
   select p.id,p.created_at from core.people p
   where p.org_id=org and p.state='active' and p.id=person
    and (r->>'query' is null or strpos(lower(p.display_name),lower(r->>'query'))>0 or exists(
     select 1 from private.subscriber_numbers sn
     where sn.org_id=org and sn.person_id=p.id and sn.number::text=btrim(r->>'query')
    ))
    and (r->>'student_status' is null or private.student_status_matches(org,p.id,center,r->>'student_status'))
    and (r->>'relationship' is null or exists(
     select 1 from private.person_center_relationships cr
     where cr.org_id=org and cr.person_id=p.id and (center is null or cr.center_id=center) and cr.kind=r->>'relationship'
    ))
    and (cursor_entry is null or (p.created_at,p.id)>(cursor_at,cursor_person))
   order by p.created_at,p.id limit page_limit+1
  ), page as (
   select * from candidates order by created_at,id limit page_limit
  )
  select private.people_page_projection(org,center,array_agg(x.id order by x.created_at,x.id),
    array_agg((x.id=person or organization_reader
     or (operational_reader and private.person_operational_scope_matches(org,center,x.id,center_manager)))
     order by x.created_at,x.id)),
   (select count(*)>page_limit from candidates)
  into items,has_more from page x;
 else
  with candidates as materialized (
   select p.id,p.created_at from core.people p
   where p.org_id=org and p.state='active'
    and (organization_reader or p.id=person
     or (operational_reader and private.person_operational_scope_matches(org,center,p.id,center_manager))
     or private.person_assigned_access(org,person,center,p.id))
    and (r->>'query' is null or p.id in (
     select hit.id from core.people hit where hit.org_id=org and hit.state='active'
      and lower(hit.display_name) like private.people_substring_pattern(r->>'query')
     union all
     select sn.person_id from private.subscriber_numbers sn where sn.org_id=org
      and sn.number=(case when pg_input_is_valid(btrim(r->>'query'),'bigint') then btrim(r->>'query') end)::bigint
      and sn.number::text=btrim(r->>'query')
    ))
    and (r->>'student_status' is null or private.student_status_matches(org,p.id,center,r->>'student_status'))
    and (r->>'relationship' is null or exists(
     select 1 from private.person_center_relationships cr
     where cr.org_id=org and cr.person_id=p.id and (center is null or cr.center_id=center) and cr.kind=r->>'relationship'
    ))
    and (cursor_entry is null or (p.created_at,p.id)>(cursor_at,cursor_person))
   order by p.created_at,p.id limit page_limit+1
  ), page as (
   select * from candidates order by created_at,id limit page_limit
  )
  select private.people_page_projection(org,center,array_agg(x.id order by x.created_at,x.id),
    array_agg((x.id=person or organization_reader
     or (operational_reader and private.person_operational_scope_matches(org,center,x.id,center_manager)))
     order by x.created_at,x.id)),
   (select count(*)>page_limit from candidates)
  into items,has_more from page x;
 end if;

 if has_more then
  cursor_entry:=items->-1;
  next_cursor:=encode(convert_to(jsonb_build_object(
   'scope',cursor_scope,'at',cursor_entry->>'_at','id',cursor_entry->>'id'
  )::text,'UTF8'),'hex');
 end if;
 select coalesce(jsonb_agg(v-'_at' order by n),'[]'::jsonb)
 into items from jsonb_array_elements(items) with ordinality a(v,n);

 if include_member_summary then
  select coalesce(jsonb_agg(x||jsonb_build_object('member_summary',
   private.member_page_summary(org,center,person,(x->>'id')::uuid)) order by n),'[]'::jsonb)
  into items from jsonb_array_elements(items) with ordinality t(x,n);
 end if;
 return jsonb_build_object('items',items,'next_cursor',next_cursor);
end$$;

revoke all on function private.person_detail_read(jsonb,uuid,uuid,uuid,boolean,boolean),
 private.people_list_read(jsonb,uuid,uuid,uuid,boolean,boolean) from public,anon,authenticated;
grant execute on function private.person_detail_read(jsonb,uuid,uuid,uuid,boolean,boolean),
 private.people_list_read(jsonb,uuid,uuid,uuid,boolean,boolean) to service_role;

-- Keep the existing operation gates, locking and result handling in the dispatcher.
do $patch$
declare
 body text:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 first_case text:=$at$ when 'person_get_v1' then$at$;
 next_case text:=$at$ when 'session_get_v1','calendar_get_v1','reservation_list_v1' then$at$;
 first_extra text:=$at$ if p_operation='person_get_v1' and coalesce((r->>'include_member_summary')::boolean,false) then$at$;
 next_extra text:=$at$ if p_operation in ('session_get_v1','calendar_get_v1') and coalesce((r->>'include_room_labels')::bool,false) then$at$;
 case_at integer:=strpos(body,first_case);
 case_end integer:=strpos(body,next_case);
 extra_at integer:=strpos(body,first_extra);
 extra_end integer:=strpos(body,next_extra);
 detail_declaration text:=E' person_contacts_visible boolean;\n';
 list_declarations text:='people_operational_reader bool;people_has_more boolean;';
 new_cases text:=$new$ when 'person_get_v1' then
  out:=private.person_detail_read(r,org,center,person,cm,org_reader);
 when 'people_list_v1' then
  out:=private.people_list_read(r,org,center,person,cm,org_reader);

$new$;
begin
 if case_at=0 or case_end<=case_at or extra_at<=case_end or extra_end<=extra_at
   or encode(sha256(convert_to(substr(body,case_at,case_end-case_at),'UTF8')),'hex')
      <>'54d903b509fc8beb08713175e47a4dd67c9e8ed03462cfab4fdced48e6094925'
   or encode(sha256(convert_to(substr(body,extra_at,extra_end-extra_at),'UTF8')),'hex')
      <>'1207a3c0ece9d195e239b9530eabe2b675e6e53a5c81ed5cc0f7bce6084a3faf'
   or cardinality(string_to_array(body,detail_declaration))<>2
   or cardinality(string_to_array(body,list_declarations))<>2 then
  raise exception 'Person read dispatcher block changed';
 end if;
 body:=overlay(body placing '' from extra_at for extra_end-extra_at);
 body:=overlay(body placing new_cases from case_at for case_end-case_at);
 body:=replace(replace(body,detail_declaration,''),list_declarations,'');
 execute body;
end$patch$;

commit;
