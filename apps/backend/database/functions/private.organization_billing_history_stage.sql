CREATE OR REPLACE FUNCTION private.organization_billing_history_stage(r jsonb, phase text, archive_digest text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j private.p07_privacy_jobs;a private.organization_billing_history_erasures;src jsonb;
 operation_ids uuid[];event_ids uuid[];notification_ids uuid[];job_ids uuid[];removed bigint;
begin
 if phase is null or phase not in ('prepare','confirm') then perform private.fail('FORBIDDEN');end if;
 j:=private.p07_storage_erasure_job(r);
 if phase='prepare' then perform private.p07_privacy_scope(j.org_id);
 elsif not pg_has_role(session_user,'ftk_p07_storage_attestor','member') then perform private.fail('FORBIDDEN');end if;

 select * into a from private.organization_billing_history_erasures where request_id=j.request_id and org_id=j.org_id
  and instance_id=(pg_catalog.pg_control_system()).system_identifier::text for update;
 if a.request_id is null and phase='prepare' then return jsonb_build_object('state','unbound');end if;
 if a.request_id is null or (phase='prepare' and a.worker_role<>session_user)
  or (phase='confirm' and (a.attestor_role<>session_user or archive_digest is distinct from a.archive_sha256))
  or not pg_has_role(a.worker_role,'ftk_p07_privacy_worker','member')
  or not pg_has_role(a.attestor_role,'ftk_p07_storage_attestor','member')
  or not exists(select 1 from private.p07_privacy_worker_scopes s where s.db_role=a.worker_role and s.org_id=j.org_id for share)
  then perform private.fail('FORBIDDEN');end if;
 if a.completed_at is not null then return jsonb_build_object('state','completed','archive_sha256',a.archive_sha256);end if;
 if j.state<>'running' or j.lease_until is null or j.lease_until<=clock_timestamp() then
  perform private.fail('OPERATION_IN_PROGRESS');
 end if;
 if a.retain_until<=clock_timestamp() then perform private.fail('FORBIDDEN');end if;

 if phase='confirm' then
  perform 1 from core.organizations where id=j.org_id and state='deletion_pending' for no key update;
  if not found then perform private.fail('FORBIDDEN');end if;
  begin
   lock table core.retention_holds,private.settlement_grants,private.settlement_requests,private.settlement_movements,
    private.settlement_records,private.settlement_allocations in share mode nowait;
   lock table private.p05_jobs,core.operation_receipts,core.audit_events,core.notifications,core.outbox_jobs,
    private.p06_contexts,private.settlement_authority_versions in share row exclusive mode nowait;
  exception when lock_not_available then
   return jsonb_build_object('state','retry_wait');
  end;
 end if;

 src:=private.organization_billing_history_source(j.request_id,j.org_id);
 if src->>'state'<>'ready' then return src;end if;
 if src->>'source_fingerprint' is distinct from a.source_fingerprint then perform private.fail('BILLING_HISTORY_ARCHIVE_SOURCE_CHANGED');end if;
 if phase='prepare' then return (src-'selected')||jsonb_build_object(
  'source_project_ref',a.source_project_ref,'approval_id',a.approval_id,'retain_until',a.retain_until,
  'archive_scope_sha256',a.archive_scope_sha256,'archive_sha256',a.archive_sha256);
 end if;
 if a.retain_until<=clock_timestamp() or j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 select array(select id::uuid from jsonb_array_elements_text(src#>'{selected,operations}') as ids(id)),
  array(select id::uuid from jsonb_array_elements_text(src#>'{selected,events}') as ids(id)),
  array(select id::uuid from jsonb_array_elements_text(src#>'{selected,notifications}') as ids(id)),
  array(select id::uuid from jsonb_array_elements_text(src#>'{selected,jobs}') as ids(id))
 into operation_ids,event_ids,notification_ids,job_ids;

 delete from private.p05_jobs c where c.org_id=j.org_id and c.job_id=any(job_ids) and private.unclaimed_in_app_context(c);
 delete from core.outbox_jobs where org_id=j.org_id and id=any(job_ids);
 get diagnostics removed=row_count;
 if removed<>cardinality(job_ids) then perform private.fail('INTEGRITY_VIOLATION');end if;
 delete from core.notifications where org_id=j.org_id and id=any(notification_ids);
 get diagnostics removed=row_count;
 if removed<>cardinality(notification_ids) then perform private.fail('INTEGRITY_VIOLATION');end if;
 update private.organization_billing_history_erasures set permit_transaction=pg_catalog.pg_current_xact_id(),permit_event_ids=event_ids
 where request_id=j.request_id;
 delete from core.audit_events where org_id=j.org_id and id=any(event_ids);
 get diagnostics removed=row_count;
 if removed<>cardinality(event_ids) then perform private.fail('INTEGRITY_VIOLATION');end if;
 delete from private.p06_contexts where org_id=j.org_id and receipt_id=any(operation_ids);
 delete from core.operation_receipts where org_id=j.org_id and id=any(operation_ids);
 get diagnostics removed=row_count;
 if removed<>cardinality(operation_ids) then perform private.fail('INTEGRITY_VIOLATION');end if;
 if src#>'{selected,clear_authority_version}'='true'::jsonb then
  delete from private.settlement_authority_versions where org_id=j.org_id and version=1;
  if not found then perform private.fail('INTEGRITY_VIOLATION');end if;
 end if;
 set constraints all immediate;
 if j.lease_until<=clock_timestamp() or a.retain_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 update private.organization_billing_history_erasures
 set completed_at=clock_timestamp(),permit_transaction=null,permit_event_ids=null,
  erased_subject_ids=operation_ids||event_ids||notification_ids||job_ids where request_id=j.request_id;
 return jsonb_build_object('state','completed','archive_sha256',a.archive_sha256);
end$function$;
