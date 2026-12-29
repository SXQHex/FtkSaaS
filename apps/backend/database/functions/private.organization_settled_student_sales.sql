CREATE OR REPLACE FUNCTION private.organization_settled_student_sales(target_org uuid, sale_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with paid as materialized (
  select s.* from core.sales s where s.org_id=target_org and s.id=any(sale_ids) and s.net_minor<>0
 ), proved as materialized (
  select s.id sale_id,d debt,a allocation,c collection,r receipt,e event,n notice,q job,x context
  from paid s
  join core.debts d on d.org_id=s.org_id and d.center_id=s.center_id and d.person_id=s.person_id
   and d.sale_id=s.id and d.amount_minor=s.net_minor and d.currency=s.currency
   and d.event_registration_id is null and d.state='settled'
  join core.debt_allocations a on a.org_id=d.org_id and a.center_id=d.center_id and a.debt_id=d.id
   and a.amount_minor=d.amount_minor and a.previous_id is null and a.credit_movement_id is null
  join core.cash_movements c on c.org_id=a.org_id and c.center_id=a.center_id and c.id=a.cash_movement_id
   and c.person_id=s.person_id and c.currency=s.currency and c.amount_minor=a.amount_minor
   and c.kind='collection' and c.previous_id is null and c.payment->>'method'='cash'
  join core.operation_receipts r on r.org_id=c.org_id and r.id=c.operation_id and r.business_reference=c.id
   and r.operation='collection_record_v1' and r.actor_account_id is not null
   and ((r.state='succeeded' and r.result#>>'{data,primary_id}'=c.id::text)
     or (r.state in ('succeeded','result_expired') and r.result is null))
  join core.audit_events e on e.org_id=r.org_id and e.operation_id=r.id and e.action=r.operation
   and e.subject_table='cash_movements' and e.subject_id=c.id and e.actor_account_id=r.actor_account_id
  join core.outbox_jobs q on q.org_id=e.org_id and q.dedupe_key=r.id::text
   and q.kind='in_app' and q.state<>'running' and q.lease_until is null and q.provider_reference is null
  join core.notifications n on n.org_id=q.org_id and n.id=q.notification_id
   and n.recipient_person_id=e.actor_person_id and n.kind=e.action and n.subject_id=e.subject_id
   and n.payload=jsonb_build_object('template_key',e.action,'subject',jsonb_build_object('type',e.subject_table,'id',e.subject_id))
  left join private.p06_contexts x on x.receipt_id=r.id
  where s.net_minor>0 and s.previous_sale_id is null and private.debt_remaining(s.org_id,d.id)=0
   and not exists(select 1 from core.sales y where y.org_id=s.org_id and y.previous_sale_id=s.id)
   and not exists(select 1 from core.debts y where y.org_id=s.org_id and y.sale_id=s.id and y.id<>d.id)
   and not exists(select 1 from core.debt_allocations y where y.org_id=s.org_id and y.id<>a.id
     and (y.debt_id=d.id or y.cash_movement_id=c.id or y.previous_id=a.id))
   and not exists(select 1 from core.cash_movements y where y.org_id=s.org_id and y.previous_id=c.id)
   and not exists(select 1 from core.debt_adjustments y where y.org_id=s.org_id and y.debt_id=d.id)
   and not exists(select 1 from core.event_payment_preparations y where y.org_id=s.org_id and y.debt_id=d.id)
   and not exists(select 1 from core.student_credit_movements y where y.org_id=s.org_id
     and (y.source_cash_id=c.id or y.source_debt_id=d.id))
   and not exists(select 1 from core.operation_receipts y where y.org_id=s.org_id
     and y.business_reference=c.id and y.id<>r.id)
   and not exists(select 1 from core.audit_events y where y.org_id=s.org_id and y.id<>e.id
     and (y.operation_id=r.id or (y.subject_table='cash_movements' and y.subject_id=c.id)))
   and not exists(select 1 from core.notifications y where y.org_id=s.org_id and y.subject_id=c.id and y.id<>n.id)
   and not exists(select 1 from core.outbox_jobs y where y.org_id=s.org_id and y.notification_id=n.id and y.id<>q.id)
   and not exists(select 1 from private.p05_jobs y where y.job_id=q.id and not private.unclaimed_in_app_context(y))
   and not exists(select 1 from private.transactional_email_jobs y where y.job_id=q.id)
   and (x.receipt_id is null or (x.org_id=s.org_id and x.account_id=r.actor_account_id
    and x.operation=r.operation and x.subject='cash_movements'))
 ), scope as (
  select jsonb_agg(jsonb_build_object(
   'sale_id',x.sale_id,'debt_id',(x.debt).id,'allocation_id',(x.allocation).id,'collection_id',(x.collection).id,
   'operation_id',(x.receipt).id,'audit_id',(x.event).id,'center_id',(x.debt).center_id,'person_id',(x.debt).person_id,
   'action',(x.event).action,'outcome','succeeded','cashier_person_id',(x.event).actor_person_id,
   'debt_minor',(x.debt).amount_minor::text,'collected_minor',(x.collection).amount_minor::text,
   'allocated_minor',(x.allocation).amount_minor::text,'currency',(x.debt).currency,'state',(x.debt).state,
   'debt_created_at',(x.debt).created_at,'due_at',(x.debt).due_at,'allocated_at',(x.allocation).created_at,
   'occurred_at',(x.collection).occurred_at,'recorded_at',(x.event).created_at
  ) order by x.sale_id) evidence
  from proved x
 )
 select case
  when (select count(*) from paid)=0 then jsonb_build_object('state','none')
  when (select count(*) from paid)<>(select count(distinct x.sale_id) from proved x)
   or (select count(*) from proved)<>(select count(distinct x.sale_id) from proved x)
   then jsonb_build_object('state','blocked')
  else jsonb_build_object('state','ready','evidence',scope.evidence,
   'selected',jsonb_build_object(
    'sale_debts',array(select (x.debt).id from proved x order by x.sale_id),
    'sale_allocations',array(select (x.allocation).id from proved x order by x.sale_id),
    'sale_collections',array(select (x.collection).id from proved x order by x.sale_id),
    'collection_operations',array(select (x.receipt).id from proved x order by x.sale_id),
    'collection_events',array(select (x.event).id from proved x order by x.sale_id),
    'collection_notices',array(select (x.notice).id from proved x order by x.sale_id),
    'collection_jobs',array(select (x.job).id from proved x order by x.sale_id)),
   'actors',array(select (x.receipt).actor_account_id from proved x
    union select (x.event).actor_person_id from proved x),
   'digest',(select encode(extensions.digest(jsonb_agg(to_jsonb(x) order by x.sale_id)::text,'sha256'),'hex') from proved x))
 end from scope
$function$;
