CREATE OR REPLACE FUNCTION private.crm_visible_leads(r jsonb, p_org uuid, p_center uuid, p_actor uuid, stamp timestamp with time zone)
 RETURNS SETOF core.leads
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select l.* from core.leads l join core.people p on p.org_id=l.org_id and p.id=l.person_id
 where l.org_id=p_org and (p_center is null or l.center_id=p_center) and l.created_at<=stamp and private.center_accessible(p_org,l.center_id)
 and private.p04_can_read_lead(p_org,l.center_id,p_actor)
 and (r->>'query' is null or l.id in (
  select hit.id from core.leads hit where hit.org_id=p_org and (p_center is null or hit.center_id=p_center)
   and (hit.source ilike '%'||(r->>'query')||'%' or hit.interest ilike '%'||(r->>'query')||'%')
  union all
  select hit.id from core.people named join core.leads hit on hit.org_id=named.org_id and hit.person_id=named.id
  where named.org_id=p_org and (p_center is null or hit.center_id=p_center)
   and lower(named.display_name) like lower('%'||(r->>'query')||'%')
 ))
 and (not r?'assigned_to' or l.assigned_person_id is not distinct from (r->>'assigned_to')::uuid)
 and (r->>'stage_key' is null or l.pipeline_stage_key=r->>'stage_key')
$function$;
