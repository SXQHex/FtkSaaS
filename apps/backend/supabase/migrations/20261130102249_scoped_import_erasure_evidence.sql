begin;

-- Proof readers take exclusive transaction locks; concurrent evidence writers share them.
-- The names isolate this protocol from other uses of advisory locks.
create function private.p07_import_evidence_key(scope text, resource uuid)
returns bigint language sql immutable strict parallel safe security invoker set search_path='' as $$
 select hashtextextended('p07.import.'||scope||'.'||resource,0)
$$;

create function private.p07_require_import_evidence(scope text, resource uuid)
returns void language plpgsql volatile strict security invoker set search_path='' as $$
begin
 if not pg_try_advisory_xact_lock(private.p07_import_evidence_key(scope,resource)) then
  raise lock_not_available using message='Import erasure evidence is being written';
 end if;
end$$;

create function private.p07_import_evidence_write(scope text, before_id uuid, after_id uuid)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
 if before_id is not null then
  perform pg_advisory_xact_lock_shared(private.p07_import_evidence_key(scope,before_id));
 end if;
 if after_id is not null and after_id is distinct from before_id then
  perform pg_advisory_xact_lock_shared(private.p07_import_evidence_key(scope,after_id));
 end if;
end$$;

-- Runs for direct SQL, the API and workers. OLD and NEW protect moves between scopes.
create function private.p07_guard_import_evidence_write()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 case tg_argv[0]
 when 'job' then
  if old.kind='p06.import' or new.kind='p06.import' then
   perform private.p07_import_evidence_write('job',old.id,new.id);
  end if;
 when 'preview' then
  perform private.p07_import_evidence_write('preview',old.preview_id,new.preview_id);
 when 'receipt' then
  perform private.p07_import_evidence_write('receipt',old.receipt_id,new.receipt_id);
 when 'holds' then
  perform private.p07_import_evidence_write('org',old.org_id,new.org_id);
  -- An account hold applies to its imports even if the hold names another tenant or no tenant.
  perform private.p07_import_evidence_write('account',
   case when old.subject_table in ('accounts','core.accounts') then old.subject_id end,
   case when new.subject_table in ('accounts','core.accounts') then new.subject_id end);
 when 'org' then
  perform private.p07_import_evidence_write('org',old.org_id,new.org_id);
 else raise exception 'Unknown import evidence scope';
 end case;
 if tg_op='DELETE' then return old;end if;
 return new;
end$$;

revoke all on function private.p07_import_evidence_key(text,uuid),private.p07_require_import_evidence(text,uuid),
 private.p07_import_evidence_write(text,uuid,uuid),private.p07_guard_import_evidence_write() from public,anon,authenticated,service_role;

create trigger p07_import_evidence_write before insert or update or delete on core.import_jobs
 for each row execute function private.p07_guard_import_evidence_write('org');
create trigger p07_import_evidence_write before insert or update or delete on core.import_rows
 for each row execute function private.p07_guard_import_evidence_write('org');
create trigger p07_import_evidence_write before insert or update or delete on core.previews
 for each row execute function private.p07_guard_import_evidence_write('org');
create trigger p07_import_evidence_write before insert or update or delete on core.operation_receipts
 for each row execute function private.p07_guard_import_evidence_write('org');
create trigger p07_import_evidence_write before insert or update or delete on core.public_applications
 for each row execute function private.p07_guard_import_evidence_write('org');
create trigger p07_import_evidence_write before insert or update or delete on core.person_contacts
 for each row execute function private.p07_guard_import_evidence_write('org');
create trigger p07_import_evidence_write before insert or update or delete on core.leads
 for each row execute function private.p07_guard_import_evidence_write('org');
create trigger p07_import_evidence_write before insert or update or delete on private.p06_jobs
 for each row execute function private.p07_guard_import_evidence_write('org');
create trigger p07_import_evidence_write before insert or update or delete on private.p06_sources
 for each row execute function private.p07_guard_import_evidence_write('org');
create trigger p07_import_evidence_write before insert or update or delete on private.organization_import_rejected_row_evidence
 for each row execute function private.p07_guard_import_evidence_write('org');
create trigger p07_import_evidence_write before insert or update or delete on private.organization_import_source_erasure_approvals
 for each row execute function private.p07_guard_import_evidence_write('org');
create trigger p07_import_evidence_write before insert or update or delete on core.retention_holds
 for each row execute function private.p07_guard_import_evidence_write('holds');
create trigger p07_import_evidence_write before insert or update or delete on core.outbox_jobs
 for each row execute function private.p07_guard_import_evidence_write('job');
create trigger p07_import_evidence_write before insert or update or delete on private.p06_contexts
 for each row execute function private.p07_guard_import_evidence_write('receipt');
