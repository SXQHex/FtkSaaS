begin;

create index rate_windows_ended on core.rate_limit_windows(ends_at,id);
create index p06_previews_expiry on private.p06_previews(org_id,expires_at,preview_id);
create index receipt_results_expiry on core.operation_receipts(org_id,result_expires_at,id) where result_expires_at is not null;

do $migration$
declare
 source text:=pg_get_functiondef('private.p04_public'::regproc);
 prior text;
begin
 prior:=$prior$  delete from core.rate_limit_windows where ends_at<clock_timestamp()-interval '1 hour';$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p04_public definition';
 end if;
 source:=replace(source,prior,$updated$$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.crm_intake_submit'::regproc);
 prior text;
begin
 prior:=$prior$  delete from core.rate_limit_windows where ends_at<clock_timestamp()-interval '1 hour';$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected crm_intake_submit definition';
 end if;
 source:=replace(source,prior,$updated$$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.invitation_worker'::regproc);
 prior text;
begin
 prior:=$prior$  delete from private.invitation_ticks where request_id in (select request_id from private.invitation_ticks where created_at<statement_timestamp()-interval '1 day' order by created_at,request_id limit 100);$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected invitation_worker definition';
 end if;
 source:=replace(source,prior,$updated$$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p06_jobs_claim'::regproc);
 prior text;
begin
 prior:=$prior$ lock table core.retention_holds in share mode;
 if exists(select 1 from core.import_jobs i where i.org_id=org and i.mapping->>'kind'='crm_applications'
  and (exists(select 1 from private.p06_previews p where p.preview_id=i.preview_id and p.org_id=i.org_id and p.expires_at<=clock_timestamp())
   or exists(select 1 from private.p06_contexts c join core.operation_receipts r on r.id=c.receipt_id and r.org_id=c.org_id
    where c.org_id=i.org_id and r.business_reference=i.id and c.operation in ('import_preview_v1','import_apply_v1')
     and r.result_expires_at<=clock_timestamp())))
 then crm_graph_ready:=private.p06_lock_crm_import_hold_graph();end if;
 delete from private.p06_previews p
 where p.org_id=org and p.expires_at<=clock_timestamp()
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
  );
 delete from private.p06_contexts c using core.operation_receipts r
 where c.receipt_id=r.id and c.org_id=org and r.result_expires_at<=clock_timestamp()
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
  );
 perform private.p06_expire_exports(org);
$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$$updated$);
 prior:=$prior$crm_graph_ready boolean:=false;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$$updated$);
 execute source;
end $migration$;

-- Bound each family separately. Check holds before applying the limit so held rows do not starve others.
create function private.p06_maintenance(org uuid,lim integer default 100) returns void
language plpgsql security definer set search_path='' as $$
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
end $$;
revoke all on function private.p06_maintenance(uuid,integer) from public,anon,authenticated;
grant execute on function private.p06_maintenance(uuid,integer) to ftk_p06_worker;

-- Only the dedicated scheduling identity maintains site-wide technical windows and ticks.
create function private.ops_expire_windows(lim integer default 100) returns void
language plpgsql security definer set search_path='' as $$
declare cutoff timestamptz:=statement_timestamp();
begin
 perform private.ops_identity('p06');
 if lim is null or lim not between 1 and 500 then perform private.fail('VALIDATION_FAILED');end if;
 if not exists(select 1 from core.rate_limit_windows w where w.ends_at<cutoff-interval '1 hour')
  and not exists(select 1 from private.invitation_ticks t where t.created_at<cutoff-interval '1 day') then return;end if;
 lock table core.retention_holds in share mode;
 with expired as materialized (
  select w.id from core.rate_limit_windows w where w.ends_at<cutoff-interval '1 hour'
   and not exists(select 1 from core.retention_holds h where h.subject_id=w.id and h.subject_table in ('rate_limit_windows','core.rate_limit_windows'))
  order by w.ends_at,w.id limit lim for update of w skip locked
 )
 delete from core.rate_limit_windows w using expired e where w.id=e.id;
 with expired as materialized (
  select t.request_id from private.invitation_ticks t where t.created_at<cutoff-interval '1 day'
   and not exists(select 1 from core.retention_holds h where h.subject_id=t.request_id and h.subject_table in ('invitation_ticks','private.invitation_ticks'))
  order by t.created_at,t.request_id limit lim for update of t skip locked
 )
 delete from private.invitation_ticks t using expired e where t.request_id=e.request_id;
end $$;
revoke all on function private.ops_expire_windows(integer) from public,anon,authenticated;
grant execute on function private.ops_expire_windows(integer) to ftk_ops_p06;

CREATE OR REPLACE PROCEDURE private.ops_run(IN lane text)
 LANGUAGE plpgsql
