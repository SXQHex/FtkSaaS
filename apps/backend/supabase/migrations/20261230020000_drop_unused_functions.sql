begin;
-- No operation, worker, script or trigger calls these. Later migrations replaced their callers or, for the two
-- one-time helpers (subscriber_backfill, reminder_source_generation), finished their work.
drop function private.require_event_available_credit(bigint);
drop function private.lesson_eligibility(uuid,uuid);
drop function private.p07_reminder_allowed(uuid,uuid,text,uuid);
drop function private.work_report_rows(jsonb,jsonb);
drop function private.notification_email_copy(text,text);
drop function private.reminder_source_generation(uuid,text,uuid);
drop function private.subscriber_backfill(uuid);
drop function private.centers_read_request_valid(jsonb);
commit;
