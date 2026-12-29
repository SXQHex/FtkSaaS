begin;
-- Nothing calls these: later versions took over and left them behind. RESTRICT stops the drop
-- if a view, trigger or default still depends on one.
drop function private.audit_discovery_allowed(jsonb,uuid,uuid,uuid);
drop function private.calendar_session_summary(uuid,uuid,uuid,uuid);
drop function private.capacity_counts(uuid,uuid,text,timestamptz);
drop function private.centers_read_request_valid(jsonb);
drop function private.crm_import_row_view(uuid,uuid);
drop function private.digital_agreement_execute_legacy(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[]);
drop function private.digital_document_projection(jsonb,jsonb,uuid,uuid);
drop function private.document_current_facts(uuid,uuid,uuid,uuid);
drop function private.import_rows_discovery(jsonb,jsonb,uuid);
-- Only import_rows_discovery called this one.
drop function private.import_row_discovery(uuid);
drop function private.notification_email_payload(core.notifications,text,text,text);
drop function private.notification_source_before_participant(core.notifications,uuid);
drop function private.p04_trial_places(uuid,uuid);
drop function private.reserve_negative(uuid,uuid,uuid,uuid,uuid[],integer);
drop function private.schedule_calendar_rows(uuid,uuid);
drop function private.segment_insight_people(uuid,uuid,uuid,uuid);
drop function private.sharing_notice_views_legacy(uuid);
commit;
