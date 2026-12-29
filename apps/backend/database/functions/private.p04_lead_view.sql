CREATE OR REPLACE FUNCTION private.p04_lead_view(l core.leads, due timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('pipeline',private.crm_pipeline_view(l))||jsonb_build_object('id',l.id,'person_id',l.person_id,'subscriber_number',private.subscriber_number(l.org_id,l.person_id),'source',l.source,'interest',l.interest,'assigned_to',l.assigned_person_id,'state',l.state,'version',l.version,
 'last_contact',l.last_meaningful_contact_at,'due_followup',coalesce(due,(select min(a.due_at) from core.crm_activities a where a.org_id=l.org_id and a.lead_id=l.id and a.completed_at is null)))
$function$;
