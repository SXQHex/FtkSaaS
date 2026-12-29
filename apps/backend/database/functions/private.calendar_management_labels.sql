CREATE OR REPLACE FUNCTION private.calendar_management_labels(p_org uuid, p_actor uuid, p_center uuid, p_session uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('instructor_labels',coalesce((
  select jsonb_agg(jsonb_build_object('person_id',q.person_id,'name',q.name) order by q.person_id)
  from (
   select distinct a.person_id,private.directory_person_name(p_org,p_center,p_actor,a.person_id) name
   from core.session_assignments a
   where a.org_id=p_org and a.center_id=p_center and a.session_id=p_session and a.state='active' and a.duty='instructor'
  ) q where q.name is not null
 ),'[]'::jsonb)) || case when private.program_editor(p_org,p_actor,p_center) then
  jsonb_build_object('room_labels',coalesce((
   select jsonb_agg(jsonb_build_object('room_id',q.id,'name',q.name) order by q.id)
   from (
    select distinct room.id,room.name from core.resource_bookings b
    join core.rooms room on room.org_id=b.org_id and room.center_id=b.center_id and room.id=b.resource_id
    where b.org_id=p_org and b.center_id=p_center and b.session_id=p_session and b.resource_kind='room'
     and b.state='active' and room.state='active' and private.starter_selected(p_org,'room',room.id)
   ) q
  ),'[]'::jsonb)) else '{}'::jsonb end
$function$;
