begin;

CREATE OR REPLACE FUNCTION private.p07_person_root(org uuid, pid uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare target uuid; parent uuid;
begin
 select p.id,p.merged_into_id into target,parent from core.people p where p.org_id=$1 and p.id=$2;
 if parent is null then return target; end if;
 return (with recursive chain(id,next_id,path) as (
  select target,parent,array[target]
  union all
  select p.id,p.merged_into_id,c.path||p.id from chain c
  join core.people p on p.org_id=$1 and p.id=c.next_id
  where cardinality(c.path)<64 and not p.id=any(c.path)
 ) select c.id from chain c where c.next_id is null);
end
$function$;

create function private.person_members_from_root(p_org uuid,root_id uuid)
returns uuid[] language sql stable security invoker set search_path='' as $$
 with recursive family(id,depth) as (
  select p.id,1 from core.people p where p.org_id=$1 and p.id=$2 and p.merged_into_id is null
  union all
  select p.id,f.depth+1 from family f join core.people p on p.org_id=$1 and p.merged_into_id=f.id
  where f.depth<64
 )
 select coalesce(array_agg(id order by id),'{}'::uuid[]) from family
$$;
revoke all on function private.person_members_from_root(uuid,uuid) from public,anon,authenticated;
grant execute on function private.person_members_from_root(uuid,uuid) to service_role;

CREATE OR REPLACE FUNCTION private.p07_person_members(org uuid, pid uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
select private.person_members_from_root($1,private.p07_person_root($1,$2))
$function$;

do $migration$
declare
 source text:=pg_get_functiondef('private.person_projection'::regproc);
 prior text;
begin
 prior:=$prior$private.p07_person_members(org,target)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected person_projection definition';
 end if;
 source:=replace(source,prior,$updated$private.person_members_from_root(org,p.id)$updated$);
 execute source;
end $migration$;

create function private.merged_people_page_items(p_org uuid, p_center uuid, targets uuid[], show_contacts boolean[])
 returns table(page_ordinal bigint,item jsonb)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
begin
 return query with recursive page as materialized (
  select t.ordinal,p.created_at,show_contacts[t.ordinal] as include_contacts,
         case when p.merged_into_id is null then p.id else private.p07_person_root(p_org,p.id) end as root_id
  from unnest(targets) with ordinality t(id,ordinal) join core.people p on p.org_id=p_org and p.id=t.id
 ), selected as materialized (
  select root_id,bool_or(include_contacts) include_contacts from page where root_id is not null group by root_id
 ), members(root_id,id,depth,include_contacts) as (
  select root_id,root_id,1,include_contacts from selected
  union all
  select m.root_id,p.id,m.depth+1,m.include_contacts from members m
  join core.people p on p.org_id=p_org and p.merged_into_id=m.id where m.depth<64
 ), roots as materialized (
  select p.id,p.state,p.display_name,p.given_name,p.family_name,g.ids
  from (select root_id,array_agg(id order by id) ids from members group by root_id) g
  join core.people p on p.org_id=p_org and p.id=g.root_id
 ), relationships as (
  select m.root_id,jsonb_agg(jsonb_build_object('center_id',c.center_id,'kind',c.kind,'state',c.state)
   order by c.center_id,c.kind,c.created_at,c.id) items
  from members m join private.person_center_relationships c on c.org_id=p_org and c.person_id=m.id
  where p_center is null or c.center_id=p_center group by m.root_id
 ), distinct_contacts as (
  select distinct on (m.root_id,c.kind,c.value) m.root_id,c.id,c.kind,c.value,c.verified_at,c.created_at
  from members m join core.person_contacts c on c.org_id=p_org and c.person_id=m.id
  where m.include_contacts and not c.account_projection_retired
  order by m.root_id,c.kind,c.value,c.verified_at desc nulls last,c.created_at,c.id
 ), contacts as (
  select r.id,jsonb_agg(jsonb_build_object('kind',c.kind,'value',c.value,'verified_at',c.verified_at,
   'field_policy',private.person_contact_field_policy(p_org,r.ids,c.kind,c.value,r.state='active'))
   order by c.created_at,c.id) items
  from distinct_contacts c join roots r on r.id=c.root_id group by r.id
 ), details as (
  select r.id,jsonb_build_object('id',r.id,'display_name',r.display_name,'given_name',r.given_name,
   'family_name',r.family_name,'field_policy',private.person_name_field_policy(p_org,r.id),
   'subscriber_number',(select min(n.number)::text from private.subscriber_numbers n where n.org_id=p_org and n.person_id=r.id),
   'linked_person_ids',r.ids,'relationships',coalesce(v.items,'[]'::jsonb)) item
  from roots r left join relationships v on v.root_id=r.id
 )
 select p.ordinal,d.item
   || case when p.include_contacts then jsonb_build_object('contacts',coalesce(c.items,'[]'::jsonb)) else '{}'::jsonb end
 from page p left join details d on d.id=p.root_id left join contacts c on c.id=p.root_id;
end
$function$;
revoke all on function private.merged_people_page_items(uuid,uuid,uuid[],boolean[]) from public,anon,authenticated;
grant execute on function private.merged_people_page_items(uuid,uuid,uuid[],boolean[]) to service_role;

do $migration$
declare
 source text:=pg_get_functiondef('private.people_page_projection'::regproc);
 prior text;
begin
 prior:=$prior$  select p.ordinal,p.created_at,private.person_projection(p_org,p.id,p_center,p.include_contacts,false)
  from page p where not p.single_person$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected people_page_projection definition';
 end if;
 source:=replace(source,prior,$updated$  select m.positions[i.page_ordinal],m.created[i.page_ordinal],i.item
  from (
   select array_agg(id order by ordinal) ids,array_agg(include_contacts order by ordinal) visibility,
          array_agg(ordinal order by ordinal) positions,array_agg(created_at order by ordinal) created
   from page where not single_person having count(*)>0
  ) m cross join lateral private.merged_people_page_items(p_org,p_center,m.ids,m.visibility) i$updated$);
 execute source;
end $migration$;

commit;
