begin;
-- XREQ-115: the Studio opening reads instructors with their person record and
-- every program, availability and agreement row of the center without knowing
-- identifiers first. XREQ-113: a weekly program may name its own IANA zone.
-- Keep all edits to already deployed functions conditional on the reviewed source.
create function pg_temp.edit_center_reads(fn regprocedure, prior text, replacement text)
returns void language plpgsql set search_path='' as $$
declare src text:=pg_get_functiondef(fn);
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %: %',fn,left(prior,70);end if;
 execute replace(src,prior,replacement);
end$$;

-- The same person_get_v1 decision and fields, once per person. A person that
-- person_get_v1 would not open is left out instead of closing the whole list.
create function private.instructor_page_people(org uuid,center uuid,reader uuid,items jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare target uuid;feature text;people jsonb:='{}';organization_reader boolean:=private.is_org_reader(org,reader);
begin
 for feature in select unnest(o.features) from private.runtime_operations o where o.name='person_get_v1' loop
  perform private.require_feature(org,feature);
 end loop;
 for target in select distinct (x#>>'{current,values,person_id}')::uuid from jsonb_array_elements(items) x loop
  begin
   people:=people||jsonb_build_object(target::text,private.person_detail_read(
    jsonb_build_object('person_id',target),org,center,reader,private.is_manager(org,reader,center),organization_reader));
  exception when sqlstate 'P0001' then
   if sqlerrm<>'NOT_FOUND' then raise;end if;
  end;
 end loop;
 return (select coalesce(jsonb_agg(x||case when people?(x#>>'{current,values,person_id}')
   then jsonb_build_object('person',people->(x#>>'{current,values,person_id}')) else '{}'::jsonb end order by n),'[]'::jsonb)
  from jsonb_array_elements(items) with ordinality a(x,n));
end$$;

select pg_temp.edit_center_reads('private.instructor_management_page(jsonb,uuid,uuid,uuid,uuid)',
$before$ return jsonb_build_object('items',items,'next_cursor',token,'as_of',asof);$before$,
$after$ if k->'include_person'='true'::jsonb then items:=private.instructor_page_people(org,center,person,items);end if;
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',asof);$after$);

-- Resources with a saved row, limited to those an explicit selection accepts.
-- Rows of closed people or resources outside the Starter choice are left out.
create function private.center_read_resources(p_org uuid,p_center uuid,p_op text)
returns jsonb language sql stable security invoker set search_path='' as $$
 with saved as (
  select a.resource_kind kind,a.resource_id id from core.availability_rules a
  where p_op='availability_save_v1' and a.org_id=p_org and a.center_id=p_center
  union
  select a.resource_kind,a.resource_id from core.availability_exceptions a
  where p_op='availability_exception_save_v1' and a.org_id=p_org and a.center_id=p_center
 )
 select coalesce(jsonb_agg(jsonb_build_object('kind',s.kind,'id',s.id)),'[]'::jsonb) from saved s
 where case s.kind
  when 'center' then p_op='availability_exception_save_v1' and s.id=p_center
  when 'room' then exists(select 1 from core.rooms x where x.org_id=p_org and x.center_id=p_center and x.id=s.id)
   and coalesce(private.starter_selected(p_org,'room',s.id),false)
  when 'person' then exists(select 1 from core.people x where x.org_id=p_org and x.id=s.id and x.state='active')
   and exists(select 1 from private.person_center_relationships x where x.org_id=p_org and x.center_id=p_center and x.person_id=s.id and x.state='active')
   and (coalesce(private.starter_selected(p_org,'instructor',s.id),false)
    or coalesce(private.starter_selected(p_org,'student',s.id),false) and exists(
     select 1 from core.center_relationships x where x.org_id=p_org and x.person_id=s.id and x.kind='student' and x.state='active'))
  else false end
$$;

select pg_temp.edit_center_reads('private.management_read_resources(uuid,uuid,text,jsonb)',
$before$ if resources is null then resources:=$before$,
$after$ if p_selector?'all_resources' then
  if p_selector->'all_resources'<>'true'::jsonb or p_selector?'resource' or p_selector?'resources' or p_selector?'impact_interval' then
   perform private.fail('VALIDATION_FAILED');
  end if;
  return private.center_read_resources(p_org,p_center,p_op);
 end if;
 if resources is null then resources:=$after$);

select pg_temp.edit_center_reads('private.studio_management_page(jsonb,uuid,uuid,uuid,uuid)',
$before$  if k?'class_ids' then$before$,
$after$  if k?'all_classes' then
   if k->'all_classes'<>'true'::jsonb or k?'class_id' or k?'class_ids' then perform private.fail('VALIDATION_FAILED');end if;
   class_scope:=array(select c.id from core.classes c where c.org_id=org and c.center_id=center
    and private.starter_selected(org,'discipline',c.discipline_id));
  elsif k?'class_ids' then$after$);

select pg_temp.edit_center_reads('private.earnings_management(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[])',
$before$  if r?'person_ids' then$before$,
$after$  if r?'all_people' then
   if r->'all_people'<>'true'::jsonb or r?'person_id' or r?'person_ids' then perform private.fail('VALIDATION_FAILED');end if;
  elsif r?'person_ids' then$after$);
select pg_temp.edit_center_reads('private.earnings_management(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[])',
$before$and a.person_id=any(person_scope) and (last_id is null$before$,
$after$and (r?'all_people' or a.person_id=any(person_scope)) and (last_id is null$after$);

-- The center zone stays the default. A named zone is stored with the program,
-- so days, times and repeated-hour choices are read in that zone.
select pg_temp.edit_center_reads('private.schedule_build_program(uuid,uuid,jsonb,uuid[])',
$before$ select timezone into tz from core.centers where org_id=org and id=center;$before$,
$after$ if spec?'timezone' then
  tz:=spec->>'timezone';
  if tz is null or not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=tz) then perform private.fail('VALIDATION_FAILED');end if;
 else select timezone into tz from core.centers where org_id=org and id=center;end if;$after$);

-- A series keeps the zone it was created in, also after the center zone changes.
select pg_temp.edit_center_reads('private.schedule_build_change(uuid,uuid,jsonb)',
$before$ select timezone into tz from core.centers where org_id=org and id=center;$before$,
$after$ select v.timezone into tz from core.program_versions v where v.org_id=org and v.center_id=center and v.id=anchor.program_id;
 if tz is null then select timezone into tz from core.centers where org_id=org and id=center;end if;$after$);

-- History names the zone only when the program chose one; other rows stay the same.
select pg_temp.edit_center_reads('private.audit_row_state(uuid,text,uuid)',
$before$'ends_on',x.ends_on)
  into v from core.program_versions x$before$,
$after$'ends_on',x.ends_on)||case when x.spec_snapshot?'timezone' then jsonb_build_object('timezone',x.timezone) else '{}'::jsonb end
  into v from core.program_versions x$after$);
select pg_temp.edit_center_reads('private.audit_preview_details(text,uuid,uuid,jsonb,jsonb)',
$before$'starts_on',q->'starts_on','ends_on',q->'ends_on'))$before$,
$after$'starts_on',q->'starts_on','ends_on',q->'ends_on','timezone',q->'timezone'))$after$);

revoke all on function private.instructor_page_people(uuid,uuid,uuid,jsonb),private.center_read_resources(uuid,uuid,text) from public,anon,authenticated;
grant execute on function private.instructor_page_people(uuid,uuid,uuid,jsonb),private.center_read_resources(uuid,uuid,text) to service_role;
commit;
