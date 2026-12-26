begin;
-- Keep all edits to already deployed functions conditional on the reviewed source.
create function pg_temp.edit_optional_person_details(fn regprocedure, prior text, replacement text)
returns void language plpgsql set search_path='' as $$
declare src text:=pg_get_functiondef(fn);
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %: %',fn,left(prior,70);end if;
 execute replace(src,prior,replacement);
end$$;

alter table core.people add column gender text check(gender in ('male','female')),add column birth_date date;
alter table core.center_relationships add column preferred_role text
 check(kind='student' and preferred_role in ('leader','follower') or preferred_role is null);
-- Only the linked person can use the restricted self-edit path.
create function private.member_detail_patch(r jsonb,o uuid,c uuid,actor uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(actor=(r->>'person_id')::uuid and c is not null
  and (r->'patch')-array['gender','birth_date','preferred_role']='{}'::jsonb
  and exists(select from core.center_relationships x where x.org_id=o and x.center_id=c and x.person_id=actor and x.kind='student' and x.state='active'),false)
$$;
revoke all on function private.member_detail_patch(jsonb,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.member_detail_patch(jsonb,uuid,uuid,uuid) to service_role;

select pg_temp.edit_optional_person_details('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
$before$elsif perm_code in ('person.manage','person.activate','sale.write','finance.collect') then$before$,
$after$elsif p_operation='person_update_v1' and private.member_detail_patch(r,org,center,person) then null;
 elsif perm_code in ('person.manage','person.activate','sale.write','finance.collect') then$after$);

select pg_temp.edit_optional_person_details('private.execute_people_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,text)',
$before$insert into core.people(id,org_id,display_name,state) values(record_id,org,r->>'display_name','active');$before$,
$after$if (r->>'birth_date')::date>current_date then perform private.fail('VALIDATION_FAILED');end if;
  insert into core.people(id,org_id,display_name,state,gender,birth_date)
   values(record_id,org,r->>'display_name','active',r->>'gender',(r->>'birth_date')::date);$after$);

select pg_temp.edit_optional_person_details('private.execute_people_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,text)',
$before$kind,state,started_at) values(record_id,org,center,target,'student','active',now())$before$,
$after$kind,state,started_at,preferred_role) values(record_id,org,center,target,'student','active',now(),r->>'preferred_role')$after$);

select pg_temp.edit_optional_person_details('private.execute_people_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,text)',
$before$or not private.person_operational_access(org,person,center,target) then perform private.fail('NOT_FOUND');end if;
  update core.people set display_name=$before$,
$after$or not (private.person_operational_access(org,person,center,target)
   or private.member_detail_patch(r,org,center,person)) then perform private.fail('NOT_FOUND');end if;
  if (r#>>'{patch,birth_date}')::date>current_date then perform private.fail('VALIDATION_FAILED');end if;
  update core.people set gender=case when r->'patch'?'gender' then r#>>'{patch,gender}' else gender end,
   birth_date=case when r->'patch'?'birth_date' then (r#>>'{patch,birth_date}')::date else birth_date end,
   display_name=$after$);

select pg_temp.edit_optional_person_details('private.execute_people_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,text)',
$before$if r->'patch' ? 'contacts' then$before$,
$after$if r->'patch'?'preferred_role' then
   update core.center_relationships set preferred_role=r#>>'{patch,preferred_role}',version=version+1
    where org_id=org and center_id=center and person_id=target and kind='student' and state='active';
   if not found then perform private.fail('NOT_FOUND');end if;
  end if;
  if r->'patch' ? 'contacts' then$after$);

select pg_temp.edit_optional_person_details('private.p06_scrub(jsonb)',
$before$'logo_image','photo'$before$,
$after$'logo_image','photo','gender','birth_date','preferred_role'$after$);

alter table private.account_identity_names add column gender text check(gender in ('male','female'));
-- Resolve only the IDs on the authorized page. Never copy personal data across accounts.
create view private.studio_person_details with (security_invoker=true) as
 select p.org_id,p.id,coalesce(n.gender,p.gender) gender,p.birth_date,
  case when n.gender is not null then 'account' else 'person' end gender_source
 from core.people p
 left join core.account_links l on l.org_id=p.org_id and l.person_id=p.id and l.state='active' and l.verified_at is not null
 left join core.accounts a on a.id=l.account_id and a.state='active'
 left join private.account_identity_names n on n.account_id=a.id;
revoke all on private.studio_person_details from public,anon,authenticated;
grant select on private.studio_person_details to service_role;

select pg_temp.edit_optional_person_details('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
$before$unverified_phone) values(actor.id,r->>'given_name',r->>'family_name',r->>'unverified_phone') on conflict(account_id) do update set given_name=$before$,
$after$unverified_phone,gender) values(actor.id,r->>'given_name',r->>'family_name',r->>'unverified_phone',r->>'gender') on conflict(account_id) do update set
   gender=case when r?'gender' then excluded.gender else private.account_identity_names.gender end,given_name=$after$);

select pg_temp.edit_optional_person_details('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
$before$private.account_identity_payload(u,n) end)$before$,
$after$private.account_identity_payload(u,n)||case when n.gender is not null then jsonb_build_object('gender',n.gender) else '{}'::jsonb end end)$after$);

select pg_temp.edit_optional_person_details('private.p07_profile_management(jsonb,uuid)',
$before$'unverified_phone',identity->'unverified_phone'$before$,
$after$'gender',(select n.gender from private.account_identity_names n where n.account_id=account),'unverified_phone',identity->'unverified_phone'$after$);

