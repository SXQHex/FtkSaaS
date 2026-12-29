CREATE OR REPLACE FUNCTION private.organization_sale_erasure_stage(r jsonb, phase text, archive_digest text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j private.p07_privacy_jobs;a private.organization_sale_erasures;src jsonb;selected jsonb;erased_ids uuid[];
begin
 if phase is null or phase not in ('prepare','confirm') then perform private.fail('FORBIDDEN');end if;
 j:=private.p07_storage_erasure_job(r);
 if phase='prepare' then perform private.p07_privacy_scope(j.org_id);
 elsif not pg_has_role(session_user,'ftk_p07_storage_attestor','member') then perform private.fail('FORBIDDEN');end if;

 select * into a from private.organization_sale_erasures where request_id=j.request_id and org_id=j.org_id
  and instance_id=(pg_catalog.pg_control_system()).system_identifier::text for update;
 if a.request_id is null and phase='prepare' then return jsonb_build_object('state','unbound');end if;
 if a.request_id is null or (phase='prepare' and a.worker_role<>session_user)
  or (phase='confirm' and (a.attestor_role<>session_user or archive_digest is distinct from a.archive_sha256))
  or not pg_has_role(a.worker_role,'ftk_p07_privacy_worker','member') or not pg_has_role(a.attestor_role,'ftk_p07_storage_attestor','member')
  or not exists(select 1 from private.p07_privacy_worker_scopes where db_role=a.worker_role and org_id=j.org_id for share)
 then perform private.fail('FORBIDDEN');end if;
 if a.completed_at is not null then return jsonb_build_object('state','completed','archive_sha256',a.archive_sha256);end if;
 if j.state<>'running' or j.lease_until is null or j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 if a.retain_until<=clock_timestamp() then perform private.fail('FORBIDDEN');end if;

 if phase='confirm' then
  if a.prepared_lease_hash is distinct from j.lease_hash then perform private.fail('FORBIDDEN');end if;
  perform 1 from core.privacy_requests p where p.id=j.request_id and p.org_id=j.org_id and p.kind='organization_delete'
   and p.state in ('requested','running','partial')
   and p.scope=jsonb_build_object('kind','organization','org_id',j.org_id,'account_id',null,'all_data',true) for share;
  if not found then perform private.fail('FORBIDDEN');end if;
  perform 1 from core.organizations where id=j.org_id and state='deletion_pending' for no key update;
  if not found then perform private.fail('FORBIDDEN');end if;
  begin
   lock table core.retention_holds,core.student_credit_movements,core.entitlement_allocations,
    core.debt_adjustments,core.event_payment_preparations,private.p05_jobs,private.transactional_email_jobs,
    core.credit_deficits,core.reservations,core.freezes,core.quota_buckets,core.trial_offers,
    private.p02_sale_settlements,private.p03_sale_refunds,private.settlement_credit_units,private.settlement_movements,
    private.p04_trial_configuration in share mode nowait;
   lock table core.debts,core.debt_allocations,core.cash_movements,core.operation_receipts,
    core.audit_events,core.notifications,core.outbox_jobs,private.p06_contexts,
    core.sales,core.entitlement_accounts,core.entitlement_movements,core.products,core.product_versions,core.product_scopes,
    core.previews,private.purchase_documents,private.purchase_document_uses,private.preview_payloads,private.p06_previews
    in share row exclusive mode nowait;
  exception when lock_not_available then
   return jsonb_build_object('state','retry_wait');
  end;
 end if;

 src:=private.organization_sale_archive_source(j.request_id,j.org_id);
 if src->>'state'<>'ready' then return src;end if;
 if src->>'source_fingerprint' is distinct from a.source_fingerprint then perform private.fail('ORGANIZATION_SALE_ARCHIVE_SOURCE_CHANGED');end if;
 if phase='prepare' then
  update private.organization_sale_erasures set prepared_lease_hash=j.lease_hash where request_id=j.request_id;
  return (src-'selected')||jsonb_build_object(
  'source_project_ref',a.source_project_ref,'approval_id',a.approval_id,'retain_until',a.retain_until,
  'archive_scope_sha256',a.archive_scope_sha256,'archive_sha256',a.archive_sha256);
 end if;
 if j.lease_until<=clock_timestamp() or a.retain_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;

 selected:=src->'selected';
 erased_ids:=array(select distinct id::uuid from jsonb_each(selected) s cross join lateral jsonb_array_elements_text(s.value) id order by id::uuid);
 update private.organization_sale_erasures set permit_transaction=pg_catalog.pg_current_xact_id(),permit_rows=selected where request_id=j.request_id;
 delete from private.purchase_document_uses where (selected->'used_sales')?sale_id::text;
 delete from private.purchase_documents where org_id=j.org_id and (selected->'purchases')?preview_id::text;
 delete from private.preview_payloads where (selected->'previews')?preview_id::text;
 delete from private.p06_previews where org_id=j.org_id and (selected->'previews')?preview_id::text;
 delete from core.previews where org_id=j.org_id and (selected->'previews')?id::text;
 delete from core.entitlement_movements where org_id=j.org_id and (selected->'movements')?id::text;
 delete from core.entitlement_accounts where org_id=j.org_id and (selected->'accounts')?id::text;
 delete from core.debt_allocations where org_id=j.org_id and (selected->'sale_allocations')?id::text;
 delete from core.debts where org_id=j.org_id and (selected->'sale_debts')?id::text;
 delete from core.cash_movements where org_id=j.org_id and (selected->'sale_collections')?id::text;
 delete from private.p05_jobs c where c.org_id=j.org_id and (selected->'collection_jobs')?c.job_id::text and private.unclaimed_in_app_context(c);
 delete from core.outbox_jobs where org_id=j.org_id and (selected->'collection_jobs')?id::text;
 delete from core.notifications where org_id=j.org_id and (selected->'collection_notices')?id::text;
 delete from core.audit_events where org_id=j.org_id and (selected->'collection_events')?id::text;
 delete from private.p06_contexts where org_id=j.org_id and (selected->'collection_operations')?receipt_id::text;
 delete from core.operation_receipts where org_id=j.org_id and (selected->'collection_operations')?id::text;
 delete from core.sales where org_id=j.org_id and (selected->'sales')?id::text;
 delete from core.product_scopes where org_id=j.org_id and (selected->'scopes')?id::text;
 delete from core.product_versions where org_id=j.org_id and (selected->'versions')?id::text;
 delete from core.products where org_id=j.org_id and (selected->'products')?id::text;
 set constraints all immediate;

 if exists(select 1 from private.purchase_document_uses where sale_id=any(erased_ids))
  or exists(select 1 from private.purchase_documents where preview_id=any(erased_ids))
  or exists(select 1 from private.preview_payloads where preview_id=any(erased_ids))
  or exists(select 1 from private.p06_previews where preview_id=any(erased_ids))
  or exists(select 1 from core.previews where id=any(erased_ids))
  or exists(select 1 from core.entitlement_movements where id=any(erased_ids))
  or exists(select 1 from core.entitlement_accounts where id=any(erased_ids))
  or exists(select 1 from core.sales where id=any(erased_ids))
  or exists(select 1 from core.debts where id=any(erased_ids))
  or exists(select 1 from core.debt_allocations where id=any(erased_ids))
  or exists(select 1 from core.cash_movements where id=any(erased_ids))
  or exists(select 1 from core.outbox_jobs where id=any(erased_ids))
  or exists(select 1 from core.notifications where id=any(erased_ids))
  or exists(select 1 from core.audit_events where id=any(erased_ids))
  or exists(select 1 from private.p06_contexts where receipt_id=any(erased_ids))
  or exists(select 1 from core.operation_receipts where id=any(erased_ids))
  or exists(select 1 from core.product_scopes where id=any(erased_ids))
  or exists(select 1 from core.product_versions where id=any(erased_ids))
  or exists(select 1 from core.products where id=any(erased_ids))
 then perform private.fail('INTEGRITY_VIOLATION');end if;
 if j.lease_until<=clock_timestamp() or a.retain_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 update private.organization_sale_erasures set completed_at=clock_timestamp(),erased_subject_ids=erased_ids,
  permit_transaction=null,permit_rows=null,prepared_lease_hash=null where request_id=j.request_id;
 return jsonb_build_object('state','completed','archive_sha256',a.archive_sha256);
end$function$;
