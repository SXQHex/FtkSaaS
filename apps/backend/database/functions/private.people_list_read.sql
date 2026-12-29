CREATE OR REPLACE FUNCTION private.people_list_read(r jsonb, org uuid, center uuid, person uuid, center_manager boolean, organization_reader boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
 include_member_summary boolean:=coalesce((r->>'include_member_summary')::boolean,false);
 include_rights_display boolean:=coalesce((r->>'include_member_rights_display')::boolean,false);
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
 if r->'include_person_details'='true'::jsonb then
  if center is null then perform private.fail('VALIDATION_FAILED');end if;
  if not center_manager and not private.staff_read_grant(org,person,center,'person.read') then perform private.fail('FORBIDDEN');end if;
 end if;
 if include_member_summary and center is null then perform private.fail('VALIDATION_FAILED');end if;
 if include_rights_display and not include_member_summary then perform private.fail('VALIDATION_FAILED');end if;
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
  center_manager or private.staff_read_grant(org,person,center,'person.read')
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
 if r->'include_person_details'='true'::jsonb then
  select coalesce(jsonb_agg((v-'_at')||case when v?'contacts' and (x.id is not null or p.id=person or
    exists(select from private.person_center_relationships cr where cr.org_id=org and cr.center_id=center and cr.person_id=p.id and cr.state='active'))
    then jsonb_build_object('gender',p.gender,'gender_source',p.gender_source,'birth_date',p.birth_date,'preferred_role',x.preferred_role) else '{}'::jsonb end order by n),'[]')
  into items from jsonb_array_elements(items) with ordinality a(v,n)
   join private.studio_person_details p on p.org_id=org and p.id=(v->>'id')::uuid
   left join core.center_relationships x on x.org_id=org and x.center_id=center and x.person_id=p.id and x.kind='student' and x.state='active';
 else
  select coalesce(jsonb_agg(v-'_at' order by n),'[]'::jsonb)
   into items from jsonb_array_elements(items) with ordinality a(v,n);
 end if;

 if include_member_summary then
  select coalesce(jsonb_agg(x||jsonb_build_object('member_summary',
   case when include_rights_display and s.summary#>>'{rights,status}'='available' then
    jsonb_set(s.summary,'{rights}',s.summary->'rights'||private.member_list_rights_display(
     org,center,(x->>'id')::uuid,(s.summary->>'as_of')::timestamptz,s.summary->'rights'?'available_timed_packages'))
   else s.summary end) order by n),'[]'::jsonb)
  into items from jsonb_array_elements(items) with ordinality t(x,n)
  cross join lateral (
   select private.member_page_summary(org,center,person,(x->>'id')::uuid) as summary offset 0
  ) s;
 end if;
 return jsonb_build_object('items',items,'next_cursor',next_cursor);
end$function$;
