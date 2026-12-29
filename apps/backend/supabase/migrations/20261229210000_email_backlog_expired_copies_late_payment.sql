begin;
-- Tells the e-mail tick whether another job is already due, so that one tick can empty the queue.
-- A repeated signed request claims nothing and must not start new work either.
create function private.invitation_claim(r jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare claimed jsonb;
begin
 claimed:=private.invitation_worker(r,'{"invitation_phase":"claim"}');
 -- Only the call that stored the tick itself may ask for more; a concurrent copy finds the other transaction's row.
 return claimed||jsonb_build_object('more',private.invitation_dispatch_needed(clock_timestamp()) and exists(
  select 1 from private.invitation_ticks t where t.request_id=(r->>'request_id')::uuid and t.xmin=pg_current_xact_id()::xid));
end$$;
revoke all on function private.invitation_claim(jsonb) from public,anon,authenticated;
grant execute on function private.invitation_claim(jsonb) to service_role;

do $edit$
declare fn regprocedure:='api_v1.outbox_deliver_v1(jsonb,uuid,uuid,uuid[],jsonb)';src text:=pg_get_functiondef(fn);
 prior text:=$old$p_aux ? 'invitation_phase' then private.invitation_worker(p_request,p_aux)$old$;
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %',fn;end if;
 execute replace(src,prior,$new$p_aux ? 'invitation_phase' then case when p_aux->>'invitation_phase'='claim' then private.invitation_claim(p_request) else private.invitation_worker(p_request,p_aux) end$new$);
end$edit$;

-- A payment reported before the quote expired stays payable while the quoted period runs.
do $edit$
declare fn regprocedure:=(select p.oid from pg_proc p where p.pronamespace='private'::regnamespace and p.proname='p07_subscription_command');src text:=pg_get_functiondef(fn);
 prior text:=$old$if (r->>'accepted')::bool and q.expires_at<=at then$old$;
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %',fn;end if;
 execute replace(src,prior,$new$if (r->>'accepted')::bool and ctx.period_end<=at then$new$);
end$edit$;

-- Expired receipt results are emptied below. Two readers must not need the emptied result.
do $edit$
declare fn regprocedure:=(select p.oid from pg_proc p where p.pronamespace='private'::regnamespace and p.proname='execute_operation');src text:=pg_get_functiondef(fn);
 prior text:=$old$private.p07_same_person(org,(receipt.result#>>'{data,primary_id}')::uuid,person)$old$;
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %',fn;end if;
 execute replace(src,prior,$new$private.p07_same_person(org,receipt.business_reference,person)$new$);
end$edit$;
do $edit$
declare fn regprocedure:=(select p.oid from pg_proc p where p.pronamespace='private'::regnamespace and p.proname='organization_settled_student_sales');src text:=pg_get_functiondef(fn);
 prior text:=$old$(r.state='result_expired' and r.result is null)$old$;
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %',fn;end if;
 execute replace(src,prior,$new$(r.state in ('succeeded','result_expired') and r.result is null)$new$);
end$edit$;

-- Both indexes hold only rows that still wait for cleanup, so the nightly scan stays small.
create index previews_open_expiry on core.previews(created_at,id) where state='current' and operation<>'import_apply_v1';
create index receipt_results_cleanup on core.operation_receipts(result_expires_at,id)
 where state='succeeded' and result is not null and operation!~'^import_' and operation<>'organization_create_v1';

create or replace function private.ops_expire_windows(lim integer default 100) returns void
language plpgsql security definer set search_path='' as $$
declare cutoff timestamptz:=statement_timestamp();
begin
 perform private.ops_identity('p06');
 if lim is null or lim not between 1 and 500 then perform private.fail('VALIDATION_FAILED');end if;
 if not exists(select 1 from core.rate_limit_windows w where w.ends_at<cutoff-interval '1 hour')
  and not exists(select 1 from private.invitation_ticks t where t.created_at<cutoff-interval '1 day')
  and not exists(select 1 from core.previews v where v.state='current' and v.operation<>'import_apply_v1' and v.created_at<cutoff-interval '1 hour')
  and not exists(select 1 from core.operation_receipts o where o.state='succeeded' and o.result is not null and o.operation!~'^import_'
   and o.operation<>'organization_create_v1' and o.result_expires_at<cutoff-interval '1 hour') then return;end if;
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
 -- A preview that was never applied loses its request copy. An applied one keeps it: replay and history read it.
 -- Import previews follow the import evidence rules instead.
 with expired as materialized (
  select v.id from core.previews v join private.preview_payloads x on x.preview_id=v.id
  where v.state='current' and v.operation<>'import_apply_v1' and v.created_at<cutoff-interval '1 hour' and x.expires_at<cutoff-interval '1 hour'
   and not exists(select 1 from core.retention_holds h where h.subject_id=v.id and h.subject_table in ('previews','core.previews','preview_payloads','private.preview_payloads'))
   and not exists(select 1 from core.retention_holds h where h.subject_id=v.actor_account_id and h.subject_table in ('accounts','core.accounts'))
   and not exists(select 1 from core.retention_holds h where h.subject_id=v.org_id and h.subject_table in ('organizations','core.organizations'))
  order by v.created_at,v.id limit lim*10 for update of v skip locked
 ), closed as (
  update core.previews v set state='expired',version=v.version+1 from expired e where v.id=e.id returning v.id
 )
 delete from private.preview_payloads x using closed c where x.preview_id=c.id;
 -- The receipt itself stays, so the same key still answers OPERATION_RESULT_EXPIRED and never runs twice.
 -- Organization erasure proves itself with the stored creation and import results.
 with expired as materialized (
  select o.id from core.operation_receipts o where o.state='succeeded' and o.result is not null and o.operation!~'^import_'
   and o.operation<>'organization_create_v1' and o.result_expires_at<cutoff-interval '1 hour'
   and not exists(select 1 from core.retention_holds h where h.subject_id=o.id
    and h.subject_table in ('operation_receipts','core.operation_receipts','p06_contexts','private.p06_contexts'))
   and not exists(select 1 from core.retention_holds h where h.subject_id=o.actor_account_id and h.subject_table in ('accounts','core.accounts'))
   and not exists(select 1 from core.retention_holds h where h.subject_id=o.org_id and h.subject_table in ('organizations','core.organizations'))
  order by o.result_expires_at,o.id limit lim*10 for update of o skip locked
 )
 update core.operation_receipts o set result=null,version=o.version+1 from expired e where o.id=e.id;
end$$;
commit;
