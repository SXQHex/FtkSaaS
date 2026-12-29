CREATE OR REPLACE FUNCTION private.event_projection(org uuid, event uuid, actor uuid, manager boolean, org_reader boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select private.event_view(org,event)||jsonb_build_object('actual_started_at',(select actual_started_at from core.events where org_id=org and id=event))
 || case when manager or org_reader then jsonb_build_object('actual_start_history',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'created_at',a.created_at,'actor_person_id',a.actor_person_id,'reason',a.reason,'diff',a.diff) order by a.created_at,a.id) from core.audit_events a where a.org_id=org and a.subject_id=event and a.subject_table='events' and a.action in ('event_actual_start_record_v1','event_actual_start_correct_v1')),'[]'::jsonb)) else '{}'::jsonb end
 ||jsonb_build_object(
 'registrations',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'person_id',r.person_id,'subscriber_number',private.subscriber_number(org,r.person_id),'display_name',p.display_name,'state',r.state,'attendance_result',r.attendance_result,'version',r.version,'participant_cancellation',r.participant_cancellation,'package_eligible',case when r.terms_snapshot->>'package_usage'='eligibility_only' then private.event_package_eligible(org,r.event_id,r.person_id,r.terms_snapshot) else null end,'package_eligible_at_attendance',r.package_eligible_at_attendance) order by r.created_at,r.id)
 from core.event_registrations r join core.people p on p.org_id=r.org_id and p.id=r.person_id where r.org_id=org and r.event_id=event and (manager or org_reader or private.staff_grant(org,actor,r.center_id,'event.manage') or private.event_assignee(org,actor,event) or private.p07_same_person(org,r.person_id,actor))),'[]'::jsonb),
 'duties',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'person_id',a.person_id,'subscriber_number',private.subscriber_number(org,a.person_id),'duty',a.duty,'fee_minor',a.fee_minor::text,'currency',a.currency,'performed',a.performed,'version',a.version,'verified_at',a.verified_at) order by a.created_at,a.id)
 from core.event_assignments a where a.org_id=org and a.event_id=event and (manager or org_reader or private.p07_same_person(org,a.person_id,actor))),'[]'::jsonb))
$function$;
