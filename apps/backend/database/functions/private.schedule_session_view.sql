CREATE OR REPLACE FUNCTION private.schedule_session_view(org uuid, session uuid, financial boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('id',s.id,'class_id',s.class_id,'format',s.format,'discipline_id',s.discipline_id,
 'starts_at',s.starts_at,'ends_at',s.ends_at,'capacity',private.capacity_view(org,s.id),'state',s.state,'attendance_state',s.attendance_state,'version',s.version,
 'assignments',coalesce((select jsonb_agg(jsonb_build_object('person_id',a.person_id,'duty',a.duty) ||
 case when financial then jsonb_build_object('agreement_id',a.agreement_id) else '{}'::jsonb end order by a.person_id,a.duty)
 from core.session_assignments a where a.org_id=org and a.session_id=s.id and a.state='active'),'[]'::jsonb))
 ||case when financial and private.current_plan_name(org)<>'starter' then jsonb_build_object('instructor_required',
  s.state='planned' and s.attendance_state='open' and not exists(select from core.session_assignments a where a.org_id=org and a.session_id=s.id and a.state='active' and a.duty='instructor' and a.offer_id is not null))
  else '{}'::jsonb end
 ||case when financial and s.class_id is not null then jsonb_build_object('class_assignments',private.schedule_class_views(org,s.class_id),'class_version',(select version from core.classes where org_id=org and id=s.class_id)) else '{}'::jsonb end
 from core.sessions s where s.org_id=org and s.id=session
$function$;
