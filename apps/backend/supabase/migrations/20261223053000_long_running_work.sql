begin;
-- Every write and preview is named for the audit lists or deliberately hidden.
create or replace function private.audit_operation_visibility(op text) returns text language sql immutable set search_path='' as $$
 select case
  when op in ('account_profile_update_v1','account_session_label_v1','account_session_location_record_v1','account_sessions_revoke_v1','account_signup_check_v1',
   'calendar_link_create_v1','calendar_link_rotate_v1','calendar_link_revoke_v1','notification_mark_read_v1','notifications_read_set_v1',
   'outbox_deliver_v1','reminder_schedule_v1','studio_setup_open_v1','platform_invoice_upload_prepare_v1','platform_operator_access_set_v1','platform_owner_set_v1','platform_owner_remove_v1',
   -- The automation run row of the operations list stands for its worker records.
   'automation_run_v1',
   'account_delete_preview_v1','organization_close_preview_v1','organization_delete_preview_v1') then 'hidden'
  when op in ('account_access_accept_v1','account_access_revoke_v1','account_access_send_v1','account_delete_apply_v1','account_delete_cancel_v1','account_link_remove_v1',
   'attendance_block_v1','attendance_close_v1','attendance_correct_apply_v1','attendance_correct_preview_v1','attendance_correction_request_v1','attendance_mark_v1','attendance_start_v1',
   'audit_center_export_v1','automation_save_v1','availability_exception_save_v1','availability_save_v1',
   'center_create_v1','center_discipline_set_v1','center_manager_assign_v1','center_manager_revoke_v1','center_update_v1','class_assignment_set_v1','class_save_v1',
   'collection_correct_apply_v1','collection_correct_preview_v1','collection_record_v1','content_catalog_save_v1','credit_adjust_v1','crm_activity_save_v1','debt_adjust_v1','discipline_save_v1',
   'document_accept_v1','document_publication_preview_v1','document_upload_prepare_v1','document_version_publish_v1','entitlement_extend_v1',
   'event_actual_start_correct_v1','event_actual_start_record_v1','event_attendance_close_v1','event_attendance_correct_v1','event_attendance_mark_v1','event_cancel_apply_v1','event_cancel_preview_v1',
   'event_complete_v1','event_duty_verify_v1','event_payment_prepare_v1','event_publish_v1','event_register_v1','event_registration_cancel_v1','event_registration_preview_v1','event_save_v1',
   'file_upload_complete_v1','freeze_apply_v1','freeze_cancel_apply_v1','freeze_cancel_preview_v1','freeze_end_apply_v1','freeze_end_preview_v1','freeze_preview_v1',
   'import_apply_v1','import_preview_v1','import_rows_process_v1','import_upload_prepare_v1',
   'instructor_agreement_accept_v1','instructor_agreement_publish_v1','instructor_offer_decide_v1','instructor_offer_send_v1','instructor_payment_correct_v1','instructor_payment_record_v1',
   'lead_convert_v1','lead_save_v1','lesson_request_accept_alternative_v1','lesson_request_approve_v1','lesson_request_create_v1','lesson_request_offer_alternative_v1','lesson_request_reject_v1','lesson_request_withdraw_v1',
   'manager_self_assign_center_v1','negative_limit_set_v1','negcredit_valuation_set_v1','org_manager_assign_v1','org_manager_revoke_v1',
   'notification_dispatch_retry_v1','notification_preferences_set_v1',
   'organization_billing_tax_set_v1','organization_export_start_v1','organization_close_apply_v1','organization_create_v1','organization_delete_apply_v1','organization_reopen_v1','organization_update_v1',
   'permission_set_v1','person_create_v1','person_discipline_set_v1','person_merge_apply_v1','person_merge_approve_v1','person_merge_preview_v1','person_update_v1',
   'platform_invoice_publish_v1','platform_organization_suspension_set_v1','policy_publish_v1','privacy_execute_v1','product_publish_v1','product_state_set_v1','program_apply_v1','program_preview_v1',
   'public_application_review_v1','public_application_submit_v1','publication_set_v1','replacement_session_create_v1','report_build_v1','report_export_start_v1','request_expire_v1',
   'reservation_cancel_v1','reservation_capacity_override_v1','reservation_create_v1','reservation_impact_apply_v1','reservation_impact_preview_v1',
   'role_assign_v1','role_revoke_preview_v1','role_revoke_v1','room_save_v1',
   'saas_grace_extend_v1','saas_payment_submit_v1','saas_payment_verify_v1','sale_apply_v1','sale_change_apply_v1','sale_change_preview_v1','sale_preview_v1','sale_refund_apply_v1','sale_refund_preview_v1',
   'sale_renew_apply_v1','sale_renew_preview_v1','sale_terminate_apply_v1','sale_terminate_preview_v1','seat_offer_accept_v1','seat_offer_expire_v1','seat_offer_issue_v1','seat_offer_reject_v1','segment_save_v1',
   'session_assignment_set_v1','session_cancel_apply_v1','session_cancel_preview_v1','session_capacity_set_v1','session_change_apply_v1','session_change_preview_v1','session_create_v1',
   'settings_reset_apply_v1','settings_reset_preview_v1','settings_update_v1','settlement_authority_set_v1','settlement_delegation_set_v1','settlement_request_decide_v1','settlement_request_submit_v1','settlement_request_withdraw_v1',
   'student_activate_v1','student_credit_offset_v1','student_credit_refund_v1','student_deactivate_v1',
   'subscription_boundary_apply_v1','subscription_change_cancel_v1','subscription_downgrade_request_v1','subscription_period_change_request_v1','subscription_renewal_set_v1','subscription_upgrade_quote_v1',
   'trial_offer_create_v1','trial_registration_confirm_v1','waitlist_join_v1','waitlist_leave_v1') then 'shown'
 end
$$;