select pg_temp.edit_optional_person_details('private.execute_people_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,text)',
$before$if (r#>>'{patch,birth_date}')::date>current_date$before$,
$after$if r->'patch'?'gender' and exists(select from private.studio_person_details p where p.org_id=org and p.id=target and p.gender_source='account'
    and p.gender is distinct from r#>>'{patch,gender}') then perform private.fail('FORBIDDEN');end if;
  if (r#>>'{patch,birth_date}')::date>current_date$after$);

select pg_temp.edit_optional_person_details('private.execute_people_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,text)',
$before$gender=case when r->'patch'?'gender' then$before$,
$after$gender=case when r->'patch'?'gender' and not exists(select from private.studio_person_details v where v.org_id=org and v.id=target and v.gender_source='account') then$after$);

select pg_temp.edit_optional_person_details('private.person_detail_read(jsonb,uuid,uuid,uuid,boolean,boolean)',
$before$return result;$before$,
$after$if r->'include_person_details'='true'::jsonb then
  if not contacts_visible or center is null or not (private.p07_same_person(org,person,target)
   or private.person_operational_access(org,person,center,target)) then perform private.fail('FORBIDDEN');end if;
  select result||jsonb_build_object('gender',p.gender,'gender_source',p.gender_source,'birth_date',p.birth_date,'preferred_role',x.preferred_role)
  into result from private.studio_person_details p left join core.center_relationships x on x.org_id=org and x.center_id=center and x.person_id=p.id and x.kind='student' and x.state='active'
  where p.org_id=org and p.id=(result->>'id')::uuid;
 end if;
 return result;$after$);

select pg_temp.edit_optional_person_details('private.people_list_read(jsonb,uuid,uuid,uuid,boolean,boolean)',
$before$if include_member_summary and center is null$before$,
$after$if r->'include_person_details'='true'::jsonb then
  if center is null then perform private.fail('VALIDATION_FAILED');end if;
  if not center_manager and not private.staff_read_grant(org,person,center,'person.read') then perform private.fail('FORBIDDEN');end if;
 end if;
 if include_member_summary and center is null$after$);

select pg_temp.edit_optional_person_details('private.people_list_read(jsonb,uuid,uuid,uuid,boolean,boolean)',
$before$select coalesce(jsonb_agg(v-'_at' order by n),'[]'::jsonb)
 into items from jsonb_array_elements(items) with ordinality a(v,n);$before$,
$after$if r->'include_person_details'='true'::jsonb then
  select coalesce(jsonb_agg((v-'_at')||case when v?'contacts' and (x.id is not null or p.id=person or
    exists(select from private.person_center_relationships cr where cr.org_id=org and cr.center_id=center and cr.person_id=p.id and cr.state='active'))
    then jsonb_build_object('gender',p.gender,'gender_source',p.gender_source,'birth_date',p.birth_date,'preferred_role',x.preferred_role) else '{}'::jsonb end order by n),'[]')
  into items from jsonb_array_elements(items) with ordinality a(v,n)
   join private.studio_person_details p on p.org_id=org and p.id=(v->>'id')::uuid
   left join core.center_relationships x on x.org_id=org and x.center_id=center and x.person_id=p.id and x.kind='student' and x.state='active';
 else
  select coalesce(jsonb_agg(v-'_at' order by n),'[]'::jsonb)
   into items from jsonb_array_elements(items) with ordinality a(v,n);
 end if;$after$);

select pg_temp.edit_optional_person_details('private.account_self_context(uuid,uuid)',
$before$'assistant',private.has_role(org,person,'assistant',c.id)) order by c.id),'[]'::jsonb) into scopes
 from core.centers c where$before$,
$after$'assistant',private.has_role(org,person,'assistant',c.id))||
  case when enrolled.preferred_role is not null then jsonb_build_object('preferred_role',enrolled.preferred_role) else '{}'::jsonb end order by c.id),'[]'::jsonb) into scopes
 from core.centers c left join lateral (
  select x.id,x.preferred_role from core.center_relationships x where x.org_id=org and x.center_id=c.id and x.person_id=any(members)
   and x.kind='student' and x.state='active' order by x.created_at desc,x.id limit 1
 ) enrolled on true where$after$);

select pg_temp.edit_optional_person_details('private.account_self_context(uuid,uuid)',
$before$'student',exists(select 1 from core.center_relationships x where x.org_id=org and x.center_id=c.id and x.person_id=any(members) and x.kind='student' and x.state='active'),$before$,
$after$'student',enrolled.id is not null,$after$);

select pg_temp.edit_optional_person_details('private.account_self_context(uuid,uuid)',
$before$or exists(select 1 from core.center_relationships x where x.org_id=org and x.center_id=c.id and x.person_id=any(members) and x.kind='student' and x.state='active'));$before$,
$after$or enrolled.id is not null);$after$);

select pg_temp.edit_optional_person_details('private.organization_live_database_erasure(uuid,uuid,uuid)',
$before$display_name=id::text,given_name=null,family_name=null$before$,
$after$display_name=id::text,given_name=null,family_name=null,gender=null,birth_date=null$after$);

select pg_temp.edit_optional_person_details('private.organization_live_database_erasure(uuid,uuid,uuid)',
$before$and display_name=id::text and given_name is null and family_name is null$before$,
$after$and display_name=id::text and given_name is null and family_name is null and gender is null and birth_date is null$after$);

notify pgrst, 'reload schema';
commit;
