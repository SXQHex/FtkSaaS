CREATE OR REPLACE FUNCTION private.event_view(org uuid, event uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('id',e.id,'name',e.name,'center_id',e.center_id,'interval',jsonb_build_object('starts_at',e.starts_at,'ends_at',e.ends_at),'timezone',e.timezone,'venue',e.venue,'terms',e.terms,'state',e.state,
 'capacity',case when e.nominal is null then jsonb_build_object('kind','unlimited') else jsonb_build_object('nominal',e.nominal,'maximum',e.maximum) end,'attendance_state',e.attendance_state,'version',e.version)||case when e.terms_pending then '{"terms_pending":true}'::jsonb else '{}'::jsonb end||jsonb_build_object(
 'discipline_ids',coalesce((select jsonb_agg(d.discipline_id order by d.discipline_id) from core.event_disciplines d where d.org_id=org and d.event_id=e.id),'[]'::jsonb),
 'assignments',coalesce((select jsonb_agg(jsonb_build_object('person_id',a.person_id,'duty',a.duty)) from core.event_assignments a where a.org_id=org and a.event_id=e.id),'[]'::jsonb))
 from core.events e where e.org_id=org and e.id=event
$function$;
