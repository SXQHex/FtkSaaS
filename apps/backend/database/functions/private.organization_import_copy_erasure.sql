CREATE OR REPLACE FUNCTION private.organization_import_copy_erasure(target_request uuid, target_org uuid, receipt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare lease timestamptz;item record;n int;eligible boolean;held boolean;unproved boolean;
 crm_graph_ready boolean:=true;
 rows_removed int:=0;previews_removed int:=0;payloads_removed int:=0;contexts_removed int:=0;
begin
 perform private.p07_privacy_scope(target_org);
 perform 1 from private.organization_import_copy_erasure_scopes s where s.db_role=session_user and s.request_id=target_request
  and s.instance_id=(pg_catalog.pg_control_system()).system_identifier::text for share;
 if not found then return jsonb_build_object('state','unbound');end if;
 select j.lease_until into lease from private.p07_privacy_jobs j
 where j.request_id=target_request and j.org_id=target_org and j.state='running' for update;
 if lease is null or lease<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 perform 1 from core.privacy_requests p where p.id=target_request and p.org_id=target_org and p.kind='organization_delete'
  and p.state in ('requested','running','partial') and p.scope->>'org_id'=target_org::text and p.scope->'all_data'='true'::jsonb for share;
 if not found then perform private.fail('FORBIDDEN');end if;
 perform 1 from core.organizations where id=target_org and state='deletion_pending' for no key update;
 if not found then perform private.fail('FORBIDDEN');end if;
 lock table core.retention_holds in share mode;

 if exists(
  select 1 from core.import_jobs i
  join core.outbox_jobs o on o.id=i.id and o.org_id=i.org_id and o.kind='p06.import' and o.state=i.state and o.lease_until is null
  join private.p06_jobs w on w.job_id=i.id and w.org_id=i.org_id and w.center_id=i.center_id
  where i.org_id=target_org and i.mapping->>'kind'='crm_applications'
   and (i.state in ('failed','cancelled') or (i.state='succeeded' and w.phase='apply'))
   and (exists(select 1 from core.import_rows r where r.org_id=i.org_id and r.job_id=i.id and r.payload<>'{}'::jsonb)
    or exists(select 1 from private.p06_previews p where p.org_id=i.org_id and p.preview_id=i.preview_id)
    or exists(select 1 from private.preview_payloads p where p.preview_id=i.preview_id)
    or exists(select 1 from private.p06_contexts c join core.operation_receipts r on r.id=c.receipt_id and r.org_id=c.org_id
      where c.org_id=i.org_id and r.business_reference=i.id and c.operation in ('import_preview_v1','import_apply_v1'))))
 then crm_graph_ready:=private.p06_lock_crm_import_hold_graph();end if;
 if crm_graph_ready then
 for item in select c.* from private.p06_import_copy_candidates(target_org,target_request) c
  where not c.held and not c.unproved order by c.kind,c.copy_id limit 100 loop
  if lease<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
  case item.kind
   when 'row' then
    perform private.capture_organization_import_rejected_evidence(target_request,target_org,item.copy_id);
    update core.import_rows set payload='{}'::jsonb,version=version+1 where id=item.copy_id and org_id=target_org;
    get diagnostics n=row_count;rows_removed:=rows_removed+n;
   when 'row_evidence' then
    if not private.capture_organization_import_rejected_evidence(target_request,target_org,item.copy_id)
     then perform private.fail('INTEGRITY_VIOLATION');end if;
    n:=1;
   when 'preview' then
    delete from private.p06_previews where preview_id=item.copy_id and org_id=target_org;
    get diagnostics n=row_count;previews_removed:=previews_removed+n;
   when 'preview_payload' then
    delete from private.preview_payloads where preview_id=item.copy_id;
    get diagnostics n=row_count;payloads_removed:=payloads_removed+n;
   when 'context' then
    delete from private.p06_contexts where receipt_id=item.copy_id and org_id=target_org;
    get diagnostics n=row_count;contexts_removed:=contexts_removed+n;
  end case;
  if n<>1 then perform private.fail('INTEGRITY_VIOLATION');end if;
 end loop;
 if rows_removed+previews_removed+payloads_removed+contexts_removed>0 then
  insert into private.organization_import_copy_erasures(operation_id,request_id,org_id,removed_rows,removed_previews,removed_preview_payloads,removed_contexts)
  values(receipt,target_request,target_org,rows_removed,previews_removed,payloads_removed,contexts_removed);
 end if;
 select bool_or(not c.held and not c.unproved),bool_or(c.held),bool_or(c.unproved) into eligible,held,unproved
 from private.p06_import_copy_candidates(target_org,target_request) c;
 end if;
 if lease<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 return (
  select jsonb_build_object('state',case when not crm_graph_ready or eligible then 'retry_wait' when unproved then 'blocked_provenance' when held then 'held' else 'completed' end,
   'removed_rows',coalesce(sum(removed_rows),0),'removed_previews',coalesce(sum(removed_previews),0),
   'removed_preview_payloads',coalesce(sum(removed_preview_payloads),0),'removed_contexts',coalesce(sum(removed_contexts),0))
  from private.organization_import_copy_erasures where request_id=target_request and org_id=target_org
 );
end$function$;
