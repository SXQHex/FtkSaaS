CREATE OR REPLACE FUNCTION private.organization_billing_history_source(target_request uuid, target_org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
declare policy_request core.privacy_requests;org core.organizations;scope jsonb;selected_rows jsonb;row_fingerprint jsonb;
 operation_ids uuid[];event_ids uuid[];notification_ids uuid[];job_ids uuid[];source_ids uuid[];
 operation_count bigint;authority private.settlement_authority_versions;clear_authority boolean;fingerprint text;
 billing_operations constant text[]:=array['platform_invoice_publish_v1','platform_invoice_upload_prepare_v1','saas_payment_submit_v1','saas_payment_verify_v1'];
begin
 select * into policy_request from core.privacy_requests p where p.id=target_request and p.org_id=target_org
  and p.kind='organization_delete' and p.state in ('requested','running','partial')
  and p.scope=jsonb_build_object('kind','organization','org_id',target_org,'account_id',null,'all_data',true);
 select * into org from core.organizations where id=target_org and state='deletion_pending';
 if policy_request.id is null or org.id is null then perform private.fail('FORBIDDEN');end if;
 select count(*) into operation_count from core.operation_receipts r
 where r.org_id=target_org and r.operation=any(billing_operations);
 if operation_count=0 then return jsonb_build_object('state','blocked','reason','billing_history_missing');end if;

 with rows as (
  select r as receipt,e as event,n as notice,q as job,coalesce(i.invoice_id,e.subject_id) as source_record_id
  from core.operation_receipts r
  join core.audit_events e on e.org_id=r.org_id and e.operation_id=r.id and e.action=r.operation
  left join private.organization_invoice_erasures i
   on i.request_id=target_request and i.org_id=r.org_id and i.completed_at is not null
   and i.invoice_id::text=e.diff->>'invoice_id'
   and r.operation in ('platform_invoice_publish_v1','platform_invoice_upload_prepare_v1')
  left join private.organization_billing_erasures b
   on b.request_id=target_request and b.org_id=r.org_id and b.completed_at is not null
   and e.subject_id=any(b.payment_subject_ids)
  left join core.outbox_jobs q on q.org_id=r.org_id and q.dedupe_key=r.id::text
  left join core.notifications n on n.org_id=q.org_id and n.id=q.notification_id
  where r.org_id=target_org and r.operation=any(billing_operations) and r.state in ('succeeded','result_expired')
   and (
    (i.invoice_id is not null and e.subject_table='organizations' and e.subject_id=target_org
     and r.business_reference=target_org and e.diff=jsonb_build_object('invoice_id',i.invoice_id)
     and (r.result is null or
          case r.operation when 'platform_invoice_publish_v1' then r.result#>>'{data,id}'
                           else r.result#>>'{data,invoice_id}' end=i.invoice_id::text))
    or
    (b.request_id is not null and r.operation in ('saas_payment_submit_v1','saas_payment_verify_v1')
     and e.subject_table='saas_payment_verifications' and r.business_reference=e.subject_id
     and (r.result is null or r.result#>>'{data,primary_id}'=e.subject_id::text))
   )
   and (q.id is null or (q.kind='in_app' and q.state<>'running' and q.lease_until is null and q.provider_reference is null
    and n.id is not null and n.recipient_person_id=org.owner_person_id and n.kind=e.action and n.subject_id=e.subject_id
    and n.payload=jsonb_build_object('template_key',e.action,'subject',jsonb_build_object('type',e.subject_table,'id',e.subject_id))))
 ), archive_rows as (
  select (x.receipt).id as operation_id,(x.event).id as audit_id,x.source_record_id,(x.event).action,
   (x.event).created_at as occurred_at,(x.event).subject_id,(x.event).subject_table from rows x
 )
 select
  array(select a.operation_id from archive_rows a order by a.operation_id),
  array(select a.audit_id from archive_rows a order by a.audit_id),
  array(select (x.notice).id from rows x where (x.notice).id is not null order by (x.notice).id),
  array(select (x.job).id from rows x where (x.job).id is not null order by (x.job).id),
  array(select distinct a.source_record_id from archive_rows a order by a.source_record_id),
  (select jsonb_agg(to_jsonb(a) order by a.operation_id) from archive_rows a),
  (select jsonb_agg(to_jsonb(x) order by (x.receipt).id) from rows x)
 into operation_ids,event_ids,notification_ids,job_ids,source_ids,scope,row_fingerprint;

 if cardinality(operation_ids)<>operation_count or
  cardinality(array(select distinct id from unnest(operation_ids) id))<>operation_count then
  return jsonb_build_object('state','blocked','reason','unproved_billing_history');
 end if;
 if exists(
  select 1 from private.p06_contexts c join core.operation_receipts r on r.id=c.receipt_id
  where c.receipt_id=any(operation_ids) and (c.org_id is distinct from target_org or c.operation<>r.operation)
 ) then return jsonb_build_object('state','blocked','reason','mixed_billing_context');end if;

 if exists(select 1 from private.p05_jobs c where c.job_id=any(job_ids) and not private.unclaimed_in_app_context(c)) then
  return jsonb_build_object('state','blocked','reason','unproved_billing_queue');end if;
 if exists(select 1 from core.retention_holds h where
  (h.org_id=target_org and h.subject_id=any(array[target_request,target_org]||source_ids||operation_ids||event_ids||notification_ids||job_ids))
  or (h.org_id is null and h.subject_table='accounts' and h.subject_id=policy_request.requester_account_id)) then
  return jsonb_build_object('state','held');
 end if;
 select * into authority from private.settlement_authority_versions where org_id=target_org;
 clear_authority:=authority.org_id is not null and authority.version=1 and not exists(
  select 1 from private.settlement_grants where org_id=target_org union all
  select 1 from private.settlement_requests where org_id=target_org union all
  select 1 from private.settlement_movements where org_id=target_org union all
  select 1 from private.settlement_records where org_id=target_org union all
  select 1 from private.settlement_allocations where org_id=target_org
 );
 selected_rows:=jsonb_build_object('operations',operation_ids,'events',event_ids,
  'notifications',notification_ids,'jobs',job_ids,'clear_authority_version',clear_authority);
 fingerprint:=encode(extensions.digest(jsonb_build_array(row_fingerprint,selected_rows,to_jsonb(authority),
  (select jsonb_agg(to_jsonb(c) order by c.receipt_id) from private.p06_contexts c where c.receipt_id=any(operation_ids)))::text,'sha256'),'hex');
 return jsonb_build_object('state','ready',
  'scope',jsonb_build_object('request_id',target_request,'org_id',target_org,'events',scope),
  'source_fingerprint',fingerprint,'selected',selected_rows);
end$function$;
