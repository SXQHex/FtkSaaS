CREATE OR REPLACE FUNCTION private.organization_directory_archive_source(target_request uuid, target_org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
declare policy_request core.privacy_requests;organization core.organizations;owner_link uuid;
 root_ops uuid[];ops uuid[];events uuid[];notice_ids uuid[];job_ids uuid[];
 sale_subjects uuid[];document_subjects uuid[];setting_keys text[];
 selected jsonb;fingerprint text;scope jsonb;counts jsonb;
 import_src jsonb;import_jobs uuid[];import_files uuid[];import_previews uuid[];import_unaudited uuid[];exports uuid[];
begin
 select * into policy_request from core.privacy_requests p where p.id=target_request and p.org_id=target_org
  and p.kind='organization_delete' and p.state in ('requested','running','partial')
  and p.scope=jsonb_build_object('kind','organization','org_id',target_org,'account_id',null,'all_data',true);
 select * into organization from core.organizations where id=target_org and state='deletion_pending';
 if policy_request.id is null or organization.id is null then perform private.fail('FORBIDDEN');end if;
 select l.id into owner_link from core.account_links l join core.accounts a on a.id=l.account_id and a.state='active'
 where l.org_id=target_org and l.person_id=organization.owner_person_id and l.account_id=policy_request.requester_account_id
  and l.state='active' and l.verified_at is not null;
 if owner_link is null then perform private.fail('INTEGRITY_VIOLATION');end if;

 if exists(select 1 from core.retention_holds h where h.org_id=target_org or (
  h.org_id is null and h.subject_table in ('accounts','core.accounts','users','auth.users')
  and exists(select 1 from core.account_links l join core.accounts a on a.id=l.account_id
   where l.org_id=target_org and h.subject_id in (a.id,a.auth_user_id))
 )) then return jsonb_build_object('state','held');end if;

 -- Domain stages and the file census must already have processed their live
 -- sources. This archive handles only the remaining directory and audit data.
 if not exists(select 1 from private.organization_managed_file_erasure_receipts where request_id=target_request and org_id=target_org)
  or exists(select 1 from core.sales where org_id=target_org)
  or exists(select 1 from core.documents where org_id=target_org)
  or exists(select 1 from private.platform_invoices where org_id=target_org)
  or exists(select 1 from core.saas_payment_verifications where org_id=target_org)
  or exists(select 1 from core.saas_subscriptions s where s.org_id=target_org and not (
   s.state='pending_payment' and s.cancel_at_period_end and s.starts_at is null and s.period_end is null and s.grace_until is null))
 then return jsonb_build_object('state','blocked','reason','open_domain_erasure');end if;

 import_src:=private.organization_directory_import_sources(target_request,target_org);
 if import_src->>'state'<>'ready' then return import_src;end if;
 import_jobs:=array(select x::uuid from jsonb_array_elements_text(import_src->'jobs') x);
 import_files:=array(select x::uuid from jsonb_array_elements_text(import_src->'files') x);
 import_previews:=array(select x::uuid from jsonb_array_elements_text(import_src->'previews') x);
 import_unaudited:=array(select x::uuid from jsonb_array_elements_text(import_src->'unaudited_ops') x);
 exports:=private.organization_purged_exports(target_org);
 if exists(select 1 from core.report_jobs x where x.org_id=target_org and not x.id=any(exports))
  or exists(select 1 from private.p06_jobs x where x.org_id=target_org and x.operation='report_build_v1' and not x.job_id=any(exports))
 then return jsonb_build_object('state','blocked','reason','unproved_export_history');end if;
 sale_subjects:=coalesce((select a.erased_subject_ids from private.organization_sale_erasures a
  where a.request_id=target_request and a.org_id=target_org and a.completed_at is not null),'{}');
 document_subjects:=coalesce((select a.erased_subject_ids from private.organization_signed_document_erasures a
  where a.request_id=target_request and a.org_id=target_org and a.completed_at is not null),'{}');

 root_ops:=array(select r.id from core.operation_receipts r where r.org_id=target_org and r.state='succeeded'
  and ((r.operation in ('privacy_execute_v1','organization_delete_apply_v1') and r.business_reference=target_request)
   or (r.operation='organization_create_v1' and r.business_reference=target_org
    and r.result#>>'{data,primary_id}'=target_org::text)));
 ops:=array(select r.id from core.operation_receipts r where r.org_id=target_org and not r.id=any(root_ops) order by r.id);
 events:=array(select e.id from core.audit_events e where e.org_id=target_org and e.operation_id=any(ops) order by e.id);
 if cardinality(ops)=0 then return jsonb_build_object('state','blocked','reason','directory_history_missing');end if;
 if cardinality(events)=cardinality(ops)-cardinality(import_unaudited) then
  -- The worker records an export that gave up without an operation.
  events:=events||array(select e.id from core.audit_events e where e.org_id=target_org and e.operation_id is null and e.action='report_build_v1'
   and e.subject_table='report_jobs' and e.subject_id=any(exports) order by e.id);
 else return jsonb_build_object('state','blocked','reason','unproved_directory_history');end if;
 if exists(
   select 1 from core.audit_events e where e.org_id=target_org and not e.id=any(events)
    and (e.operation_id is null or not e.operation_id=any(root_ops))
 ) or exists(
  select 1 from core.operation_receipts r
  left join core.audit_events e on e.org_id=r.org_id and e.operation_id=r.id
  where r.id=any(ops) and not r.id=any(import_unaudited) and (
   r.state not in ('succeeded','result_expired') or e.action is distinct from r.operation
   or private.organization_directory_operation_subject(r.operation) is distinct from e.subject_table
   or e.subject_id is distinct from r.business_reference
   or case e.subject_table
     when 'document_acceptances' then not e.subject_id=any(document_subjects)
     when 'document_versions' then not e.subject_id=any(document_subjects)
     when 'files' then not (e.subject_id=any(document_subjects) or (
      e.subject_id=any(import_files) and r.operation in ('import_upload_prepare_v1','file_upload_complete_v1')))
     when 'import_jobs' then not e.subject_id=any(import_jobs)
     when 'report_jobs' then not e.subject_id=any(exports)
     when 'sales' then not e.subject_id=any(sale_subjects)
     when 'product_versions' then not e.subject_id=any(sale_subjects)
     when 'accounts' then not exists(select 1 from private.frontend_settings_history x where x.operation_id=r.id
       and x.actor_account_id=r.actor_account_id and x.actor_account_id=e.subject_id
       and (x.scope_key='organization:'||target_org or x.scope_key like 'center:'||target_org||':%'
        or x.scope_key like 'member:'||target_org||':%'))
     when 'availability_rules' then not exists(select 1 from core.availability_rules x where x.org_id=target_org and x.id=e.subject_id)
     when 'centers' then not exists(select 1 from core.centers x where x.org_id=target_org and x.id=e.subject_id)
     when 'center_disciplines' then not exists(select 1 from core.center_disciplines x where x.org_id=target_org and x.id=e.subject_id)
     when 'center_relationships' then not exists(select 1 from core.center_relationships x where x.org_id=target_org and x.id=e.subject_id)
     when 'role_assignments' then not exists(select 1 from core.role_assignments x where x.org_id=target_org and x.id=e.subject_id)
     when 'classes' then not exists(select 1 from core.classes x where x.org_id=target_org and x.id=e.subject_id)
     when 'disciplines' then not exists(select 1 from core.disciplines x where x.org_id=target_org and x.id=e.subject_id)
     when 'people' then not exists(select 1 from core.people x where x.org_id=target_org and x.id=e.subject_id)
     when 'rooms' then not exists(select 1 from core.rooms x where x.org_id=target_org and x.id=e.subject_id)
     else true end
  )
 ) then return jsonb_build_object('state','blocked','reason','unproved_directory_history');end if;

 select array(select s.scope_key from private.frontend_settings s
  where s.scope_org_id=target_org and (
   (s.scope='organization' and s.scope_key='organization:'||target_org)
   or (s.scope='center' and exists(select 1 from core.centers c where c.org_id=target_org
    and c.id=s.scope_center_id and s.scope_key='center:'||target_org||':'||c.id))
   or (s.scope='member' and s.scope_account_id is not null and s.scope_key='member:'||target_org||':'||s.scope_account_id))
  order by s.scope_key) into setting_keys;
 if exists(select 1 from private.frontend_settings_history h
  where (h.operation_id=any(ops)) is distinct from (h.scope_key=any(setting_keys)))
  or exists(select 1 from private.frontend_settings_history h
   join core.operation_receipts r on r.id=h.operation_id where h.operation_id=any(ops) and (
    r.operation<>'settings_update_v1' or r.actor_account_id is distinct from h.actor_account_id
    or (h.scope_key like 'member:'||target_org||':%' and h.scope_key<>'member:'||target_org||':'||h.actor_account_id)
   ))
  or exists(select 1 from private.p06_contexts c where c.receipt_id=any(ops))
  or exists(select 1 from private.frontend_settings_previews v where v.scope_key=any(setting_keys))
 then return jsonb_build_object('state','blocked','reason','unproved_directory_settings');end if;

 with selected_queue as (
  select q.id,q.notification_id from core.outbox_jobs q
  join core.notifications n on n.org_id=q.org_id and n.id=q.notification_id
  join core.audit_events e on e.org_id=q.org_id and e.id=any(events)
   and n.kind=e.action and n.subject_id=e.subject_id
  where q.org_id=target_org and q.kind='in_app' and q.state<>'running' and q.lease_until is null and q.provider_reference is null
   and exists(select 1 from core.people p where p.org_id=target_org and p.id=n.recipient_person_id)
   and n.payload=jsonb_build_object('template_key',e.action,'subject',jsonb_build_object('type',e.subject_table,'id',e.subject_id))
   and (q.dedupe_key=e.operation_id::text or (e.action='sale_terminate_apply_v1'
    and q.dedupe_key=e.operation_id||':'||n.recipient_person_id||':'||n.subject_id))
 )
 select array(select q.id from selected_queue q order by q.id),
  array(select distinct q.notification_id from selected_queue q order by q.notification_id)
 into job_ids,notice_ids;
 if exists(select 1 from core.outbox_jobs q where q.org_id=target_org and not q.id=any(job_ids)
  and not q.id=any(import_jobs||exports)
  and not exists(
   select 1 from core.audit_events e join core.notifications n on n.org_id=e.org_id and n.id=q.notification_id
   where e.org_id=target_org and e.operation_id=any(root_ops) and q.dedupe_key=e.operation_id::text
    and n.kind=e.action and n.subject_id=e.subject_id and n.recipient_person_id=organization.owner_person_id
    and n.payload=jsonb_build_object('template_key',e.action,'subject',jsonb_build_object('type',e.subject_table,'id',e.subject_id))
    and q.kind='in_app' and q.state<>'running' and q.lease_until is null and q.provider_reference is null
  ))
  or exists(select 1 from core.notifications n where n.org_id=target_org and not n.id=any(notice_ids)
   and not exists(select 1 from core.audit_events e where e.org_id=target_org and e.operation_id=any(root_ops)
     and e.action=n.kind and e.subject_id=n.subject_id and n.recipient_person_id=organization.owner_person_id
    and n.payload=jsonb_build_object('template_key',e.action,'subject',jsonb_build_object('type',e.subject_table,'id',e.subject_id))))
  or exists(select 1 from private.p05_jobs j where j.job_id=any(job_ids) and not private.unclaimed_in_app_context(j))
  or exists(select 1 from core.outbox_jobs q where q.notification_id=any(notice_ids) and not q.id=any(job_ids))
 then return jsonb_build_object('state','blocked','reason','unproved_directory_queue');end if;

 -- Snapshot only owned rows. Raw values contribute to a digest and stay out
 -- of the archive, which carries only reviewed critical audit evidence.
 with sources(kind,id,body) as (
  select 'links',l.id::text,to_jsonb(l) from core.account_links l where l.org_id=target_org and l.id<>owner_link
  union all select 'events',e.id::text,to_jsonb(e) from core.audit_events e where e.id=any(events)
  union all select 'operations',r.id::text,to_jsonb(r) from core.operation_receipts r where r.id=any(ops)
  union all select 'notices',n.id::text,to_jsonb(n) from core.notifications n where n.id=any(notice_ids)
  union all select 'jobs',q.id::text,to_jsonb(q) from core.outbox_jobs q where q.id=any(job_ids||import_jobs||exports)
  union all select 'export_jobs',x.id::text,to_jsonb(x) from core.report_jobs x where x.id=any(exports)
  union all select 'export_workers',w.job_id::text,to_jsonb(w) from private.p06_jobs w where w.job_id=any(exports)
  union all select 'export_files',f.id::text,to_jsonb(f) from core.files f join core.report_jobs x on x.file_id=f.id where x.id=any(exports)
  union all select 'import_jobs',i.id::text,to_jsonb(i) from core.import_jobs i where i.id=any(import_jobs)
  union all select 'import_rows',r.id::text,to_jsonb(r) from core.import_rows r where r.job_id=any(import_jobs)
  union all select 'import_workers',w.job_id::text,to_jsonb(w) from private.p06_jobs w where w.job_id=any(import_jobs)
  union all select 'import_previews',p.id::text,to_jsonb(p) from core.previews p where p.id=any(import_previews)
  union all select 'import_files',f.id::text,to_jsonb(f) from core.files f where f.id=any(import_files)
  union all select 'import_upload_owners',u.file_id::text,to_jsonb(u) from private.p06_files u where u.file_id=any(import_files)
  union all select 'import_sources',target_org::text,jsonb_agg(to_jsonb(s) order by s.source_namespace,s.source_key)
   from private.p06_sources s where s.org_id=target_org having count(*)>0
  union all select 'import_config',c.org_id::text,to_jsonb(c) from private.p06_configuration c
   where c.org_id=target_org and cardinality(import_jobs||exports)>0
  union all select 'import_worker_scopes',s.db_role::text,to_jsonb(s) from private.p06_worker_scopes s
   where s.org_id=target_org and cardinality(import_jobs||exports)>0
  union all select 'availability',r.id::text,to_jsonb(r) from core.availability_rules r where r.org_id=target_org
  union all select 'center_disciplines',r.id::text,to_jsonb(r) from core.center_disciplines r where r.org_id=target_org
  union all select 'relationships',r.id::text,to_jsonb(r) from core.center_relationships r where r.org_id=target_org
  union all select 'centers',r.id::text,to_jsonb(r) from core.centers r where r.org_id=target_org
  union all select 'classes',r.id::text,to_jsonb(r) from core.classes r where r.org_id=target_org
  union all select 'disciplines',r.id::text,to_jsonb(r) from core.disciplines r where r.org_id=target_org
  union all select 'roles',r.id::text,to_jsonb(r) from core.role_assignments r where r.org_id=target_org
  union all select 'rooms',r.id::text,to_jsonb(r) from core.rooms r where r.org_id=target_org
  union all select 'center_origins',r.center_id::text,to_jsonb(r) from private.center_preparation_origins r where r.org_id=target_org
  union all select 'person_origins',r.person_id::text,to_jsonb(r) from private.person_origins r where r.org_id=target_org
  union all select 'settings',s.scope_key,to_jsonb(s)-array['scope_org_id','scope_center_id','scope_account_id'] from private.frontend_settings s where s.scope_key=any(setting_keys)
  union all select 'settings_history',s.id::text,to_jsonb(s) from private.frontend_settings_history s where s.scope_key=any(setting_keys)
  union all select 'uploads',r.org_id::text,to_jsonb(r) from private.p05_upload_configuration r where r.org_id=target_org
  union all select 'subscriber_numbers',r.number::text,to_jsonb(r) from private.subscriber_numbers r where r.org_id=target_org
  union all select 'subscriber_counter',r.org_id::text,to_jsonb(r) from private.subscriber_counters r where r.org_id=target_org
 ), groups as (
  select kind,jsonb_agg(id order by id) ids,count(*) n,
   encode(extensions.digest(jsonb_agg(body order by id)::text,'sha256'),'hex') digest
  from sources group by kind
 )
 select jsonb_object_agg(kind,ids),jsonb_object_agg(kind,n),encode(extensions.digest(jsonb_object_agg(kind,digest)::text,'sha256'),'hex')
 into selected,counts,fingerprint from groups;

 select jsonb_build_object('org_id',target_org,'request_id',target_request,'row_counts',counts,'events',coalesce((
  select jsonb_agg(jsonb_build_object('audit_id',e.id,'operation_id',e.operation_id,'action',e.action,
    'occurred_at',e.created_at,'subject_table',e.subject_table,'subject_id',e.subject_id)
    order by e.id)
  from core.audit_events e where e.id=any(events) and e.action in (
   'center_manager_assign_v1','role_assign_v1','document_accept_v1','document_version_publish_v1','sale_apply_v1','sale_terminate_apply_v1'
  ) or e.id=any(events) and e.action='settings_update_v1' and exists(
   select 1 from private.frontend_settings_history h where h.operation_id=e.operation_id
    and (h.before_values->'security_policy',h.before_values->'permission_templates')
     is distinct from (h.after_values->'security_policy',h.after_values->'permission_templates')
  )
 ),'[]'::jsonb)) into scope;
 return jsonb_build_object('state','ready','scope',scope,'source_fingerprint',fingerprint,'selected',selected);
end$function$;
