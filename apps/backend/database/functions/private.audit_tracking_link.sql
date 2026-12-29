CREATE OR REPLACE FUNCTION private.audit_tracking_link(p_org uuid, p_center uuid, p_id uuid, p_action text, p_account uuid, p_org_reader boolean, p_manager boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET plan_cache_mode TO 'auto'
AS $function$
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
  if e.operation_id is not null and (e.action='notification_dispatch_retry_v1'
   or exists(select 1 from private.notification_dispatches d where d.org_id=p_org and d.operation_id=e.operation_id)) then sent:=private.notification_dispatch_total(p_org,case when e.action='notification_dispatch_retry_v1' then (select d.operation_id from private.notification_dispatches d where d.org_id=p_org and d.id=(e.diff->>'dispatch_id')::uuid) else e.operation_id end,viewer);end if;
 end if;
 return jsonb_build_object('tracking_items',items,'notification_dispatch',sent,'automation_run',null);
end$function$;
