CREATE OR REPLACE FUNCTION private.management_work_allowed(kind text, org uuid, center uuid, actor uuid, target uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare q core.lesson_requests;s core.sessions;e core.events;a core.crm_activities;app core.public_applications;r jsonb:=jsonb_build_object('org_id',org,'center_id',center);
begin
 if not private.center_accessible(org,center) then return false;end if;
 if kind='lesson_request' then
  select * into q from core.lesson_requests where org_id=org and center_id=center and id=target;
  if q.id is null or not private.lesson_request_actionable(q) or not private.work_alert_recipient(org,center,actor,'pending_request',q.id) then return false;end if;
  r:=r||jsonb_build_object('lesson_request_id',q.id);
  return private.member_summary_enabled(org,array['lesson_request_reject_v1'],r)
   and exists(select 1 from jsonb_array_elements(private.p01_requests_page(r||jsonb_build_object('operation','lesson_request_create_v1','page',jsonb_build_object('limit',1)),org,actor,center)->'items') x where x#>>'{entity,id}'=q.id::text);
 elsif kind='lesson_attendance' then
  select * into s from core.sessions where org_id=org and center_id=center and id=target;
  return s.id is not null and s.state<>'cancelled' and s.attendance_state<>'closed' and s.actual_started_at is not null and s.starts_at<=statement_timestamp()
   and private.work_alert_recipient(org,center,actor,'unclosed_attendance',s.id)
   and private.member_summary_enabled(org,array['attendance_get_v1'],r||jsonb_build_object('session_id',s.id));
 elsif kind='event_attendance' then
  select * into e from core.events where org_id=org and center_id=center and id=target;
  return e.id is not null and e.state in ('published','occurred') and e.attendance_state<>'closed' and e.actual_started_at is not null and e.starts_at<=statement_timestamp()
   and (private.is_manager(org,actor,center) or private.event_assignee(org,actor,e.id))
   and private.member_summary_enabled(org,array['event_attendance_mark_v1'],r||jsonb_build_object('event_id',e.id));
 elsif kind='crm_followup' then
  select * into a from core.crm_activities where org_id=org and center_id=center and id=target;
  if a.id is null or a.kind<>'followup' or a.completed_at is not null or a.due_at is null then return false;end if;
  r:=r||jsonb_build_object('activity_id',a.id,'lead_id',a.lead_id,'person_id',a.person_id);
  if a.lead_id is null then perform private.require_feature(org,'F23');perform private.p05_person_activity_access(org,center,actor,r);
  else
   if not exists(select 1 from core.leads l where l.org_id=org and l.center_id=center and l.id=a.lead_id and l.state='open') then return false;end if;
   perform private.p04_access('crm_activity_save_v1',r-'person_id',org,center,actor);
  end if;
  return private.member_summary_enabled(org,array['crm_activity_save_v1'],r);
 elsif kind='application_review' then
  select * into app from core.public_applications where org_id=org and center_id=center and id=target;
  if app.id is null or app.state<>'pending' then return false;end if;
  r:=r||jsonb_build_object('application_id',app.id);perform private.crm_application_access(r,org,center,actor);
  if not (private.is_org_reader(org,actor) or private.is_manager(org,actor,center) or private.staff_grant(org,actor,center,'crm.daily')) then return false;end if;
  return private.member_summary_enabled(org,array['public_application_review_v1'],r);
 end if;
 return false;
exception when sqlstate 'P0001' then
 if sqlerrm in ('FORBIDDEN','NOT_FOUND','PLAN_FEATURE_UNAVAILABLE','PLAN_LIMIT_REACHED','SUBSCRIPTION_NOT_STARTED','BILLING_OPERATION_RESTRICTED') then return false;end if;raise;
end$function$;
