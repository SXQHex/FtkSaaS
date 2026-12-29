CREATE OR REPLACE FUNCTION private.p06_access(op text, r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare j private.p06_jobs;ctx private.p06_previews;
begin
 if op='report_export_start_v1' and r ? 'retry_job_id' then
  perform private.p06_report_retry_source((r->>'retry_job_id')::uuid,org,center,actor,account);
 elsif op in ('report_get_v1','report_export_start_v1') then perform private.p06_report_scope(r,org,center,actor,op='report_export_start_v1');
 elsif op='job_status_get_v1' and (private.invitation_job_scope((r->>'job_id')::uuid,org,center,actor,account)).id is not null then return;
 elsif op in ('report_file_get_v1','job_status_get_v1','import_rows_list_v1') then
  select * into j from private.p06_jobs where org_id=org and job_id=(r->>'job_id')::uuid and account_id=account;
  if j.job_id is null or center is not null and center is distinct from j.center_id then perform private.fail('NOT_FOUND');end if;
  if op='report_file_get_v1' and j.operation<>'report_build_v1' or op='import_rows_list_v1' and j.operation<>'import_rows_process_v1' then perform private.fail('NOT_FOUND');end if;
  if j.operation='report_build_v1' then perform private.p06_report_scope(j.request,org,j.center_id,actor,true);else perform private.p06_import_access(org,j.center_id,actor,false);end if; if j.request#>>'{mapping,kind}'='crm_applications' then perform private.crm_import_access(org,j.center_id,actor,false);end if;
 elsif op in ('import_upload_prepare_v1','import_preview_v1') then perform private.p06_import_access(org,center,actor); if r#>>'{mapping,kind}'='crm_applications' then perform private.crm_import_access(org,center,actor);end if;
 elsif op='import_apply_v1' then
  select * into ctx from private.p06_previews where org_id=org and account_id=account and preview_id=(r#>>'{preview,id}')::uuid and operation='import_preview_v1';
  if ctx.preview_id is null or center is not null and center is distinct from (ctx.request->>'center_id')::uuid then perform private.fail('NOT_FOUND');end if;
  perform private.p06_import_access(org,(ctx.request->>'center_id')::uuid,actor); if ctx.request#>>'{mapping,kind}'='crm_applications' then perform private.crm_import_access(org,(ctx.request->>'center_id')::uuid,actor);end if;
  if ctx.expires_at<=clock_timestamp() then perform private.fail('PREVIEW_STALE');end if;
 elsif op in ('operation_status_get_v1','preview_get_v1') then null; -- original authorization is checked before returning a result
 elsif op in ('import_rows_process_v1','report_build_v1') then perform private.fail('FORBIDDEN');
 elsif op='audit_list_v1' then null; -- static subject resolver below
 else perform private.fail('FORBIDDEN');end if;
end$function$;
