begin;

-- A delivered in-app notification leaves a worker context, one worker receipt and one audit event.
-- They only repeat the queue row and notification, and used to keep the erasure census open.
create table private.organization_delivery_erasures(
 operation_id uuid primary key,request_id uuid not null,org_id uuid not null,
 completed_at timestamptz not null default clock_timestamp(),
 context_rows bigint not null check(context_rows between 1 and 500),
 evidence_rows bigint not null check(evidence_rows between 0 and context_rows),
 foreign key(org_id,request_id) references core.privacy_requests(org_id,id),
 constraint privacy_stage_receipt_fk foreign key(org_id,operation_id) references core.operation_receipts(org_id,id) deferrable
);
create index organization_delivery_erasures_request_idx on private.organization_delivery_erasures(org_id,request_id);
alter table private.organization_delivery_erasures enable row level security;
revoke all on private.organization_delivery_erasures
 from public,anon,authenticated,service_role,ftk_p07_privacy_worker,ftk_p07_storage_attestor;
create trigger organization_delivery_erasures_immutable before update or delete on private.organization_delivery_erasures
 for each row execute function private.append_only();

-- The event guard accepts only the delivery events permitted inside the same worker transaction.
do $migration$
declare source text:=pg_get_functiondef('private.organization_billing_audit_guard()'::regprocedure);
 prior text:=$prior$ if tg_op='UPDATE' and old.action='organization_delete_apply_v1'$prior$;
begin
 if array_length(string_to_array(source,prior),1)<>2 then raise exception 'Unexpected organization_billing_audit_guard definition';end if;
 execute replace(source,prior,$added$ if tg_op='DELETE' and old.action='outbox_deliver_v1' and old.subject_table='notifications'
  and old.actor_account_id is null and exists(
   select 1 from private.organization_erasure_intake_permits a
   where a.event_id=old.id and a.org_id=old.org_id and a.db_role=session_user
    and a.transaction_id=pg_catalog.pg_current_xact_id_if_assigned()
  ) then return old;end if;
$added$||prior);
end$migration$;