-- XREQ-104 A, C, D1 and E: the operations list holds only work that goes on by
-- itself, and every audit row carries its reason and its place in that list.
create function private.audit_request_reason(p_request jsonb) returns text language sql immutable set search_path='' as $$
 select coalesce(nullif(btrim(p_request->>'reason'),''),nullif(btrim(p_request#>>'{request,reason}'),''),nullif(btrim(p_request#>>'{change,reason}'),''),nullif(btrim(p_request#>>'{work_calendar_exception,reason}'),''),
  -- One command can correct or mark several people, each with its own reason.
  (select string_agg(x.reason,'; ' order by x.n) from (select btrim(e->>'reason') reason,min(n) n
   from jsonb_array_elements(case when jsonb_typeof(p_request->'corrections')='array' then p_request->'corrections' when jsonb_typeof(p_request->'entries')='array' then p_request->'entries' else '[]' end) with ordinality z(e,n)
   where nullif(btrim(e->>'reason'),'') is not null group by 1) x))
$$;
-- An applying command names its preview; the reason was given there.
create function private.audit_command_reason(p_org uuid,r jsonb) returns text language sql stable set search_path='' as $$
 select coalesce(private.audit_request_reason(r),(select coalesce(private.audit_request_reason(x.payload),private.audit_request_reason(x.payload->'request'),private.audit_request_reason(c.request),private.audit_request_reason(l.payload))
  from (select coalesce(r#>>'{preview,id}',r#>>'{impact_approval,id}',r#>>'{impact_approval,preview,id}')::uuid id) p
  left join (core.previews v join private.preview_payloads x on x.preview_id=v.id) on v.id=p.id and v.org_id=p_org
  left join private.p06_previews c on c.preview_id=p.id and c.org_id=p_org left join private.p07_lifecycle_previews l on l.id=p.id and l.org_id=p_org))
$$;
-- Older rows were written without the reason; their command still names it.
create function private.audit_recorded_reason(e core.audit_events) returns text language sql stable set search_path='' as $$
 select coalesce(e.reason,e.diff#>>'{request,reason}',(select private.audit_command_reason(e.org_id,c.request) from private.p06_contexts c where c.receipt_id=e.operation_id and c.org_id=e.org_id),
  case when e.action='event_cancel_apply_v1' then (select private.audit_request_reason(x.payload) from core.previews v join private.preview_payloads x on x.preview_id=v.id
   where v.org_id=e.org_id and v.operation=e.action and v.state='applied' and v.dependencies#>>'{versions,0,entity,id}'=e.subject_id::text order by v.created_at desc,v.id desc limit 1) end)
$$;

do $patch$
declare target regprocedure;pairs text[][];pair text[];body text;
begin
 for target,pairs in values
 ('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure,array[
  [$a$else r->>'reason' end,operation_id$a$,$b$else private.audit_command_reason(org,r) end,operation_id$b$],
  [$a$  terms:=private.p05_notifications(p_operation,r,org,center,person,operation_id,p_ids);$a$,$b$  if p_operation='notification_preferences_set_v1' then
   -- Without a stored choice only the mandatory in-app messages are on.
   audit_delta:=jsonb_build_object('changes',jsonb_build_array(jsonb_build_object('field','channel','old_value',null,'new_value',r->'channel'),jsonb_build_object('field','purpose','old_value',null,'new_value',r->'purpose'),
    jsonb_build_object('field','enabled','old_value',coalesce((select p.enabled from core.notification_preferences p where p.org_id=org and p.person_id=person and p.channel=r->>'channel' and p.purpose=r->>'purpose'),r->>'channel'='in_app' and r->>'purpose'='transactional'),'new_value',r->'enabled')));
  end if;
  terms:=private.p05_notifications(p_operation,r,org,center,person,operation_id,p_ids);$b$],
  [$a$ if p_operation='management_state_get_v1' and r->>'operation' in ('account_delete_preview_v1','organization_close_preview_v1'$a$,$b$ if p_operation='tracking_directory_get_v1' and center is not null then
  -- While the organization is being erased its Owner can still follow the erasure.
  select l.person_id into person from core.organizations o join core.account_links l on l.org_id=o.id and l.person_id=o.owner_person_id and l.account_id=actor.id and l.state='active' and l.verified_at is not null
  where o.id=org and o.state='deletion_pending';
  if person is not null then return jsonb_build_object('ok',true,'data',private.tracking_directory(r,org,center,person,actor.id,usr.id,p_session_id,p_ids),'trace_id',trace);end if;
 end if;
 if p_operation='management_state_get_v1' and r->>'operation' in ('account_delete_preview_v1','organization_close_preview_v1'$b$]]),
 ('private.audit_preview_details(text,uuid,uuid,jsonb,jsonb)',array[[$a$'reason',nullif(btrim(coalesce(r->>'reason',res#>>'{merge_summary,reason}')),'')$a$,$b$'reason',coalesce(private.audit_request_reason(r),nullif(btrim(res#>>'{merge_summary,reason}'),''))$b$]]),
 ('private.audit_subject_scope(uuid,uuid,text,uuid)',array[
  [$a$ when p_table in ('people','account_links') then$a$,$b$ when p_table in ('people','account_links','notification_preferences') then$b$],
  [$a$  else select x.person_id into pid from core.account_links x$a$,$b$  elsif p_table='notification_preferences' then select x.person_id into pid from core.notification_preferences x where x.org_id=p_org and x.id=p_id;
  else select x.person_id into pid from core.account_links x$b$]]),
 ('private.audit_subject_label(uuid,text,uuid)',array[[$a$ when 'people' then person_id:=p_id;$a$,$b$ when 'people' then person_id:=p_id;
 when 'notification_preferences' then select x.person_id into person_id from core.notification_preferences x where x.org_id=p_org and x.id=p_id;$b$]]),
 ('private.tracking_operation_module(text)',array[[$a$'{"account_get_v1":"M02",$a$,$b$'{"organization_export_start_v1":"M01","notification_dispatch_retry_v1":"M10","audit_center_export_v1":"X","account_get_v1":"M02",$b$]]),
 ('private.tracking_job_result(private.p06_jobs,text,uuid)',array[[$a$'report-'||j.id::text||'.csv'$a$,$b$private.work_export_filename(j.report_kind,j.id)$b$]]),
 ('private.audit_event_details(uuid,uuid,jsonb,boolean)',array[[$a$  else fresh:=private.audit_saved_changes(e);end case;$a$,$b$  when 'notification_preferences_set_v1' then
   -- Older rows kept only the choice they belong to and, for a while, its request.
   select jsonb_build_array(jsonb_build_object('field','channel','old_value',null,'new_value',x.channel),jsonb_build_object('field','purpose','old_value',null,'new_value',x.purpose))
    ||coalesce((select jsonb_build_array(jsonb_build_object('field','enabled','old_value',null,'new_value',c.request->'enabled')) from private.p06_contexts c where c.receipt_id=e.operation_id and c.org_id=e.org_id and jsonb_typeof(c.request->'enabled')='boolean'),'[]')
   into fresh from core.notification_preferences x where x.org_id=p_org and x.id=e.subject_id;
  else fresh:=private.audit_saved_changes(e);end case;$b$]]),
 ('private.audit_job_outcome(uuid,text,uuid)',array[
  [$a$p_action not in ('import_apply_v1','report_export_start_v1')$a$,$b$p_action not in ('import_apply_v1','report_export_start_v1','organization_export_start_v1','report_build_v1')$b$],
  [$a$ if p_action='report_export_start_v1' then$a$,$b$ if p_action in ('report_export_start_v1','organization_export_start_v1','report_build_v1') then$b$]]),
 ('private.audit_listed_details(uuid,uuid,text,uuid,jsonb,boolean)',array[[$a$ outcome:=private.audit_job_outcome(p_org,p_action,p_subject);$a$,$b$ outcome:=private.audit_job_outcome(p_org,p_action,p_subject);
 if p_action='audit_center_export_v1' then
  -- The row names its center; the file and its row count belong to the job.
  select outcome||jsonb_build_object('job_result',case q.state when 'succeeded' then 'complete' when 'failed' then 'failed' end),
   case when q.state='succeeded' then details||jsonb_build_object('effects',jsonb_build_object('rows_exported',c.progress_count)) else details end into outcome,details
  from (select 1) one left join core.audit_events e on e.org_id=p_org and e.id=p_id left join private.p06_jobs c on c.org_id=p_org and c.job_id=(e.diff->>'job_id')::uuid
  left join core.outbox_jobs q on q.org_id=p_org and q.id=c.job_id;
 end if;$b$]])
 loop
  body:=pg_get_functiondef(target);
  foreach pair slice 1 in array pairs loop
   if length(body)-length(replace(body,pair[1],''))<>length(pair[1]) then raise exception 'WORK_ANCHOR %: %',target,left(pair[1],80);end if;
   body:=replace(body,pair[1],pair[2]);
  end loop;
  execute body;
 end loop;
end$patch$;

create function private.tracking_person_account(p_org uuid,p_person uuid) returns uuid language sql stable set search_path='' as $$
 select l.account_id from core.account_links l where l.org_id=p_org and l.person_id=p_person order by l.state='active' desc,l.created_at desc,l.id limit 1
$$;
create function private.tracking_job_event(p_org uuid,p_operation text,p_phase text,p_job uuid) returns uuid language sql stable set search_path='' as $$
 select e.id from core.audit_events e where e.org_id=p_org and e.subject_id=p_job
  and (p_operation='import_rows_process_v1' and p_phase='apply' and e.subject_table='import_jobs' and e.action='import_apply_v1'
   or p_operation='report_build_v1' and e.subject_table='report_jobs' and e.action in ('report_export_start_v1','organization_export_start_v1')) order by e.created_at,e.id limit 1
$$;
create function private.audit_automation_runs(p_org uuid,p_center uuid,p_reader boolean,p_ids uuid[]) returns table(id uuid,created_at timestamptz,automation_id uuid,initiator_person_id uuid) language sql stable set search_path='' as $$
 select g.id,g.created_at,g.automation_id,g.initiator_person_id from private.automation_job_runs g
 where p_reader and g.org_id=p_org and g.center_id=p_center and (p_ids is null or g.id=any(p_ids)) and private.center_accessible(p_org,g.center_id) and exists(select 1 from private.p05_jobs j where j.org_id=g.org_id and j.run_id=g.id)
$$;

-- The kinds that came with the tracked set, already limited to what the reader may see.
create function private.tracking_work(p_org uuid,p_center uuid,p_actor uuid,p_account uuid,p_kinds text[])
 returns table(kind text,id uuid,created_at timestamptz,operation text,state text,expires_at timestamptz,progress_count bigint,total_count bigint,safe_error_code text,next_attempt_at timestamptz,result_reference jsonb,
  subject_table text,subject_id uuid,scope text,own boolean,account_id uuid,person_id uuid,audit_event_id uuid,can_retry boolean,details jsonb,cards text[])
 language plpgsql stable set search_path='' as $$
#variable_conflict use_column
declare org_reader boolean:=private.is_org_reader(p_org,p_actor);manager boolean:=private.is_manager(p_org,p_actor,p_center);center_viewer boolean;
begin
 if cardinality(p_kinds)=0 then return;end if;
 center_viewer:=org_reader or manager;
 if p_kinds && array['audit_export','organization_export'] then
  return query select k.kind,q.id,q.created_at,case k.kind when 'audit_export' then 'audit_center_export_v1' else 'organization_export_start_v1' end,q.state,null::timestamptz,c.progress_count,c.total_count,c.safe_error_code,
   case when q.state in ('pending','retry_wait') then q.next_attempt_at end,c.result_reference,'report_jobs'::text,q.id,case k.kind when 'audit_export' then 'center' else 'organization' end,c.account_id=p_account,c.account_id,c.person_id,
   coalesce(private.tracking_job_event(p_org,c.operation,c.phase,q.id),(select e.id from core.audit_events e where e.org_id=p_org and e.action='audit_center_export_v1' and e.subject_id=c.center_id and e.diff->>'job_id'=q.id::text limit 1)),
   f.extra->>'retry_mode'='report_export',f.extra||jsonb_build_object('attempts',q.attempts,'max_attempts',3),
   array_remove(array[case when f.extra->>'retry_mode'='report_export' then 'attention' end,case when q.state in ('pending','running') then 'running' end,case when q.state='retry_wait' then 'retry' end,case when q.state='succeeded' then 'completed' end],null)
  from private.p06_jobs c join core.outbox_jobs q on q.org_id=c.org_id and q.id=c.job_id
  cross join lateral (select case private.work_export_kind(c.request) when 'audit_log' then 'audit_export' when 'organization_data' then 'organization_export' end kind) k
  -- A former Owner's failed export is not the new Owner's to run again.
  cross join lateral (select case when k.kind='organization_export' and c.account_id<>p_account then x||'{"retry_mode":"none"}' else x end extra from private.tracking_job_result(c,q.state,p_actor) x) f
  where c.org_id=p_org and c.operation='report_build_v1' and k.kind=any(p_kinds) and case k.kind when 'audit_export' then c.center_id=p_center and (center_viewer or c.account_id=p_account) else exists(select 1 from core.organizations o where o.id=p_org and o.owner_person_id=p_actor) end;
 end if;
 if 'notification_dispatch'=any(p_kinds) and center_viewer then
  return query select 'notification_dispatch'::text,d.id,d.created_at,coalesce(e.action,case d.kind when 'session_cancelled' then 'session_cancel_apply_v1' when 'event_cancelled' then 'event_cancel_apply_v1' else 'session_change_apply_v1' end),
   v.view->>'state',null::timestamptz,(v.view->>'recipient_count')::bigint-(v.view->>'email_pending_count')::bigint,(v.view->>'recipient_count')::bigint,null::text,null::timestamptz,null::jsonb,
   d.subject_table,d.subject_id,'center'::text,coalesce(e.actor_account_id=p_account,false),e.actor_account_id,e.actor_person_id,e.id,manager and (v.view->>'retryable_count')::int>0,jsonb_build_object('notification_dispatch',v.view),
   array[case v.view->>'state' when 'running' then 'running' when 'succeeded' then 'completed' else 'attention' end]
  from private.notification_dispatches d join private.notification_dispatch_views(array(select x.id from private.notification_dispatches x where x.org_id=p_org and x.center_id=p_center)) v on v.dispatch_id=d.id
  left join lateral (select x.id,x.action,x.actor_account_id,x.actor_person_id from core.audit_events x where x.org_id=p_org and x.operation_id=d.operation_id order by x.created_at,x.id limit 1) e on true
  where d.org_id=p_org and d.center_id=p_center;
 end if;
 if 'account_deletion'=any(p_kinds) and center_viewer then
  return query select 'account_deletion'::text,d.id,d.requested_at,'account_delete_apply_v1'::text,v.view->>'state',null::timestamptz,null::bigint,null::bigint,v.view->>'reason',(v.view->>'next_attempt_at')::timestamptz,null::jsonb,
   'people'::text,d.person_id,s.relation,false,null::uuid,d.person_id,(select e.id from core.audit_events e where e.org_id=p_org and e.subject_table='people' and e.subject_id=d.person_id and e.action='account_delete_apply_v1' and e.created_at>=d.requested_at order by e.created_at,e.id limit 1),
   false,jsonb_build_object('account_deletion',v.view),private.deletion_cards(v.view->>'state')
  from private.organization_account_deletions d cross join lateral (select private.organization_account_deletion_view(d) view) v cross join lateral private.audit_subject_scope(p_org,p_center,'people',d.person_id) s
  where d.org_id=p_org and private.audit_scope_readable(s.relation,s.gate,org_reader,manager,false,false);
 end if;
 if 'organization_deletion'=any(p_kinds) and exists(select 1 from core.organizations o where o.id=p_org and o.owner_person_id=p_actor) then
  return query select 'organization_deletion'::text,p.id,p.requested_at,'organization_delete_apply_v1'::text,v.view->>'state',null::timestamptz,(select count(*) from jsonb_array_elements(v.view->'steps') x where x->>'state'='completed'),jsonb_array_length(v.view->'steps')::bigint,
   v.view->>'reason',(v.view->>'next_attempt_at')::timestamptz,null::jsonb,'organizations'::text,p_org,'organization'::text,p.requester_account_id=p_account,p.requester_account_id,p_actor,
   (select e.id from core.audit_events e where e.org_id=p_org and e.action='organization_delete_apply_v1' and e.subject_id=p.id limit 1),false,
   jsonb_build_object('organization_deletion',v.view-'cancellable_until'||jsonb_build_object('support_reference',upper(right(replace(p.id::text,'-',''),12)))),private.deletion_cards(v.view->>'state')
  from core.privacy_requests p cross join lateral (select private.erasure_progress(p.id,true) view) v where p.org_id=p_org and p.kind='organization_delete' and v.view is not null;
 end if;
end$$;
create function private.deletion_cards(p_state text) returns text[] language sql immutable set search_path='' as $$
 select array_remove(array[case p_state when 'stuck' then 'attention' when 'retry_wait' then 'retry' when 'completed' then 'completed' when 'cancelled' then null else 'running' end],null)
$$;

-- Several announcements of one command read as one sum on its audit row.
create function private.notification_dispatch_total(p_org uuid,p_operation uuid,p_names boolean) returns jsonb language sql stable set search_path='' as $$
 with views as (select x.view->>'kind' kind,x.view v from private.notification_dispatch_views(array(select d.id from private.notification_dispatches d where d.org_id=p_org and d.operation_id=p_operation)) x),
 sums as (select k.key,sum((v.v->>k.key)::bigint) n from views v cross join unnest(array['recipient_count','in_app_count','email_delivered_count','email_pending_count','email_failed_count','email_off_count','email_unavailable_count','retryable_count']) k(key) group by 1)
 select jsonb_build_object('kind',(select min(kind) from views),'state',case when bool_or(v->>'state'='running') then 'running' when bool_and(v->>'state'='succeeded') then 'succeeded' when bool_and(v->>'state'='failed') then 'failed' else 'partial' end,
   'failed_recipients',case when p_names then coalesce((select jsonb_agg(x order by x->>'display_name',x->>'person_id') from views w cross join lateral jsonb_array_elements(w.v->'failed_recipients') x),'[]') else '[]' end)
  ||(select jsonb_object_agg(key,n) from sums) from views having count(*)>0
$$;
-- Where an audit row's work is listed, for a reader who sees that list's row too.
create function private.audit_tracking_link(p_org uuid,p_center uuid,p_id uuid,p_action text,p_account uuid,p_org_reader boolean,p_manager boolean) returns jsonb language plpgsql stable set search_path='' as $$
declare e core.audit_events;items jsonb:='[]';sent jsonb;run private.automation_job_runs;viewer boolean:=p_org_reader or p_manager;
begin
 if p_action='automation_run_v1' then
  select * into run from private.automation_job_runs g where g.org_id=p_org and g.id=p_id;
  return jsonb_build_object('tracking_items',jsonb_build_array(jsonb_build_object('kind','automation_run','id',p_id)),'notification_dispatch',null,'automation_run',private.automation_run_view(run));
 end if;
 if p_action like '%\_v1' then select * into e from core.audit_events a where a.org_id=p_org and a.id=p_id;end if;
 if e.id is not null then
  if e.action in ('import_apply_v1','report_export_start_v1','organization_export_start_v1','report_build_v1','audit_center_export_v1') then
   select coalesce(jsonb_agg(jsonb_build_object('kind',case private.work_export_kind(c.request) when 'audit_log' then 'audit_export' when 'organization_data' then 'organization_export' else 'job' end,'id',c.job_id)),'[]') into items
   from private.p06_jobs c where c.org_id=p_org and c.job_id=case when e.action='audit_center_export_v1' then (e.diff->>'job_id')::uuid else e.subject_id end
    and case when private.work_export_kind(c.request)='organization_data' then exists(select 1 from core.organizations o join core.account_links l on l.org_id=o.id and l.person_id=o.owner_person_id and l.state='active' where o.id=p_org and l.account_id=p_account) else c.center_id=p_center and (viewer or c.account_id=p_account) end;
  elsif viewer and e.action in ('account_delete_apply_v1','account_delete_cancel_v1','privacy_execute_v1') then
   select coalesce(jsonb_agg(jsonb_build_object('kind','account_deletion','id',x.id)),'[]') into items from (select d.id from private.organization_account_deletions d
    where d.org_id=p_org and d.person_id=e.subject_id and d.requested_at<=e.created_at order by d.requested_at desc,d.id desc limit 1) x;
  elsif viewer and e.action='automation_save_v1' and e.diff#>'{facts,changes}' @> '[{"field":"automation_command","new_value":"run_now"}]' then
   select coalesce(jsonb_agg(jsonb_build_object('kind','automation_run','id',x.id)),'[]') into items from (select g.id from private.automation_job_runs g
    where g.org_id=p_org and g.center_id=p_center and g.automation_id=e.subject_id and g.initiator_person_id=e.actor_person_id and g.created_at>=e.created_at and g.created_at<e.created_at+interval '1 minute' order by g.created_at,g.id limit 1) x;
  elsif viewer then
   select coalesce(jsonb_agg(jsonb_build_object('kind','notification_dispatch','id',d.id) order by d.id),'[]') into items from private.notification_dispatches d
   where d.org_id=p_org and d.center_id=p_center and (d.operation_id=e.operation_id or e.action='notification_dispatch_retry_v1' and d.id=(e.diff->>'dispatch_id')::uuid);
  end if;
  if e.operation_id is not null then sent:=private.notification_dispatch_total(p_org,case when e.action='notification_dispatch_retry_v1' then (select d.operation_id from private.notification_dispatches d where d.org_id=p_org and d.id=(e.diff->>'dispatch_id')::uuid) else e.operation_id end,viewer);end if;
 end if;
 return jsonb_build_object('tracking_items',items,'notification_dispatch',sent,'automation_run',null);
end$$;

CREATE OR REPLACE FUNCTION private.tracking_directory(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid, p_auth uuid, p_session uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb;summary jsonb;stamp timestamptz:=statement_timestamp();bounds private.offset_page_cursor;descending boolean;manager boolean;starter boolean;shown text;
 recent timestamptz:=statement_timestamp()-interval '30 days';org_reader boolean;center_viewer boolean;staff_reader boolean;finance boolean;import_viewer boolean:=false;import_writer boolean;actions text[];pattern text;deleting boolean;kinds text[]:=array['audit_export','organization_export','notification_dispatch','account_deletion','organization_deletion'];code_query text;starts timestamptz;ends timestamptz;
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;
 -- An organization that is being erased answers its Owner with that one row.
 deleting:=exists(select 1 from core.organizations o where o.id=p_org and o.state in ('deletion_pending','deleted'));
 if not deleting then perform private.assert_center(p_org,p_center);end if;
 starts:=(r#>>'{interval,starts_at}')::timestamptz;ends:=(r#>>'{interval,ends_at}')::timestamptz;
 if r?'interval' and starts>=ends then perform private.fail('VALIDATION_FAILED');end if;
 if r?'query_actions' then
  if r->>'query' is null or jsonb_typeof(r->'query_actions')<>'array' then perform private.fail('VALIDATION_FAILED');end if;
  select array_agg(x) into actions from jsonb_array_elements_text(r->'query_actions') x;
 end if;
 pattern:='%'||(r->>'query')||'%';
 -- The short code a row is shown with is the end of its id.
 code_query:=lower(regexp_replace(btrim(r->>'query'),'^(#|op-)','','i'));
 if code_query !~ '^[0-9a-f]{4,32}$' then code_query:=null;end if;
 descending:=private.audit_page_sort(r->'page')='created_at_desc';
 manager:=private.is_manager(p_org,p_actor,p_center);
 org_reader:=private.is_org_reader(p_org,p_actor);
 -- Managers of the center and organization readers see every row of the center,
 -- staff with report.read the rows their grants cover, everyone else their own.
 center_viewer:=manager or org_reader;
 staff_reader:=not center_viewer and private.p06_granted(p_org,p_actor,p_center,'report.read');
 finance:=center_viewer or private.p06_granted(p_org,p_actor,p_center,'finance.read');
 if staff_reader then import_viewer:=private.tracking_import_viewer(p_org,p_center,p_actor,false);end if;
 import_writer:=private.tracking_import_viewer(p_org,p_center,p_actor,true);
 starter:=private.current_plan_name(p_org) is not distinct from 'starter';
 -- The tracked set and the kinds added with it count themselves; the older
 -- reads count the whole directory unless the caller asks only for its own kind.
 shown:=case when deleting then 'organization_deletion' when r->>'kind'='tracked' or r->>'kind'=any(kinds) or r->>'summary_scope'='kind' then coalesce(r->>'kind','all') else 'all' end;
 bounds:=private.offset_page_bounds((r->'page')-'sort',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,
  'request',case when descending then r-'page'-'request_id'||jsonb_build_object('sort','created_at_desc') else r-'page'-'request_id' end)::text,'sha256'),'hex'));
 with receipts as materialized (
  select q.id,q.created_at,q.state,q.result_expires_at,q.business_reference,c.operation,c.request,c.subject,c.account_id,
   a.id event_id,a.actor_person_id
  from private.p06_contexts c join core.operation_receipts q on q.id=c.receipt_id and q.org_id is not distinct from c.org_id
  left join lateral (select e.id,e.actor_person_id from core.audit_events e where e.operation_id=c.receipt_id and e.org_id is not distinct from c.org_id order by coalesce(e.id,e.id) limit 1) a on true
  where shown in ('all','operation') and c.org_id=p_org and (center_viewer or staff_reader or c.account_id=p_account)
   and private.audit_operation_visibility(c.operation) is distinct from 'hidden'
   and (not r?'interval' or q.created_at>=starts and q.created_at<ends)
 ), events as materialized (
  select x.* from private.audit_visible_events(p_org,p_center,p_actor,(select array_agg(q.event_id) from receipts q where q.event_id is not null)) x where not (x.deleted and x.scope='organization')
 ), previews as materialized (
  -- The short-lived request copy is erased after expiry; the preview's record stays
  -- listed as long as a receipt does. Without that copy only its own viewers read it.
  select p.id,p.created_at,p.state,(p.record->>'expires_at')::timestamptz expires_at,p.record->>'operation' operation,c.request,p.actor_account_id account_id,
   p.record->>'subject_table' subject_table,(p.record->>'subject_id')::uuid subject_id,'center'::text scope,p.record
  from core.previews p left join private.p06_previews c on c.org_id=p.org_id and c.preview_id=p.id
  where shown in ('all','preview') and p.org_id=p_org and p.record is not null and p.record->>'center_id'=p_center::text and p.created_at>recent
   and (center_viewer or staff_reader or p.actor_account_id=p_account) and private.audit_operation_visibility(p.record->>'operation') is distinct from 'hidden'
   and (not r?'interval' or p.created_at>=starts and p.created_at<ends)
  union all
  select p.id,p.created_at,p.state,c.expires_at,c.operation,c.request,c.account_id,s.subject_table,s.subject_id,'center',null::jsonb
  from private.p06_previews c join core.previews p on p.org_id=c.org_id and p.id=c.preview_id and p.record is null
  left join lateral private.audit_attempt_subject(c.operation,c.request) s on true
  where shown in ('all','preview') and c.org_id=p_org and c.request->>'center_id'=p_center::text and (center_viewer or staff_reader or c.account_id=p_account)
   and private.audit_operation_visibility(c.operation) is distinct from 'hidden'
   and (not r?'interval' or p.created_at>=starts and p.created_at<ends)
  union all
  select x.id,x.created_at,x.state,x.expires_at,'settings_reset_preview_v1',null,x.account_id,case when x.scope='center' then 'centers' else 'organizations' end,case when x.scope='center' then p_center else p_org end,x.scope,x.record
  from private.audit_settings_previews(p_org,p_center,recent) x
  where shown in ('all','preview') and (x.scope='center' and center_viewer or x.scope='organization' and org_reader)
   and (not r?'interval' or x.created_at>=starts and x.created_at<ends)
 ), preview_scopes as materialized (
  select s.subject_table,s.subject_id,x.relation,x.gate from (select distinct p.subject_table,p.subject_id from previews p where p.subject_id is not null) s
  cross join lateral private.audit_subject_scope(p_org,p_center,s.subject_table,s.subject_id) x
 ), work as materialized (
  select w.* from private.tracking_work(p_org,p_center,p_actor,p_account,case when shown='tracked' then kinds when shown=any(kinds) then array[shown] else '{}' end) w
  where not r?'interval' or w.created_at>=starts and w.created_at<ends
 ), base as materialized (
  -- granted rows follow from the viewer's own scope; the rest are the caller's own
  -- records and still pass the original command's live authorization.
  select 'operation'::text kind,q.id,q.operation,q.request,q.account_id=p_account own,v.event_id is not null granted,
   coalesce(v.subject_table,q.subject) subject_table,coalesce(v.subject_id,q.business_reference) subject_id,coalesce(v.scope,'center') scope,coalesce(v.deleted,false) deleted,v.settings_sections,
   q.event_id audit_event_id,q.account_id,coalesce(q.actor_person_id,private.tracking_actor_person(p_org,q.account_id)) person_id
  from receipts q left join events v on v.event_id=q.event_id
  where v.event_id is not null or q.account_id=p_account and q.request->>'center_id'=p_center::text
  union all
  select 'preview',p.id,p.operation,p.request,p.account_id=p_account,case when p.operation='settings_reset_preview_v1' then true
    else center_viewer or staff_reader and private.audit_scope_readable(s.relation,s.gate,false,false,finance,import_viewer) and (finance or p.operation not like 'sale\_%') end,
   p.subject_table,p.subject_id,p.scope,false,p.record->'settings_sections',null,p.account_id,private.tracking_actor_person(p_org,p.account_id)
  from previews p left join preview_scopes s on s.subject_table=p.subject_table and s.subject_id=p.subject_id
  union all
  select 'job',q.id,c.operation,null,c.account_id=p_account,center_viewer or staff_reader and import_viewer and c.operation='import_rows_process_v1',
   case when c.operation='report_build_v1' then 'report_jobs' else 'import_jobs' end,q.id,'center',false,null,private.tracking_job_event(p_org,c.operation,c.phase,q.id),c.account_id,coalesce(c.person_id,private.tracking_actor_person(p_org,c.account_id))
  from private.p06_jobs c join core.outbox_jobs q on q.org_id=c.org_id and q.id=c.job_id
  where shown in ('all','tracked','job') and c.org_id=p_org and c.center_id=p_center and private.work_export_kind(c.request) is null
   -- Reading an uploaded file is the import's preview, not its run.
   and (shown<>'tracked' or c.phase in ('apply','report')) and (center_viewer or staff_reader or c.account_id=p_account)
   and (not r?'interval' or q.created_at>=starts and q.created_at<ends)
  union all
  select w.kind,w.id,w.operation,null,w.own,true,w.subject_table,w.subject_id,w.scope,false,null,w.audit_event_id,w.account_id,w.person_id from work w
 ), named as materialized (
  -- A search reads the shown names; other pages name only the rows they return.
  select b.*,m.matched from base b cross join lateral (select case when r->>'query' is null then true else
   b.operation ilike pattern or b.operation=any(actions) or b.id::text=r->>'query' or b.subject_id::text=r->>'query'
   or code_query is not null and replace(b.id::text,'-','') like '%'||code_query
   or exists(select 1 from core.people p where p.org_id=p_org and p.id=private.p07_person_root(p_org,b.person_id) and p.display_name ilike pattern)
   or exists(select 1 from private.audit_subject_label(p_org,b.subject_table,b.subject_id) l left join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,l.person_id)
    where l.title ilike pattern or p.display_name ilike pattern) end matched offset 0) m
  where (b.granted or b.own) and m.matched
 ), candidates as materialized (
  select b.kind,b.id,b.operation,b.request,private.tracking_authorization_scope(b.operation,b.request,manager,starter) scope from named b where not b.granted and b.kind in ('operation','preview') and b.request is not null
 ), scopes as materialized (
  select distinct on (operation,scope) operation,scope,request from candidates order by operation,scope,id
 ), decisions as materialized (
  select operation,scope,private.tracking_original_allowed(operation,request,p_auth,p_session,ids) allowed from scopes
 ), authorized as materialized (
  select b.* from named b where b.granted
  union all
  select b.* from named b join candidates c on c.kind=b.kind and c.id=b.id join decisions d on d.operation=c.operation and d.scope=c.scope and d.allowed
  union all
  select b.* from named b where not b.granted and b.kind='job' and private.import_discovery_job_allowed(jsonb_build_object('job_id',b.id),p_org,p_center,p_actor,p_account)
 ), entries as (
  select q.id,q.created_at,'operation'::text kind,q.operation,
   case when q.result_expires_at<=stamp then 'result_expired' else q.state end state,q.state native_state,
   q.result_expires_at expires_at,null::bigint progress_count,null::bigint total_count,null::text safe_error_code,
   null::timestamptz next_attempt_at,case when q.result_expires_at>stamp then private.tracking_reference(q.subject,q.business_reference) end result_reference,
   null::private.p06_jobs job,'{}'::jsonb details,null::text[] work_cards
  from receipts q where q.id in (select a.id from authorized a where a.kind='operation')
  union all
  select p.id,p.created_at,'preview',p.operation,case when p.state='current' and p.expires_at<=stamp then 'expired' else p.state end,p.state,
   p.expires_at,null,null,null,null,null,null,
   case when p.operation='import_preview_v1' then coalesce((select jsonb_build_object('import_source',s||jsonb_build_object('rerun_available',import_writer and p.account_id=p_account and (s->>'rerun_available')::boolean))
    from private.tracking_import_source(p_org,p_center,p.account_id,p.request) s),'{}') else '{}' end,null
  from previews p where p.id in (select a.id from authorized a where a.kind='preview')
  union all
  select q.id,q.created_at,'job',c.operation,q.state,q.state,null,c.progress_count,c.total_count,c.safe_error_code,
   case when q.state in ('pending','retry_wait') then q.next_attempt_at end,c.result_reference,c,
   jsonb_build_object('attempts',q.attempts,'max_attempts',3)
   ||case when c.failure_reason is not null then jsonb_build_object('failure_reason',c.failure_reason) else '{}' end
   ||case when c.operation='import_rows_process_v1' then coalesce((select jsonb_build_object('import_source',s||jsonb_build_object('rerun_available',import_writer and (c.account_id=p_account or center_viewer and q.state='failed') and (s->>'rerun_available')::boolean))
     ||case when s->>'file_name' is not null then jsonb_build_object('file_name',s->'file_name') else '{}' end from private.tracking_import_source(p_org,p_center,c.account_id,c.request) s),'{}') else '{}' end,null
  from private.p06_jobs c join core.outbox_jobs q on q.org_id=c.org_id and q.id=c.job_id
  where c.org_id=p_org and c.job_id in (select a.id from authorized a where a.kind='job')
  union all
  -- Automation runs of this center, as its managers see them on the automation page.
  select x.id,x.created_at,'automation_run','automation_run_v1',x.item->>'state',x.item->>'state',null,
   ((x.item->>'succeeded_count')::bigint+(x.item->>'failed_count')::bigint+(x.item->>'cancelled_count')::bigint),(x.item->>'job_count')::bigint,null,null,
   jsonb_build_object('type','automations','id',x.item->'automation_id'),null,jsonb_build_object('automation_run',x.item),null
  from (select g.id,g.created_at,private.automation_run_view(g) item from private.automation_job_runs g
   where shown in ('all','tracked','automation_run') and center_viewer and g.org_id=p_org and g.center_id=p_center and private.center_accessible(p_org,g.center_id) and g.created_at<=stamp
    and (not r?'interval' or g.created_at>=starts and g.created_at<ends)
   offset 0) x -- keeps the run view evaluated once per run
  where (x.item->>'job_count')::int>0 and (r->>'query' is null or 'automation_run_v1' ilike pattern or 'automation_run_v1'=any(actions) or x.id::text=r->>'query'
   or code_query is not null and replace(x.id::text,'-','') like '%'||code_query or x.item->>'automation_name' ilike pattern or x.item->>'initiator_display_name' ilike pattern)
  union all
  select w.id,w.created_at,w.kind,w.operation,w.state,w.state,w.expires_at,w.progress_count,w.total_count,w.safe_error_code,w.next_attempt_at,w.result_reference,null,w.details,w.cards
  from work w where exists(select 1 from authorized a where a.kind=w.kind and a.id=w.id)
 ), visible as materialized (
  -- A card counts and lists the same rows.
  select z.*,case when z.work_cards is not null then z.work_cards else array_remove(array[
   case when z.kind='preview' and z.state='current' or z.kind='job' and (z.extra#>>'{import_result,outcome}' in ('partial','not_applied') or z.extra->>'retry_mode'='report_export' or z.operation='import_rows_process_v1' and z.state='failed')
    or z.kind='automation_run' and z.state in ('failed','partial') then 'attention' end,
   case when z.kind='job' and z.state in ('pending','running') or z.kind='automation_run' and z.state='in_progress' then 'running' end,
   case when z.kind='job' and z.state='retry_wait' then 'retry' end,
   case when z.kind in ('operation','job','automation_run') and z.native_state='succeeded' or z.kind='preview' and z.native_state='applied' and not z.joined then 'completed' end],null) end cards
  from (select e.*,case when e.kind='job' then private.tracking_job_result(e.job,e.state,p_actor) else '{}'::jsonb end extra,
    e.kind='preview' and e.id in (select p.id from previews p join entries o on o.kind='operation' and o.id=(p.record->>'applied_operation_id')::uuid) joined from entries e) z
 ), listed as materialized (
  select v.created_at,v.id,v.kind,item,v.extra||v.details extra,v.native_state,v.state shown_state,v.result_reference shown_reference,
   row_number() over(order by case when descending then v.created_at end desc,case when descending then v.id end desc,case when descending then v.kind end desc,v.created_at,v.id,v.kind) position
  from visible v cross join lateral (select v.kind,v.id,v.created_at,v.operation,v.state,v.expires_at,v.progress_count,v.total_count,v.safe_error_code,v.next_attempt_at,v.result_reference) item
  where (coalesce(r->>'kind','all') in ('all','tracked') or v.kind=r->>'kind') and (r->>'state' is null or v.state=r->>'state') and (r->>'card' is null or r->>'card'=any(v.cards))
 ), selected as materialized (
  select * from listed x order by x.position limit bounds.page_limit offset bounds.page_offset
 ), described as (
  select x.position,to_jsonb(x.item)||x.extra||jsonb_build_object('recorded_state',x.native_state,'own',coalesce(b.own,false),'audit_event_id',b.audit_event_id,'scope',coalesce(b.scope,'center'),
    'subject',case when x.kind='automation_run' then x.shown_reference else private.tracking_reference(f.subject_table,f.subject_id) end,
    'subject_title',case when x.kind='automation_run' then x.extra#>>'{automation_run,automation_name}' else l.title end,'subject_person_display',sp.display_name,'subject_deleted',coalesce(b.deleted,false),
    'subject_context',case when x.kind<>'automation_run' then private.audit_subject_context(p_org,b.subject_table,b.subject_id) end,
    'actor_display',case when x.kind='automation_run' then x.extra#>>'{automation_run,initiator_display_name}' else ap.display_name end,
    'actor_state',case when x.kind='automation_run' then case when x.extra#>>'{automation_run,initiator_person_id}' is null then 'system' else 'active' end else private.audit_actor_state(b.account_id,b.person_id) end,
    -- Another person's preview is never approved; their failed job may be run again by a manager.
    'can_apply',x.kind='preview' and b.own and x.shown_state='current' and b.request is not null and (not b.granted or private.tracking_original_allowed(b.operation,b.request,p_auth,p_session,ids)),
    'can_retry',case when x.kind='job' then (b.own or center_viewer) and (x.extra->>'retry_mode'='report_export' or x.shown_state='failed' and coalesce((x.extra#>>'{import_source,rerun_available}')::boolean,false))
     when x.kind='automation_run' then manager and (x.extra#>>'{automation_run,retry_available_count}')::int>0
     else coalesce((select w.can_retry from work w where w.kind=x.kind and w.id=x.id),false) end)||jsonb_build_object('settings_sections',b.settings_sections)||coalesce(audited.details,previewed.details,'{"diff":null,"amount":null,"effects":null,"reason":null}')
     ||case when x.kind='notification_dispatch' then jsonb_build_object('reason',(select private.audit_recorded_reason(e) from core.audit_events e where e.id=b.audit_event_id)) else '{}' end item
  from selected x left join authorized b on b.kind=x.kind and b.id=x.id
  -- Offers and settlement requests keep the published subject their audit record names.
  left join lateral (select b.subject_table,b.subject_id where b.subject_table not in ('settlement_requests','instructor_offers')
   union all select e.subject_table,e.subject_id from core.audit_events e where b.subject_table in ('settlement_requests','instructor_offers') and e.org_id=p_org and e.id=b.audit_event_id) f on true
  left join lateral private.audit_subject_label(p_org,b.subject_table,b.subject_id) l on b.subject_id is not null
  left join lateral (select private.audit_event_details(p_org,e.id,case when k.v is not null then jsonb_build_object('changes',k.v) end,finance)||jsonb_build_object('reason',private.audit_recorded_reason(e)) details
   from core.audit_events e cross join lateral (select private.audit_detail_changes(p_org,e.action,e.subject_table,e.subject_id,e.diff) v) k where x.kind='operation' and e.id=b.audit_event_id and e.org_id is not distinct from p_org offset 0) audited on true
  left join lateral (select private.audit_preview_shown(p_org,p.record,finance) details from previews p where x.kind='preview' and p.id=x.id offset 0) previewed on true
  left join core.people sp on sp.org_id=p_org and sp.id=private.p07_person_root(p_org,l.person_id)
  left join core.people ap on ap.org_id=p_org and ap.id=private.p07_person_root(p_org,b.person_id)
 ), size as (select count(*) n from listed)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(x.item order by x.position),'[]') from described x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)||pg_catalog.jsonb_send(x.extra)),''::bytea order by x.position),''::bytea)),'hex') from listed x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item)||x.extra order by x.position),'[]')::text) from listed x) end,stamp)||jsonb_build_object('total_count',size.n),
 (select jsonb_build_object('total',s.total,'previews',s.previews,'operations',s.operations,'jobs',s.jobs,
  'attention',case when shown='tracked' or shown=any(kinds) then s.card_attention else s.current_previews end,'running',case when shown='tracked' or shown=any(kinds) then s.card_running else s.running_jobs end,
  'retry',case when shown='tracked' or shown=any(kinds) then s.card_retry else s.waiting_jobs end,'completed',case when shown='tracked' or shown=any(kinds) then s.card_completed else s.finished end,'automation_runs',s.runs,
  'cards',jsonb_build_object('attention',s.card_attention,'running',s.card_running,'retry',s.card_retry,'completed',s.card_completed),
  'needs_attention',jsonb_build_object('total',case when shown='tracked' or shown=any(kinds) then s.card_attention else s.current_previews+s.partial_imports+s.report_retries+s.failed_runs end,
   'previews',s.current_previews,'partial_imports',s.partial_imports,'report_retries',s.report_retries,'automation_runs',s.failed_runs)
   ||case when shown='tracked' or shown=any(kinds) then jsonb_build_object('failed_imports',s.failed_imports,'exports',s.exports,'notification_dispatches',s.dispatches,'deletions',s.deletions) else '{}' end)
  from (select count(*) total,count(*) filter(where kind='preview') previews,count(*) filter(where kind='operation') operations,count(*) filter(where kind='job') jobs,count(*) filter(where kind='automation_run') runs,
   count(*) filter(where kind='preview' and state='current') current_previews,count(*) filter(where kind='job' and state in ('pending','running')) running_jobs,count(*) filter(where kind='job' and state='retry_wait') waiting_jobs,
   count(*) filter(where kind in ('operation','job') and native_state='succeeded' or kind='preview' and native_state='applied') finished,
   count(*) filter(where 'attention'=any(cards)) card_attention,count(*) filter(where 'running'=any(cards)) card_running,count(*) filter(where 'retry'=any(cards)) card_retry,count(*) filter(where 'completed'=any(cards)) card_completed,
   count(*) filter(where kind='job' and extra#>>'{import_result,outcome}' in ('partial','not_applied')) partial_imports,count(*) filter(where kind='job' and extra->>'retry_mode'='report_export') report_retries,
   count(*) filter(where kind='job' and operation='import_rows_process_v1' and state='failed' and coalesce(extra#>>'{import_result,outcome}','') not in ('partial','not_applied')) failed_imports,
   count(*) filter(where kind='automation_run' and state in ('failed','partial')) failed_runs,
   count(*) filter(where kind in ('audit_export','organization_export') and 'attention'=any(cards)) exports,count(*) filter(where kind='notification_dispatch' and 'attention'=any(cards)) dispatches,
   count(*) filter(where kind in ('account_deletion','organization_deletion') and 'attention'=any(cards)) deletions from visible) s)
 into data,summary from size;
 return data||jsonb_build_object('summary',summary);
end
$function$;

CREATE OR REPLACE FUNCTION private.audit_discovery(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare data jsonb; bounds private.offset_page_cursor; stamp timestamptz:=statement_timestamp(); descending boolean:=false; actions text[];
 results text[]; code_query text; org_reader boolean; manager boolean; finance boolean; imports boolean;
 page_ids uuid[]; total bigint; list_fingerprint text;
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;
 perform private.assert_center(p_org,p_center);

 if r->'export_csv'='true'::jsonb and not private.is_org_reader(p_org,p_actor)
  and not private.is_manager(p_org,p_actor,p_center) and not private.p06_granted(p_org,p_actor,p_center,'report.export')
 then perform private.fail('FORBIDDEN');end if;

 if not private.is_org_reader(p_org,p_actor) and not private.is_manager(p_org,p_actor,p_center) and not private.p06_granted(p_org,p_actor,p_center,'report.read') then perform private.fail('FORBIDDEN');end if;
 if r?'interval' and (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
 if r?'query_actions' then
  if r->>'query' is null or jsonb_typeof(r->'query_actions')<>'array' then perform private.fail('VALIDATION_FAILED');end if;
  select array_agg(x) into actions from jsonb_array_elements_text(r->'query_actions') x;
 end if;
 -- result keeps its recorded-only meaning; outcome selects attempts too.
 if r?'result' and r->>'result'<>'recorded' then perform private.fail('VALIDATION_FAILED');end if;
 if r?'outcome' and r->>'outcome' not in ('recorded','rejected','failed','all') then perform private.fail('VALIDATION_FAILED');end if;
 results:=case when r->>'outcome'='all' then array['recorded','rejected','failed']
  else array[coalesce(r->>'outcome','recorded')] end;
 code_query:=lower(ltrim(btrim(r->>'query'),'#'));
 if code_query !~ '^[0-9a-f]{4,32}$' then code_query:=null;end if;
 org_reader:=private.is_org_reader(p_org,p_actor);
 manager:=private.is_manager(p_org,p_actor,p_center);
 finance:=org_reader or manager or private.p06_granted(p_org,p_actor,p_center,'finance.read');
 imports:=org_reader or manager or private.tracking_import_viewer(p_org,p_center,p_actor,false);
 if r->'export_csv' is distinct from 'true'::jsonb then
  descending:=private.audit_page_sort(r->'page')='created_at_desc';
  bounds:=private.offset_page_bounds((r->'page')-'sort',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,
   'request',case when descending then r-'page'-'request_id'||jsonb_build_object('sort','created_at_desc') else r-'page'-'request_id' end)::text,'sha256'),'hex'));
 end if;
 -- Which rows are listed, in which order and how many. Names are read here only
 -- for a search; changes, sessions and the other row details wait for the page.
 with events as materialized (
  select a.* from core.audit_events a where 'recorded'=any(results) and a.org_id=p_org and exists(select 1 from private.runtime_operations o where o.name=a.action)
  and (not r?'interval' or a.created_at>=(r#>>'{interval,starts_at}')::timestamptz and a.created_at<(r#>>'{interval,ends_at}')::timestamptz)
  and (r->>'module' is null or private.tracking_operation_module(a.action)=r->>'module')
  -- An import is its applying row, an export its starting row and a document
  -- its publication. An upload alone changes nothing.
  and a.action not in ('import_upload_prepare_v1','import_rows_process_v1','document_upload_prepare_v1','file_upload_complete_v1')
  and (a.action<>'report_build_v1' or a.diff->>'phase'='organization_data')
 ), account_rows as materialized (
  select x.* from private.audit_account_records(p_org,p_center,p_actor) x where 'recorded'=any(results)
  and (not r?'interval' or x.created_at>=(r#>>'{interval,starts_at}')::timestamptz and x.created_at<(r#>>'{interval,ends_at}')::timestamptz)
  and (r->>'module' is null or private.tracking_operation_module(x.action)=r->>'module')
 ), access_rows as materialized (
  select x.* from (select 1 where 'recorded'=any(results) and coalesce(r->>'module','SECURITY')='SECURITY') wanted
  cross join lateral private.audit_account_access(p_org,p_center,p_actor,p_account,(r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz) x
 ), run_rows as materialized (
  -- An automation run is one row for all the records its worker wrote.
  select x.*,a.name from private.audit_automation_runs(p_org,p_center,org_reader or manager,null) x join core.automations a on a.org_id=p_org and a.id=x.automation_id
  where 'recorded'=any(results) and x.created_at<=stamp
  and (not r?'interval' or x.created_at>=(r#>>'{interval,starts_at}')::timestamptz and x.created_at<(r#>>'{interval,ends_at}')::timestamptz)
  and (r->>'module' is null or r->>'module'='M17')
 ), visible as materialized (
  select x.* from private.audit_visible_events(p_org,p_center,p_actor,(select array_agg(e.id) from events e),false) x
 ), attempts as materialized (
  select t.* from private.audit_attempts t where t.org_id=p_org and t.center_id=p_center
   and private.audit_operation_visibility(t.action) is distinct from 'hidden'
   and t.created_at>=stamp-interval '90 days'
   and (case when t.error_code in ('INTEGRITY_VIOLATION','SERVICE_UNAVAILABLE') then 'failed' else 'rejected' end)=any(results)
   and (not r?'interval' or t.created_at>=(r#>>'{interval,starts_at}')::timestamptz and t.created_at<(r#>>'{interval,ends_at}')::timestamptz)
   and (r->>'module' is null or private.tracking_operation_module(t.action)=r->>'module')
 ), attempt_subjects as materialized (
  select s.subject_table,s.subject_id,x.relation from (select distinct t.subject_table,t.subject_id from attempts t where t.subject_id is not null) s
  cross join lateral private.audit_subject_scope(p_org,p_center,s.subject_table,s.subject_id) x
  where private.audit_scope_readable(x.relation,x.gate,org_reader,manager,finance,imports)
 ), keys as materialized (
  select a.id,a.created_at,a.action,a.actor_person_id,case when a.subject_table='product_drafts' then st.subject_table else a.subject_table end subject_table,
   case when a.subject_table='product_drafts' then st.subject_id else a.subject_id end subject_id,st.subject_table label_table,st.subject_id label_id,st.scope,st.deleted
  from events a join visible st on st.event_id=a.id
  union all
  select t.id,t.created_at,t.action,t.actor_person_id,case when z.subject_table in ('settlement_requests','instructor_offers') then 'centers' else coalesce(z.subject_table,'centers') end,
   case when z.subject_table in ('settlement_requests','instructor_offers') then p_center else coalesce(z.subject_id,p_center) end,coalesce(z.subject_table,'centers'),coalesce(z.subject_id,p_center),coalesce(z.relation,'center'),false
  from attempts t left join attempt_subjects z on z.subject_table=t.subject_table and z.subject_id=t.subject_id
  union all
  select x.id,x.created_at,x.action,x.person_id,'people',x.person_id,'people',x.person_id,x.scope,false from account_rows x
  union all
  select x.id,x.created_at,x.action,x.person_id,'people',x.person_id,'people',x.person_id,x.scope,false from access_rows x
  union all
  select x.id,x.created_at,'automation_run_v1',x.initiator_person_id,'automations',x.automation_id,'automations',x.automation_id,'center',false from run_rows x
 ), labels as materialized (
  select z.label_table,z.label_id,l.title,pp.display_name person_display
  from (select distinct k.label_table,k.label_id from keys k where r->>'query' is not null) z left join lateral private.audit_subject_label(p_org,z.label_table,z.label_id) l on true
  left join core.people pp on pp.org_id=p_org and pp.id=private.p07_person_root(p_org,l.person_id)
 ), actor_names as materialized (
  select ids.actor_person_id,p.display_name from (select distinct k.actor_person_id from keys k where r->>'query' is not null) ids
  join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,ids.actor_person_id)
 ), listed as materialized (
  select a.id,a.scope,a.deleted,row_number() over(order by case when descending then a.created_at end desc,case when descending then a.id end desc,a.created_at,a.id) position
  from keys a left join labels label using(label_table,label_id) left join actor_names p using(actor_person_id)
 where (r->>'query' is null or a.action ilike '%'||(r->>'query')||'%' or a.action=any(actions) or p.display_name ilike '%'||(r->>'query')||'%'
  or label.title ilike '%'||(r->>'query')||'%' or label.person_display ilike '%'||(r->>'query')||'%' or a.subject_table ilike '%'||(r->>'query')||'%' or a.subject_id::text=r->>'query'
  or (code_query is not null and replace(a.id::text,'-','') like '%'||code_query))
 )
 select (select array_agg(x.id order by x.position) from listed x where bounds.page_limit is null or x.position>bounds.page_offset and x.position<=bounds.page_offset::bigint+bounds.page_limit),
  size.n,case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(convert_to(coalesce(string_agg(concat_ws(':',x.id,x.scope,x.deleted),',' order by x.position),''),'UTF8')),'hex') from listed x) end
 into page_ids,total,list_fingerprint from (select count(*) n from listed) size;
 with events as materialized (
  select a.* from core.audit_events a where a.org_id=p_org and a.id=any(page_ids)
 ), visible as materialized (
  select x.* from private.audit_visible_events(p_org,p_center,p_actor,(select array_agg(e.id) from events e),true) x
 ), attempts as materialized (
  select t.* from private.audit_attempts t where t.org_id=p_org and t.center_id=p_center and t.id=any(page_ids)
 ), attempt_subjects as materialized (
  select s.subject_table,s.subject_id,x.relation from (select distinct t.subject_table,t.subject_id from attempts t where t.subject_id is not null) s
  cross join lateral private.audit_subject_scope(p_org,p_center,s.subject_table,s.subject_id) x
  where private.audit_scope_readable(x.relation,x.gate,org_reader,manager,finance,imports)
 ), candidates as materialized (
  select a.id,a.org_id,a.action,case when a.subject_table='product_drafts' then st.subject_table else a.subject_table end subject_table,
   case when a.subject_table='product_drafts' then st.subject_id else a.subject_id end subject_id,st.subject_table label_table,st.subject_id label_id,st.scope,st.deleted subject_deleted,private.audit_recorded_reason(a) reason,a.diff,a.operation_id,a.actor_account_id,a.actor_person_id,
   a.created_at,'recorded'::text result,null::text error_code,null::text failure_reason,null::jsonb request_fields,null::jsonb account_changes,st.settings_sections,
   actor_session.session_id,actor_session.account_id session_account_id,actor_session.audit_event_id is not null session_linked,
   actor_session.session_started_at,actor_session.device,
   private.session_location_view(actor_session.country,actor_session.city,actor_session.asn,actor_session.provider,actor_session.country_changed) location
  from events a join visible st on st.event_id=a.id
  left join private.audit_event_sessions actor_session on actor_session.audit_event_id=a.id and actor_session.org_id=a.org_id
  union all
  select t.id,t.org_id,t.action,case when z.subject_table in ('settlement_requests','instructor_offers') then 'centers' else coalesce(z.subject_table,'centers') end,case when z.subject_table in ('settlement_requests','instructor_offers') then p_center else coalesce(z.subject_id,p_center) end,coalesce(z.subject_table,'centers'),coalesce(z.subject_id,p_center),coalesce(z.relation,'center'),false,null,null,null,t.actor_account_id,t.actor_person_id,
   t.created_at,case when t.error_code in ('INTEGRITY_VIOLATION','SERVICE_UNAVAILABLE') then 'failed' else 'rejected' end,t.error_code,t.failure_reason,
   -- A refused money command keeps its amounts from readers without finance.read.
   case when finance then t.request_fields else (select jsonb_agg(x order by n) from jsonb_array_elements(t.request_fields) with ordinality f(x,n) where x->>'path' !~ '(^|[._])(minor|currency)$') end,null::jsonb,null::jsonb,
   t.session_id,t.actor_account_id,t.session_id is not null,t.session_started_at,t.device,
   (select private.session_location_view(l.country,l.city,l.asn,l.provider,l.country_changed) from private.account_session_locations l
    where l.session_id=t.session_id and l.account_id=t.actor_account_id)
  from attempts t left join attempt_subjects z on z.subject_table=t.subject_table and z.subject_id=t.subject_id
  union all
  select x.id,p_org,x.action,'people',x.person_id,'people',x.person_id,x.scope,false,null,null,null,x.account_id,x.person_id,
   x.created_at,'recorded',null,null,null,x.changes,null,null,null,false,null,null,null
  from private.audit_account_records(p_org,p_center,p_actor) x where x.id=any(page_ids)
  union all
  select x.id,p_org,x.action,'people',x.person_id,'people',x.person_id,x.scope,false,null,null,null,x.account_id,x.person_id,
   x.created_at,'recorded',null,null,null,'[]',null,x.session_id,null,x.session_known,x.started_at,x.device,x.location
  from private.audit_account_access(p_org,p_center,p_actor,p_account,null,null,coalesce(page_ids,'{}')) x
  union all
  select x.id,p_org,'automation_run_v1','automations',x.automation_id,'automations',x.automation_id,'center',false,null,null,null,private.tracking_person_account(p_org,x.initiator_person_id),x.initiator_person_id,
   x.created_at,'recorded',null,null,null,'[]',null,null,null,false,null,null,null
  from private.audit_automation_runs(p_org,p_center,org_reader or manager,coalesce(page_ids,'{}')) x
 ), labels as materialized (
  select z.label_table,z.label_id,l.title,pp.display_name person_display
  from (select distinct c.label_table,c.label_id from candidates c) z left join lateral private.audit_subject_label(p_org,z.label_table,z.label_id) l on true
  left join core.people pp on pp.org_id=p_org and pp.id=private.p07_person_root(p_org,l.person_id)
 ), actor_names as materialized (
  select ids.actor_person_id,p.display_name from (select distinct actor_person_id from candidates) ids
  join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,ids.actor_person_id)
 ), listed as materialized (
  select a.created_at,a.id,a.action,a.subject_id,a.label_table,a.label_id,item
 from candidates a join labels label using(label_table,label_id) left join actor_names p using(actor_person_id)
 left join core.operation_receipts receipt on receipt.org_id=a.org_id and receipt.id=a.operation_id
 left join private.account_session_labels session_label on session_label.session_id=a.session_id and session_label.account_id=a.session_account_id
 left join lateral(select jsonb_agg(jsonb_build_object('field',k,'old_value',null,'new_value',v) order by k) v from jsonb_each(coalesce(a.diff,'{}')) d(k,v)
  where k in ('state','version','progress_count','total_count') and jsonb_typeof(v) in ('string','number','boolean','null')) changes on true
 cross join lateral (select case when a.account_changes is not null then nullif(a.account_changes,'[]') when a.result='recorded' then private.audit_detail_changes(p_org,a.action,a.subject_table,a.subject_id,a.diff) end v) details
 cross join lateral (
  select a.id,a.action,jsonb_build_object('type',a.subject_table,'id',a.subject_id) subject,coalesce(p.display_name,'System') actor_display,
   a.created_at,a.reason,case when changes.v is not null or details.v is not null then jsonb_build_object('changes',coalesce(changes.v,'[]')||coalesce(details.v,'[]')) end diff,
   case when a.action='automation_run_v1' then 'M17' when a.action like '%\_v1' then private.tracking_operation_module(a.action) else 'SECURITY' end module,a.result,a.operation_id,
   coalesce(label.title,label.person_display) subject_title,label.person_display subject_person_display,receipt.state operation_state,
   case when a.session_linked then jsonb_build_object('device',a.device,'label',session_label.label,
    'started_at',a.session_started_at,'location',a.location,'active',a.session_id is not null and exists(select 1 from auth.sessions s
     where s.id=a.session_id and (s.not_after is null or s.not_after>now()))) end actor_session,
   upper(right(replace(a.id::text,'-',''),8)) record_code,a.settings_sections,a.error_code,a.failure_reason,a.request_fields,
   private.audit_actor_state(a.actor_account_id,a.actor_person_id) actor_state,a.scope,a.subject_deleted
 ) item
 )
 select case when r->'export_csv'='true'::jsonb then
  (select private.audit_center_csv(coalesce(jsonb_agg(to_jsonb(x.item)-'actor_session'||case when (to_jsonb(x.item)->>'result')='recorded' then jsonb_build_object('diff',private.audit_listed_details(p_org,x.id,x.action,x.subject_id,to_jsonb(x.item)->'diff',finance)->'diff') else '{}' end order by x.created_at,x.id),'[]'),p_org,p_center) from listed x)
 else private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item)-case when to_jsonb(x.item)->>'subject_title' is null then 'subject_title' else '' end||jsonb_build_object('subject_context',private.audit_subject_context(p_org,x.label_table,x.label_id))||case when (to_jsonb(x.item)->>'result')='recorded' then private.audit_listed_details(p_org,x.id,x.action,x.subject_id,to_jsonb(x.item)->'diff',finance) else '{"amount":null,"effects":null,"job_result":null,"contains_personal_data":null,"affected_session_count":null}' end
   ||private.audit_tracking_link(p_org,p_center,x.id,x.action,p_account,org_reader,manager) order by array_position(page_ids,x.id)),'[]') from listed x),
  bounds,total,list_fingerprint,null,stamp)
  ||jsonb_build_object('total_count',total,'retention',jsonb_build_object('recorded','until_organization_erasure','attempt_days',90)) end into data;
 return data;
end
$function$;

drop function private.tracking_applied_preview(text,jsonb);
drop function private.tracking_instant_operation(uuid,text,uuid);

insert into private.runtime_operations(name,permission,billing_class,features) values('organization_export_start_v1','org.owner','read',array[]::text[]);
insert into private.runtime_operations(name,permission,billing_class,features) values('notification_dispatch_retry_v1','center.manage','maintenance',array['F26']::text[]);
create function api_v1.organization_export_start_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null) returns jsonb language sql set search_path='' as $$select private.execute_operation('organization_export_start_v1',p_request,p_actor_auth_id,p_session_id,p_ids,p_aux)$$;
create function api_v1.notification_dispatch_retry_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null) returns jsonb language sql set search_path='' as $$select private.execute_operation('notification_dispatch_retry_v1',p_request,p_actor_auth_id,p_session_id,p_ids,p_aux)$$;

do $grants$
declare f regprocedure;
begin
 foreach f in array array['api_v1.organization_export_start_v1(jsonb,uuid,uuid,uuid[],jsonb)','api_v1.notification_dispatch_retry_v1(jsonb,uuid,uuid,uuid[],jsonb)','private.audit_command_reason(uuid,jsonb)','private.audit_recorded_reason(core.audit_events)',
  'private.audit_request_reason(jsonb)','private.tracking_person_account(uuid,uuid)','private.tracking_job_event(uuid,text,text,uuid)','private.audit_automation_runs(uuid,uuid,boolean,uuid[])','private.tracking_work(uuid,uuid,uuid,uuid,text[])','private.deletion_cards(text)',
  'private.notification_dispatch_total(uuid,uuid,boolean)','private.audit_tracking_link(uuid,uuid,uuid,text,uuid,boolean,boolean)']::regprocedure[] loop
  execute format('revoke all on function %s from public,anon,authenticated',f);execute format('grant execute on function %s to service_role',f);
 end loop;
end$grants$;
commit;
