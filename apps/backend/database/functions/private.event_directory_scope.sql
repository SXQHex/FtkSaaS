CREATE OR REPLACE FUNCTION private.event_directory_scope(r jsonb, org uuid, center uuid, actor uuid)
 RETURNS SETOF core.events
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select e.* from core.events e where e.org_id=org and (center is null or e.center_id=center) and private.center_accessible(org,e.center_id)
  and e.starts_at<(r#>>'{interval,ends_at}')::timestamptz and e.ends_at>(r#>>'{interval,starts_at}')::timestamptz
  and (private.is_org_reader(org,actor) or private.is_manager(org,actor,e.center_id) or private.staff_event_readable(org,actor,e.center_id,e.state) or e.published or exists(
   select 1 from core.event_registrations v where v.org_id=org and v.event_id=e.id and private.p07_same_person(org,v.person_id,actor)))
  and (r->>'discipline_id' is null or exists(select 1 from core.event_disciplines d where d.org_id=org and d.event_id=e.id and d.discipline_id=(r->>'discipline_id')::uuid))
  and (r->>'query' is null or strpos(lower(e.name),lower(btrim(r->>'query')))>0)
$function$;
