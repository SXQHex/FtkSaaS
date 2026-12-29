CREATE OR REPLACE FUNCTION private.p05_automation_candidates(org uuid, center uuid, trigger jsonb)
 RETURNS TABLE(person_id uuid, target_id uuid, event_key text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare days int:=(trigger->>'offset_days')::int;policy core.policy_versions;
begin
 if trigger->>'kind'='pending_request' then
  return query select p.value::uuid,q.id,'request:'||q.id::text from core.lesson_requests q cross join jsonb_array_elements_text(trigger->'recipient_person_ids') p(value)
  where q.org_id=org and q.center_id=center and private.lesson_request_actionable(q) and q.created_at+make_interval(days=>days)<=clock_timestamp()
  and private.work_alert_recipient(org,center,p.value::uuid,'pending_request',q.id);return;
 elsif trigger->>'kind'='unclosed_attendance' then
  return query select p.value::uuid,s.id,'attendance:'||s.id::text from core.sessions s cross join jsonb_array_elements_text(trigger->'recipient_person_ids') p(value)
  where s.org_id=org and s.center_id=center and s.state<>'cancelled' and s.attendance_state<>'closed' and s.actual_started_at is not null
  and s.actual_started_at+make_interval(days=>days)<=clock_timestamp() and s.starts_at<=clock_timestamp()
  and private.work_alert_recipient(org,center,p.value::uuid,'unclosed_attendance',s.id);return;
 end if;
 if trigger->>'kind'='lead_followup_due' then
  return query select l.person_id,a.id,'activity:'||a.id::text||':'||a.version::text from core.crm_activities a join core.leads l on l.org_id=a.org_id and l.id=a.lead_id where a.org_id=org and a.center_id=center and l.state='open' and a.completed_at is null and not exists(select 1 from private.p05_automation_activities generated where generated.activity_id=a.id) and a.due_at<=clock_timestamp()+make_interval(days=>days);return;
 end if;
 select * into policy from private.policy_at(org,center,case when trigger->>'kind'='student_inactive' then 'inactive_student_days' else 'entitlement_reminder_days' end,clock_timestamp());
 if policy.id is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 if policy.mandatory and (policy.value->>'value')::int<>days then perform private.fail('FORBIDDEN');end if;
 if trigger->>'kind'='entitlement_expiring' then
  return query select s.person_id,s.id,'sale:'||s.id::text||':'||s.version::text from core.sales s where s.org_id=org and s.center_id=center and s.state='active' and s.valid_until>clock_timestamp() and s.valid_until<=clock_timestamp()+make_interval(days=>days)
  and not exists(select 1 from core.sales n where n.org_id=org and n.previous_sale_id=s.id and n.state='active');
 elsif trigger->>'kind'='student_inactive' then
  return query select cr.person_id,cr.id,'inactive:'||cr.id::text||':'||coalesce(last_seen.at,cr.started_at)::text from private.person_center_relationships cr
  left join lateral(select max(coalesce(s.actual_started_at,s.starts_at)) at from core.attendance_entries a join core.reservations r on r.org_id=a.org_id and r.id=a.reservation_id join core.sessions s on s.org_id=r.org_id and s.id=r.session_id where r.org_id=org and r.center_id=center and r.person_id=cr.person_id and a.result='attended' and r.state='completed') last_seen on true
  where cr.org_id=org and cr.center_id=center and cr.kind='student' and cr.state='active' and coalesce(last_seen.at,cr.started_at)+make_interval(days=>days)<=clock_timestamp();
 end if;
end$function$;
