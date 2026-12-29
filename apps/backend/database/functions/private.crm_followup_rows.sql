CREATE OR REPLACE FUNCTION private.crm_followup_rows(p_org uuid, p_center uuid, p_actor uuid)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, version bigint, due_at timestamp with time zone, completed_at timestamp with time zone, assigned_to uuid, item jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select a.id,a.created_at,a.version,a.followup_due_at,a.completed_at,coalesce(fa.assigned_person_id,l.assigned_person_id),
 jsonb_build_object('kind','followup','activity_id',a.id,'lead_id',l.id,'person_id',l.person_id,'display_name',p.display_name,
  'assigned_to',coalesce(fa.assigned_person_id,l.assigned_person_id),'assigned_name',(select n.display_name from core.people n where n.org_id=p_org and n.id=private.p07_person_root(p_org,coalesce(fa.assigned_person_id,l.assigned_person_id))),
  'due_at',a.followup_due_at,'completed_at',a.completed_at,'note',a.note)
 from core.crm_activities a join core.leads l on l.org_id=a.org_id and l.id=a.lead_id and l.center_id=a.center_id
 join core.people p on p.org_id=l.org_id and p.id=private.p07_person_root(p_org,l.person_id)
 left join private.automation_followup_assignments fa on fa.org_id=a.org_id and fa.activity_id=a.id
 where a.org_id=p_org and a.center_id=p_center and a.followup_due_at is not null and private.center_accessible(p_org,p_center)
 and private.p04_can_read_lead(p_org,p_center,p_actor)
$function$;