create function private.organization_delivery_erasure(target_request uuid,target_org uuid,receipt uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare job private.p07_privacy_jobs;contexts uuid[];receipts uuid[];events uuid[];
 total bigint;unproved bigint;waiting bigint;held bigint;removed bigint;
begin
 perform private.p07_privacy_scope(target_org);
 select * into job from private.p07_privacy_jobs where request_id=target_request and org_id=target_org for update;
 if job.id is null or job.state<>'running' or job.lease_until is null or job.lease_until<=clock_timestamp() then
  perform private.fail('OPERATION_IN_PROGRESS');
 end if;
 perform 1 from core.privacy_requests r
 where r.id=target_request and r.org_id=target_org and r.kind='organization_delete'
  and r.state in ('requested','running','partial') and r.scope->>'org_id'=target_org::text
  and r.scope->'all_data'='true'::jsonb for update;
 if not found then perform private.fail('FORBIDDEN');end if;
 -- Conflicts with the shared organization lock that every delivery holds until its commit.
 perform 1 from core.organizations where id=target_org and state='deletion_pending' for no key update;
 if not found then perform private.fail('FORBIDDEN');end if;
 -- The operational approval of the exact organization also covers its delivery records.
 perform 1 from private.organization_operational_erasure_scopes
 where db_role=session_user and org_id=target_org for share;
 if not found then return jsonb_build_object('state','unbound');end if;
 lock table core.retention_holds in share mode;

 with claimed as materialized (
  select c.job_id,q.state,q.lease_until,n.id notice,n.recipient_person_id person,r.id receipt_id,e.id event_id,
   -- Any field a plain in-app delivery never writes, a foreign link or extra evidence stays for review.
   coalesce(q.kind='in_app' and q.provider_reference is null and n.id=c.target_id and n.recipient_person_id=c.person_id
    and c.center_id is null and c.automation_id is null and c.event_key is null and c.run_id is null
    and c.reminder_source_version is null and c.domain_result is null
    and case when q.state='succeeded' then r.id is not null and e.id is not null
      and c.result#>>'{data,result_reference,id}'=n.id::text
      and (select count(*) from core.audit_events x where x.org_id=target_org and x.operation_id=r.id)=1
     else c.result is null and not exists(
      select 1 from core.operation_receipts x where x.org_id=target_org and x.operation='outbox_deliver_v1' and x.business_reference=c.target_id) end
    and (select count(*) from core.operation_receipts x where x.org_id=target_org and x.operation='outbox_deliver_v1' and x.business_reference=c.target_id)<=1
   ,false) proved
  from private.p05_jobs c
  join core.outbox_jobs q on q.id=c.job_id and q.org_id=c.org_id
  left join core.notifications n on n.org_id=q.org_id and n.id=q.notification_id
  left join core.operation_receipts r on r.org_id=c.org_id and r.operation='outbox_deliver_v1' and r.business_reference=c.target_id
   and r.key_hash=encode(extensions.digest(c.operation_key::text,'sha256'),'hex')
   and r.actor_account_id is null and r.actor_fingerprint like 'worker:p05:%' and r.state in ('succeeded','result_expired')
  left join core.audit_events e on e.org_id=r.org_id and e.operation_id=r.id and e.action=r.operation
   and e.subject_table='notifications' and e.subject_id=c.target_id and e.actor_account_id is null
   and e.reason is null and e.diff->>'job_id'=c.job_id::text
  where c.org_id=target_org and c.operation='outbox_deliver_v1' and not private.unclaimed_in_app_context(c)
 ), judged as materialized (
  select x.*,(x.state='running' and x.lease_until>clock_timestamp()) live,exists(
   select 1 from core.retention_holds h
   where h.subject_id in (target_org,x.job_id,x.notice,x.receipt_id,x.event_id)
    or (h.subject_table in ('people','core.people') and h.org_id=target_org
     and private.p07_person_root(target_org,h.subject_id)=private.p07_person_root(target_org,x.person))
    or (h.subject_table in ('accounts','core.accounts') and exists(
     select 1 from core.account_links l where l.org_id=target_org and l.account_id=h.subject_id
      and private.p07_person_root(target_org,l.person_id)=private.p07_person_root(target_org,x.person)))
  ) kept from claimed x
 ), batch as materialized (
  select * from judged where proved and not live and not kept order by job_id limit 500
 )
 select (select count(*) from judged),(select count(*) from judged where not proved),
  (select count(*) from judged where proved and live),(select count(*) from judged where proved and not live and kept),
  array(select job_id from batch),array(select receipt_id from batch where receipt_id is not null),
  array(select event_id from batch where event_id is not null)
 into total,unproved,waiting,held,contexts,receipts,events;

 if cardinality(contexts)>0 then
  -- The organization is closed, so an expired lease can never be finished by its worker.
  update core.outbox_jobs set state='cancelled',lease_until=null,version=version+1
  where org_id=target_org and id=any(contexts) and state='running';
  delete from private.p05_jobs where org_id=target_org and job_id=any(contexts);
  get diagnostics removed=row_count;
  if removed<>cardinality(contexts) then perform private.fail('INTEGRITY_VIOLATION');end if;
  insert into private.organization_erasure_intake_permits(event_id,org_id,db_role,transaction_id)
  select id,target_org,session_user,pg_catalog.pg_current_xact_id() from unnest(events) id;
  delete from core.audit_events where org_id=target_org and id=any(events);
  get diagnostics removed=row_count;
  delete from private.organization_erasure_intake_permits where event_id=any(events);
  if removed<>cardinality(receipts) then perform private.fail('INTEGRITY_VIOLATION');end if;
  delete from core.operation_receipts where org_id=target_org and id=any(receipts);
  get diagnostics removed=row_count;
  if removed<>cardinality(receipts) then perform private.fail('INTEGRITY_VIOLATION');end if;
  if job.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
  insert into private.organization_delivery_erasures(operation_id,request_id,org_id,context_rows,evidence_rows)
  values(receipt,target_request,target_org,cardinality(contexts),cardinality(receipts));
 end if;
 return jsonb_build_object('state',case when total-unproved-waiting-held>cardinality(contexts) or waiting>0 then 'pending'
   when unproved>0 then 'blocked' when held>0 then 'held' else 'completed' end,'context_rows',cardinality(contexts));
end$$;
revoke all on function private.organization_delivery_erasure(uuid,uuid,uuid)
 from public,anon,authenticated,service_role,ftk_p07_privacy_worker,ftk_p07_storage_attestor;

do $migration$
declare source text;prior text;
begin
 source:=pg_get_functiondef('private.p07_privacy_execute(jsonb,uuid[])'::regprocedure);
 prior:=$prior$  scopes:=jsonb_set(scopes,'{database,organization_operational}',private.organization_operational_erasure(p.id,org,receipt_id));
$prior$;
 if array_length(string_to_array(source,prior),1)<>2 then raise exception 'Unexpected p07_privacy_execute definition';end if;
 source:=replace(source,prior,prior||$added$  scopes:=jsonb_set(scopes,'{database,organization_deliveries}',private.organization_delivery_erasure(p.id,org,receipt_id));
$added$);
 prior:=$prior$   union all select 1 from private.organization_operational_erasures where operation_id=receipt_id
$prior$;
 if array_length(string_to_array(source,prior),1)<>2 then raise exception 'Unexpected p07_privacy_execute definition';end if;
 execute replace(source,prior,prior||$added$   union all select 1 from private.organization_delivery_erasures where operation_id=receipt_id
$added$);

 source:=pg_get_functiondef('private.p07_privacy_progress(jsonb)'::regprocedure);
 prior:=$prior$ #- '{database,organization_operational,activity_rows}'$prior$;
 if array_length(string_to_array(source,prior),1)<>2 then raise exception 'Unexpected p07_privacy_progress definition';end if;
 execute replace(source,prior,prior||$added$
  #- '{database,organization_deliveries,context_rows}'$added$);

 source:=pg_get_functiondef('private.organization_live_database_footprint(text)'::regprocedure);
 prior:=$prior$  when 'private.organization_operational_erasures' then 'r.request_id=$6 and r.org_id=$2'
$prior$;
 if array_length(string_to_array(source,prior),1)<>2 then raise exception 'Unexpected organization_live_database_footprint definition';end if;
 execute replace(source,prior,prior||$added$  when 'private.organization_delivery_erasures' then 'r.request_id=$6 and r.org_id=$2'
$added$);
end$migration$;

commit;
