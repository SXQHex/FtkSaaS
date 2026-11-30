begin;

-- Only enqueue-created, unclaimed context is a projection of a notification.
-- Older worker state retains its original provenance.
alter table private.p05_jobs add column attached_on_enqueue boolean not null default false;
create function private.attach_in_app_delivery(target_org uuid,target_job uuid) returns void
language sql security invoker set search_path='' as $$
 insert into private.p05_jobs(job_id,org_id,operation,target_id,person_id,attached_on_enqueue)
 select q.id,q.org_id,'outbox_deliver_v1',n.id,n.recipient_person_id,true
 from (
  select j.id,j.org_id,j.notification_id,j.kind,j.state from core.outbox_jobs j where j.org_id=target_org and j.id=target_job
  union all
  select j.id,j.org_id,j.notification_id,j.kind,j.state from core.outbox_jobs j where target_job is null and j.org_id=target_org
 ) q join core.notifications n on n.org_id=q.org_id and n.id=q.notification_id
 join core.organizations o on o.id=q.org_id and o.state='active'
 where q.kind='in_app' and q.state in ('pending','retry_wait','running')
  and not exists(select 1 from private.p05_jobs c where c.job_id=q.id)
 on conflict(job_id) do nothing
$$;
create function private.in_app_delivery_enqueued() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='outbox_jobs' then perform private.attach_in_app_delivery(new.org_id,new.id);
 else perform private.attach_in_app_delivery(new.id,null);end if;
 return null;
end
$$;
revoke all on function private.attach_in_app_delivery(uuid,uuid),private.in_app_delivery_enqueued() from public,anon,authenticated;
create constraint trigger in_app_delivery_enqueued after insert on core.outbox_jobs
 deferrable initially deferred for each row when (new.kind='in_app' and new.notification_id is not null)
 execute function private.in_app_delivery_enqueued();
create trigger in_app_delivery_reopened after update of state on core.organizations
 for each row when (new.state='active' and old.state is distinct from new.state)
 execute function private.in_app_delivery_enqueued();

-- Catch existing pending deliveries in a single pass. Future plan reactivation
-- only affects claiming: the live F26 check stays in the worker.
insert into private.p05_jobs(job_id,org_id,operation,target_id,person_id,attached_on_enqueue)
 select q.id,q.org_id,'outbox_deliver_v1',n.id,n.recipient_person_id,true
 from core.outbox_jobs q join core.notifications n on n.org_id=q.org_id and n.id=q.notification_id
 join core.organizations o on o.id=q.org_id and o.state='active'
 where q.kind='in_app' and q.state in ('pending','retry_wait','running')
 and not exists(select 1 from private.p05_jobs c where c.job_id=q.id)
 on conflict(job_id) do nothing;

-- An archive stage may remove this derived row only alongside its independently proved queue row.
-- A lease, result, extra source, different recipient, historical provenance or hold fails closed.
create function private.unclaimed_in_app_context(c private.p05_jobs) returns boolean
language sql stable security invoker set search_path='' as $$
 select ($1).attached_on_enqueue and exists(
  select 1 from core.outbox_jobs q join core.notifications n on n.org_id=q.org_id and n.id=q.notification_id
  where q.id=($1).job_id and q.org_id=($1).org_id and q.kind='in_app' and q.attempts=0
   and q.state in ('pending','cancelled') and q.provider_reference is null and q.lease_until is null
   and jsonb_strip_nulls(to_jsonb($1))=jsonb_build_object('job_id',q.id,'org_id',q.org_id,'operation','outbox_deliver_v1',
    'target_id',n.id,'person_id',n.recipient_person_id,'attached_on_enqueue',true)
   and not exists(select 1 from core.retention_holds h where h.subject_id=q.id
    and h.subject_table in ('p05_jobs','private.p05_jobs','outbox_jobs','core.outbox_jobs'))
 )
$$;
revoke all on function private.unclaimed_in_app_context(private.p05_jobs) from public,anon,authenticated;
grant execute on function private.unclaimed_in_app_context(private.p05_jobs) to service_role;

do $migration$
declare
 source text:=pg_get_functiondef('private.p05_jobs_claim'::regproc);
 prior text;