create trigger p07_import_evidence_write before insert or update or delete on private.preview_payloads
 for each row execute function private.p07_guard_import_evidence_write('preview');
create trigger p07_import_evidence_write before insert or update or delete on private.p06_previews
 for each row execute function private.p07_guard_import_evidence_write('preview');

CREATE OR REPLACE FUNCTION private.p07_storage_import_target(j private.p07_privacy_jobs, target uuid)
 RETURNS core.files
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare p core.privacy_requests;f core.files;u uuid;
begin
 select * into p from core.privacy_requests where id=j.request_id and org_id is not distinct from j.org_id for share;
 select x.* into f from core.files x join private.p06_files s on s.file_id=x.id where x.id=target for share of x,s;
 select account_id into u from private.p06_files where file_id=f.id;
 if p.id is null or p.state not in ('requested','running','partial') or f.id is null or u is null
  or f.purpose<>'import' or f.object_key is distinct from (f.org_id::text||'/'||f.id::text)
  or f.mime<>'text/csv' or f.checksum is null or f.checksum !~ '^[a-f0-9]{64}$' or f.size_bytes not between 1 and 2097152
  or exists(select 1 from core.report_jobs n where n.org_id=f.org_id and n.file_id=f.id)
  or exists(select 1 from private.p06_export_files n where n.file_id=f.id)
  or exists(select 1 from core.document_versions n where n.org_id=f.org_id and n.file_id=f.id)
  or exists(select 1 from private.p05_files n where n.file_id=f.id)
  or exists(select 1 from private.digital_document_contents n where n.file_id=f.id) then perform private.fail('FORBIDDEN');end if;
 if f.state='pending_upload' then
  if f.expires_at is null or f.expires_at>clock_timestamp() then perform private.fail('FORBIDDEN');end if;
 elsif f.state<>'ready' or f.expires_at is not null or j.org_id is null or p.scope->'all_data' is distinct from 'true'::jsonb then
  perform private.fail('FORBIDDEN');
 end if;
 if j.org_id is null then
  if p.kind<>'account_delete' or p.scope->>'account_id' is distinct from u::text or p.requester_account_id<>u
   or not exists(select 1 from core.accounts a where a.id=u and a.state='deletion_pending' for share) then perform private.fail('FORBIDDEN');end if;
 elsif p.kind<>'organization_delete' or p.scope->>'org_id' is distinct from f.org_id::text or f.org_id<>j.org_id
  or not exists(select 1 from core.organizations o where o.id=j.org_id and o.state='deletion_pending' for share) then perform private.fail('FORBIDDEN');
 end if;
 -- A first import link cannot appear between classifying a ready file and deleting its object.
 if f.state='ready' then perform private.p07_require_import_evidence('org',f.org_id);end if;
 if exists(select 1 from core.import_jobs i where i.file_id=f.id)
  and not private.p07_linked_import_source_ready(j,f,u) then perform private.fail('FORBIDDEN');end if;
 return f;
end$function$;

