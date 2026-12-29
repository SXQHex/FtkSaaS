CREATE OR REPLACE FUNCTION private.schedule_snapshot(org uuid, session uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('id',s.id,'class_id',s.class_id,'program_id',s.program_id,'center_id',s.center_id,'discipline_id',s.discipline_id,'format',s.format,
 'starts_at',s.starts_at,'ends_at',s.ends_at,'nominal',s.nominal,'maximum',s.nominal,'category_capacities',s.category_capacities,'expected_version',s.version,'assignment_mode',s.assignment_mode,'_touch',false,'_work_calendar_exception',s.work_calendar_exception,
 'resources',coalesce((select jsonb_agg(jsonb_build_object('kind',b.resource_kind,'id',b.resource_id) order by b.resource_kind,b.resource_id) from core.resource_bookings b where b.org_id=org and b.session_id=s.id and b.state='active' and not b.duty_assignment),'[]'::jsonb),
 'assignments',private.legacy_schedule_defaults(org,s.class_id,coalesce((select jsonb_agg(jsonb_build_object('person_id',a.person_id,'duty',a.duty,'agreement_id',a.agreement_id,'origin_class_assignment_id',a.origin_class_assignment_id) order by a.person_id,a.duty) from core.session_assignments a where a.org_id=org and a.session_id=s.id and a.state='active'),'[]'::jsonb),s.assignment_mode='legacy'))
 from core.sessions s where s.org_id=org and s.id=session
$function$;