begin
 prior:=$prior$ insert into private.p05_jobs(job_id,org_id,operation,target_id,person_id) select j.id,j.org_id,'outbox_deliver_v1',j.notification_id,n.recipient_person_id from core.outbox_jobs j join core.notifications n on n.org_id=j.org_id and n.id=j.notification_id where j.org_id=org and j.kind='in_app' and j.state in ('pending','retry_wait','running') on conflict(job_id) do nothing;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p05_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.organization_settled_student_sales'::regproc);
 prior text;
begin
 prior:=$prior$select 1 from private.p05_jobs y where y.job_id=q.id$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_settled_student_sales definition';
 end if;
 source:=replace(source,prior,$updated$select 1 from private.p05_jobs y where y.job_id=q.id and not private.unclaimed_in_app_context(y)$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.organization_directory_archive_source'::regproc);
 prior text;
begin
 prior:=$prior$select 1 from private.p05_jobs j where j.job_id=any(job_ids)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_directory_archive_source definition';
 end if;
 source:=replace(source,prior,$updated$select 1 from private.p05_jobs j where j.job_id=any(job_ids) and not private.unclaimed_in_app_context(j)$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.organization_billing_history_source'::regproc);
 prior text;
begin
 prior:=$prior$ if exists(select 1 from core.retention_holds h where$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_billing_history_source definition';
 end if;
 source:=replace(source,prior,$updated$ if exists(select 1 from private.p05_jobs c where c.job_id=any(job_ids) and not private.unclaimed_in_app_context(c)) then
  return jsonb_build_object('state','blocked','reason','unproved_billing_queue');end if;
 if exists(select 1 from core.retention_holds h where$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.organization_billing_history_stage'::regproc);
 prior text;
begin
 prior:=$prior$ delete from core.outbox_jobs where org_id=j.org_id and id=any(job_ids);$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_billing_history_stage definition';
 end if;
 source:=replace(source,prior,$updated$ delete from private.p05_jobs c where c.org_id=j.org_id and c.job_id=any(job_ids) and private.unclaimed_in_app_context(c);
 delete from core.outbox_jobs where org_id=j.org_id and id=any(job_ids);$updated$);
 prior:=$prior$lock table core.operation_receipts,core.audit_events$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_billing_history_stage definition';
 end if;
 source:=replace(source,prior,$updated$lock table private.p05_jobs,core.operation_receipts,core.audit_events$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.organization_sale_erasure_stage'::regproc);
 prior text;
begin
 prior:=$prior$ delete from core.outbox_jobs where org_id=j.org_id and (selected->'collection_jobs')?id::text;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_sale_erasure_stage definition';
 end if;
 source:=replace(source,prior,$updated$ delete from private.p05_jobs c where c.org_id=j.org_id and (selected->'collection_jobs')?c.job_id::text and private.unclaimed_in_app_context(c);
 delete from core.outbox_jobs where org_id=j.org_id and (selected->'collection_jobs')?id::text;$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.organization_directory_erasure_stage'::regproc);
 prior text;
begin
 prior:=$prior$ delete from core.outbox_jobs where org_id=j.org_id and (selection->'jobs')?id::text;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_directory_erasure_stage definition';
 end if;
 source:=replace(source,prior,$updated$ delete from private.p05_jobs c where c.org_id=j.org_id and (selection->'jobs')?c.job_id::text and private.unclaimed_in_app_context(c);
 delete from core.outbox_jobs where org_id=j.org_id and (selection->'jobs')?id::text;$updated$);
 prior:=$prior$lock table core.account_links,core.audit_events$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_directory_erasure_stage definition';
 end if;
 source:=replace(source,prior,$updated$lock table private.p05_jobs,core.account_links,core.audit_events$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.organization_live_database_footprint'::regproc);
 prior text;
begin
 prior:=$prior$  when 'private.p06_contexts' then$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_live_database_footprint definition';
 end if;
 source:=replace(source,prior,$updated$  when 'private.p05_jobs' then
   'r.org_id=$2 and private.unclaimed_in_app_context(r) and exists(
    select 1 from core.outbox_jobs q where q.id=r.job_id and q.org_id=$2 and q.notification_id=any($10)
     and exists(select 1 from unnest($8) id where q.dedupe_key=id::text))'
  when 'private.p06_contexts' then$updated$);
 execute source;
end $migration$;

commit;
