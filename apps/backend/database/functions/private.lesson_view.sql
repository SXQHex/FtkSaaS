CREATE OR REPLACE FUNCTION private.lesson_view(org uuid, session uuid, financial boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('actual_started_at',s.actual_started_at,'session_id',s.id,'session_version',s.version,'closure_state',s.attendance_state,
 'attendance_window',private.attendance_window(s),'missing_reservation_ids',coalesce((
  select jsonb_agg(v.id order by v.id) from core.reservations v left join core.attendance_entries a on a.org_id=v.org_id and a.reservation_id=v.id
  where v.org_id=org and v.session_id=s.id and v.state='active' and coalesce(a.result,'unmarked')='unmarked'),'[]'::jsonb),
 'revision',coalesce((select max(c.revision) from core.attendance_closures c where c.org_id=org and c.session_id=s.id),0),
 'entries',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('reservation_id',v.id,'person_id',v.person_id,'result',coalesce(a.result,'unmarked'),'blocked_reason',case when financial then a.blocked_reason end,'version',v.version,
 'protected',private.lesson_protected(org,v.id)))||jsonb_build_object('subscriber_number',private.subscriber_number(org,v.person_id),'eligibility_snapshot',case when financial then v.eligibility_snapshot else null end) order by v.person_id,v.id)
 from core.reservations v left join core.attendance_entries a on a.org_id=v.org_id and a.reservation_id=v.id where v.org_id=org and v.session_id=s.id and v.state in('active','completed')),'[]'::jsonb))
 from core.sessions s where s.org_id=org and s.id=session
$function$;
