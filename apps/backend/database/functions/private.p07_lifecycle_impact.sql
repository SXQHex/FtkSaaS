CREATE OR REPLACE FUNCTION private.p07_lifecycle_impact(org uuid, account uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('active_account_links',(select count(*) from core.account_links l where l.account_id=account and l.state='active' and ($1 is null or l.org_id=$1)),
 'open_sessions',(select count(*) from core.sessions s where s.org_id=$1 and s.state='planned'),
 'open_requests',(select count(*) from core.lesson_requests q where q.org_id=$1 and q.state not in ('cancelled','expired','rejected','completed')),
 'active_reservations',(select count(*) from core.reservations r where r.org_id=$1 and r.state='active'),
 'active_event_registrations',(select count(*) from core.event_registrations r where r.org_id=$1 and r.state='active'),
 'open_debts',(select count(*) from private.debt_balance_facts f where f.org_id=$1 and f.remaining_minor>0),
 'student_credit_accounts',(select count(*) from (select distinct person_id,center_id,currency from core.student_credit_movements where org_id=$1) x),
 'export_operation','report_export_start_v1','export_requires_scope_check',true,'export_before_closure',true,'physical_erasure_complete',false)
$function$;