CREATE OR REPLACE FUNCTION private.p07_linked_import_source_ready(j private.p07_privacy_jobs, f core.files, u uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare receipt uuid;i core.import_jobs;w private.p06_jobs;approval private.organization_import_source_erasure_approvals;
begin
 if j.org_id is distinct from f.org_id or j.org_id is null or f.state<>'ready' or f.expires_at is not null
  or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return false;end if;
 -- Composite tenant foreign keys bind import jobs, files and rows. Detached copies are keyed by their parent IDs.
 perform private.p07_require_import_evidence('org',f.org_id);
 select * into approval from private.organization_import_source_erasure_approvals a
 where a.request_id=j.request_id and a.org_id=f.org_id and a.file_id=f.id and a.checksum=f.checksum
  and a.instance_id=(pg_catalog.pg_control_system()).system_identifier::text for share;
 if approval.approval_id is null then return false;end if;
 select * into i from core.import_jobs where id=approval.import_job_id and org_id=f.org_id
  and center_id=f.center_id and file_id=f.id and requester_account_id=u and file_checksum=f.checksum and state='succeeded';
 if i.id is null or exists(select 1 from core.import_jobs x where x.file_id=f.id and x.id<>i.id) then return false;end if;
 perform private.p07_require_import_evidence('job',i.id);
 perform private.p07_require_import_evidence('preview',i.preview_id);
 for receipt in select r.id from core.operation_receipts r where r.org_id=i.org_id and r.business_reference=i.id order by r.id loop
  perform private.p07_require_import_evidence('receipt',receipt);
 end loop;
 select * into w from private.p06_jobs where job_id=i.id and org_id=i.org_id and center_id=i.center_id
  and account_id=i.requester_account_id and person_id=f.owner_person_id and phase='apply' and operation='import_rows_process_v1'
  and request->>'file_id'=f.id::text and request->>'source_namespace'=i.source_namespace
  and safe_error_code is null and progress_count=total_count and total_count>0
  and result_reference=jsonb_build_object('type','import_jobs','id',i.id);
 if w.job_id is null or not exists(select 1 from core.outbox_jobs o where o.id=i.id and o.org_id=i.org_id
  and o.kind='p06.import' and o.dedupe_key='p06.import:'||i.id::text and o.state='succeeded'
  and o.lease_until is null and o.provider_reference is null)
  or not exists(select 1 from core.previews p where p.id=i.preview_id and p.org_id=i.org_id
   and p.actor_account_id=u and p.operation='import_apply_v1' and p.state='applied')
  or exists(select 1 from core.import_jobs x where x.preview_id=i.preview_id and x.id<>i.id)
  or not exists(select 1 from core.operation_receipts r where r.business_reference=i.id and r.org_id=i.org_id
   and r.operation='import_rows_process_v1' and r.state='succeeded'
   and r.result#>'{data,result_reference}'=w.result_reference and r.result#>>'{data,state}'='succeeded')
 then return false;end if;
 if exists(select 1 from private.p06_previews p where p.preview_id=i.preview_id)
  or exists(select 1 from private.preview_payloads p where p.preview_id=i.preview_id)
  or exists(select 1 from private.p06_contexts c join core.operation_receipts r on r.id=c.receipt_id
   where r.org_id=i.org_id and r.business_reference=i.id and c.operation in ('import_preview_v1','import_apply_v1'))
  or w.total_count<>(select count(*) from core.import_rows r where r.job_id=i.id)
 then return false;end if;
 if i.mapping->>'kind'='crm_applications' then
  return w.request->'mapping' is not distinct from i.mapping and exists(
   select 1 from core.previews p where p.id=i.preview_id and p.org_id=i.org_id and p.scope_hash=md5(w.request::text))
   and w.total_count=(select count(*) from private.p07_crm_import_source_rows(i));
 end if;
 return not exists(
  select 1 from core.import_rows r
  left join private.p06_sources s on s.org_id=r.org_id and s.center_id=r.center_id
   and s.source_namespace=r.source_namespace and s.source_key=r.source_key
  left join core.operation_receipts op on op.id=s.operation_id and op.org_id=r.org_id
   and op.operation='import_rows_process_v1' and op.state='succeeded'
  left join private.organization_import_rejected_row_evidence w0 on w0.request_id=j.request_id
   and w0.org_id=i.org_id and w0.import_job_id=i.id and w0.file_id=f.id and w0.file_checksum=f.checksum
   and w0.import_row_id=r.id and w0.row_version=r.version and w0.row_state=r.state
  where r.job_id=i.id and (
   r.org_id<>i.org_id or r.center_id<>i.center_id or r.source_namespace<>i.source_namespace
   or r.payload<>'{}'::jsonb or case r.state
    when 'applied' then op.id is null or s.import_kind<>'students' or s.payload_hash!~'^[a-f0-9]{64}$'
     or s.created_references->0 is distinct from jsonb_build_object('type','people','id',s.person_id)
     or jsonb_path_query_array(s.created_references,'$[*].id') is distinct from to_jsonb(r.created_references)
    when 'invalid' then w0.import_row_id is null or cardinality(r.created_references)<>0
    when 'failed' then w0.import_row_id is null or cardinality(r.created_references)<>0
    else true
   end
   or exists(select 1 from core.public_applications a where a.org_id=r.org_id and a.import_row_id=r.id)
  )
 );
end$function$;

CREATE OR REPLACE FUNCTION private.p07_storage_import_held(f core.files, object_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if f.purpose='import' and f.state='ready' then
  perform private.p07_require_import_evidence('org',f.org_id);
  perform private.p07_require_import_evidence('account',(select s.account_id from private.p06_files s where s.file_id=f.id));
 else
  lock table core.retention_holds in share mode;
 end if;
 return exists(
  select 1 from core.retention_holds h
  where (h.subject_table in ('accounts','core.accounts') and h.subject_id=(select s.account_id from private.p06_files s where s.file_id=f.id))
   or (h.org_id=f.org_id and (
    (h.subject_table in ('organizations','core.organizations') and h.subject_id=f.org_id)
    or (h.subject_table in ('files','core.files','p06_files','private.p06_files') and h.subject_id=f.id)
    or (h.subject_table in ('objects','storage.objects') and h.subject_id=object_id)
    or (h.subject_table in ('people','core.people') and h.subject_id=f.owner_person_id)
    or (h.subject_table in ('centers','core.centers') and h.subject_id=f.center_id)
   ))
 );
end$function$;

commit;