AS $procedure$
declare ctx jsonb;org uuid;jobs jsonb;j jsonb;answer jsonb;code text;claims int:=0;successes int:=0;failures int:=0;n int;required int;lock_id bigint;
begin
 perform pg_catalog.set_config('search_path','pg_catalog',false);
 perform private.ops_identity(lane);lock_id:=pg_catalog.hashtextextended('ftksaas.ops.'||lane,0);
 if not pg_catalog.pg_try_advisory_lock(lock_id) then return;end if;
 ctx:=private.ops_begin(lane);commit;
 if ctx->>'enabled' is distinct from 'true' then perform pg_catalog.pg_advisory_unlock(lock_id);return;end if;
 org:=(ctx->>'org')::uuid;
 if lane<>'p06' and org is null and coalesce(ctx->>'has_scope','false')<>'true' then perform private.ops_finish(lane,'idle',null,0,0,0);commit;perform pg_catalog.pg_advisory_unlock(lock_id);return;end if;
 begin
  if lane='p06' and org is null then jobs:='[]'::jsonb;
  elsif lane='p01' then jobs:=private.p01_jobs_claim(org,private.ops_uuid_bank(4096),1);
  elsif lane='p05' then jobs:=private.p05_jobs_claim(org,private.ops_uuid_bank(4096),1);
  elsif lane='p07' then jobs:=private.p07_jobs_claim(org,private.ops_uuid_bank(4096),1);
  elsif lane='p07_privacy' then jobs:=private.p07_privacy_claim(org,private.ops_uuid_bank(4096),1);
  else jobs:=private.p06_jobs_claim(org,private.ops_uuid_bank(4096),1);end if;
 exception when others then code:=case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end;
 end;
 commit;
 if code is not null then perform private.ops_finish(lane,'claim_error',code,0,0,0);commit;perform pg_catalog.pg_advisory_unlock(lock_id);return;end if;
 for j in select value from pg_catalog.jsonb_array_elements(jobs) loop
  claims:=claims+1;answer:=null;code:=null;
  begin
   if lane='p01' then answer:=private.p01_worker_execute(j->>'operation',j->'request',private.ops_uuid_bank(4096));
   elsif lane='p05' then answer:=private.p05_worker_execute(j->>'operation',j->'request',private.ops_uuid_bank(4096));
   elsif lane='p07' then answer:=private.p07_worker_execute(j->>'operation',j->'request',private.ops_uuid_bank(4096));
   elsif lane='p07_privacy' then answer:=private.p07_privacy_execute(j->'request',private.ops_uuid_bank(4096));
   else
    n:=4096;
    for attempt in 1..4 loop
     answer:=private.p06_worker_execute(j->>'operation',j->'request',private.ops_uuid_bank(n));
     exit when answer->>'_internal_retry' is distinct from 'uuid_bank_exhausted';
     required:=(answer->>'required_uuid_count')::int;
     if required is null or required<1 or required>116574 then raise exception using errcode='P0001',message='INTEGRITY_VIOLATION';end if;
     n:=least(116574,greatest(n*2,required));
    end loop;
    if answer ? '_internal_retry' then raise exception using errcode='P0001',message='INTEGRITY_VIOLATION';end if;
   end if;
   if answer->>'ok' is distinct from 'true' then code:=coalesce(answer#>>'{error,code}','TEMPORARY_FAILURE');end if;
  exception when others then code:=case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end;
  end;
  commit;
  if code is null then successes:=successes+1;else failures:=failures+1;end if;
 end loop;
 if lane='p06' then
  begin
   perform private.ops_expire_windows();
  exception when others then code:=coalesce(code,case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end);
  end;
  commit;
  -- Release the global hold lock before waiting for any organization's lifecycle fence.
  if org is not null then
   begin
    perform private.p06_maintenance(org);
   exception when others then code:=coalesce(code,case when SQLSTATE='P0001' then SQLERRM else 'TEMPORARY_FAILURE' end);
   end;
   commit;
  end if;
 end if;
 perform private.ops_finish(lane,case when code is not null or failures>0 then 'job_error' when claims=0 then 'idle' else 'succeeded' end,code,claims,successes,failures);commit;
 perform pg_catalog.pg_advisory_unlock(lock_id);
end$procedure$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p06_access'::regproc);
 prior text;
begin
 prior:=$prior$ elsif op in ('operation_status_get_v1','preview_get_v1') then null;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_access definition';
 end if;
 source:=replace(source,prior,$updated$  if ctx.expires_at<=clock_timestamp() then perform private.fail('PREVIEW_STALE');end if;
 elsif op in ('operation_status_get_v1','preview_get_v1') then null;$updated$);
 execute source;
end $migration$;

commit;
