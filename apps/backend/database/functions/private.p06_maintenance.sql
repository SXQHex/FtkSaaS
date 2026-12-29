CREATE OR REPLACE FUNCTION private.p06_maintenance(org uuid, lim integer DEFAULT 100)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare cutoff timestamptz:=statement_timestamp();crm_graph_ready boolean:=false;
begin
 perform private.p06_worker_scope(org);
 if lim is null or lim not between 1 and 500 then perform private.fail('VALIDATION_FAILED');end if;
 if not exists(select 1 from private.p06_previews p where p.org_id=org and p.expires_at<=cutoff)
  and not exists(select 1 from core.operation_receipts r join private.p06_contexts c on c.receipt_id=r.id
   where r.org_id=org and c.org_id=org and r.result_expires_at<=cutoff)
  and not exists(select 1 from core.files f join private.p06_export_files x on x.file_id=f.id
   where f.org_id=org and f.purpose='export' and f.expires_at<=cutoff) then return;end if;
 perform 1 from core.organizations where id=org for no key update;
 perform private.lock_worker_binding(org,'p06');
 lock table core.retention_holds in share mode;
 if exists(select 1 from core.import_jobs i where i.org_id=org and i.mapping->>'kind'='crm_applications'
  and (exists(select 1 from private.p06_previews p where p.preview_id=i.preview_id and p.org_id=i.org_id and p.expires_at<=cutoff)
   or exists(select 1 from private.p06_contexts c join core.operation_receipts r on r.id=c.receipt_id and r.org_id=c.org_id
    where c.org_id=i.org_id and r.business_reference=i.id and c.operation in ('import_preview_v1','import_apply_v1')
     and r.result_expires_at<=cutoff)))
 then crm_graph_ready:=private.p06_lock_crm_import_hold_graph();end if;

 with expired as materialized (
  select p.preview_id from private.p06_previews p
  where p.org_id=org and p.expires_at<=cutoff
  and not exists (select 1 from core.import_jobs i where i.org_id=p.org_id and i.preview_id=p.preview_id
   and i.mapping->>'kind'='crm_applications'
   and (not crm_graph_ready or exists(select 1 from private.p06_held_crm_import_rows(i.org_id,i.id))))
  and not exists(
   select 1 from core.retention_holds h
   where (h.subject_id=p.account_id and h.subject_table in ('accounts','core.accounts'))
    or (h.org_id=p.org_id and (
     (h.subject_id=p.org_id and h.subject_table in ('organizations','core.organizations'))
     or (h.subject_id=p.preview_id and h.subject_table in ('previews','core.previews','p06_previews','private.p06_previews'))
    ))
  )
  order by p.expires_at,p.preview_id limit lim for update of p skip locked
 )
 delete from private.p06_previews p using expired e where p.org_id=org and p.preview_id=e.preview_id;
 with expired as materialized (
  select c.receipt_id from core.operation_receipts r join private.p06_contexts c on c.receipt_id=r.id
  where c.org_id=org and r.org_id=org and r.result_expires_at<=cutoff
  and not exists (select 1 from core.import_jobs i where i.org_id=c.org_id and i.org_id=r.org_id and i.id=r.business_reference
   and c.operation in ('import_preview_v1','import_apply_v1') and i.mapping->>'kind'='crm_applications'
   and (not crm_graph_ready or exists(select 1 from private.p06_held_crm_import_rows(i.org_id,i.id))))
  and not exists(
   select 1 from core.retention_holds h
   where (h.subject_id=c.account_id and h.subject_table in ('accounts','core.accounts'))
    or (h.org_id=c.org_id and (
     (h.subject_id=c.org_id and h.subject_table in ('organizations','core.organizations'))
     or (h.subject_id=c.receipt_id and h.subject_table in ('operation_receipts','core.operation_receipts','p06_contexts','private.p06_contexts'))
    ))
  )
  order by r.result_expires_at,r.id limit lim for update of c skip locked
 )
 delete from private.p06_contexts c using expired e where c.org_id=org and c.receipt_id=e.receipt_id;
 perform private.p06_expire_exports(org,lim);
end $function$;
