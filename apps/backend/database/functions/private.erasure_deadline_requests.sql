CREATE OR REPLACE FUNCTION private.erasure_deadline_requests()
 RETURNS TABLE(request_id uuid, kind text, requested_at timestamp with time zone, due_at timestamp with time zone, stage text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select r.id,r.kind,r.requested_at,r.requested_at+interval '30 days',
  case when r.requested_at+interval '30 days'<=statement_timestamp() then 'overdue' else 'approaching' end
 from core.privacy_requests r
 where r.kind in ('organization_delete','account_delete') and r.completed_at is null and r.state<>'cancelled'
  and r.requested_at+interval '23 days'<=statement_timestamp()
  and not (r.kind='organization_delete'
   and exists(select 1 from private.organization_live_database_erasure_receipts d where d.request_id=r.id and d.org_id=r.org_id)
   and exists(select 1 from private.organization_managed_file_erasure_receipts f where f.request_id=r.id and f.org_id=r.org_id))
$function$;
