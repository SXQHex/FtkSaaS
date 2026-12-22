begin;

-- XREQ-096: the directory of one account's own operations authorizes every
-- original request. These changes keep each decision and stop repeating it.

-- Reads share the organization row, so one slow page no longer queues the rest.
-- Authorizing an original request is a check inside a caller that already holds
-- the row; taking it exclusively would deadlock two concurrent readers.
-- waitlist_join_v1 simulates a booking and keeps the exclusive lock.
do $migration$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.operation_organization_authority(text,jsonb,uuid,uuid,uuid,jsonb,boolean,boolean)'::regprocedure);
 a:=$a$ if data_api or private.is_settings_read_operation(operation) or operation in ($a$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-096 organization lock anchor';end if;
 b:=replace(b,a,$n$ if data_api or aux->>'phase'='p06_authorize_original' or private.is_settings_read_operation(operation)
  or (operation='management_state_get_v1' and request->>'operation' is distinct from 'waitlist_join_v1') or operation in (
  'tracking_directory_get_v1','audit_list_v1','finance_directory_get_v1','finance_get_v1','document_directory_get_v1','import_directory_get_v1',
  'products_management_list_v1','management_work_list_v1','disciplines_list_v1','notifications_list_v1',$n$);
 execute b;
end$migration$;

-- The same check of a settings change must not hold the scope against settings writers or other readers.
do $migration$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.frontend_settings_access(jsonb,uuid,uuid,boolean,text)'::regprocedure);
 a:=$a$ perform private.sharing_settings_access(r,account,person);$a$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-096 sharing lock anchor';end if;
 b:=replace(b,a,$n$ if operation is distinct from 'p06_authorize_original' or scope='member' then perform private.sharing_settings_access(r,account,person);end if;$n$);
 a:=$a$ if private.is_settings_read_operation(operation) and not (r ? 'operation_key') then$a$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-096 settings lock anchor';end if;
 b:=replace(b,a,$n$ if private.is_settings_read_operation(operation) and not (r ? 'operation_key') or operation='p06_authorize_original' then$n$);
 execute b;
end$migration$;

-- A refused check of an earlier request is not a new attempt of the actor. Its record was always
-- rolled back together with the refusal, so only the wasted write and sweep are removed.
do $migration$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 a:=$a$perform private.frontend_settings_access(r,actor.id,person,platform,p_operation);$a$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-096 settings access anchor';end if;
 b:=replace(b,a,$n$perform private.frontend_settings_access(r,actor.id,person,platform,case when p_aux->>'phase'='p06_authorize_original' then 'p06_authorize_original' else p_operation end);$n$);
 a:=$a$ perform private.audit_attempt_record(p_operation,r,org,center,actor.id,person,p_session_id,state_name,trace);$a$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-096 attempt anchor';end if;
 b:=replace(b,a,$n$ if p_aux->>'phase' is distinct from 'p06_authorize_original' then
  perform private.audit_attempt_record(p_operation,r,org,center,actor.id,person,p_session_id,state_name,trace);
 end if;$n$);
 execute b;
end$migration$;

-- Without the fence the planner repeats the per-job and per-run view for every referenced field.
do $migration$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.automation_run_view(private.automation_job_runs)'::regprocedure);
 a:=$a$   where c.org_id=r.org_id and c.run_id=r.id) z) s$a$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-096 run view anchor';end if;
 b:=replace(b,a,$n$   where c.org_id=r.org_id and c.run_id=r.id offset 0) z) s$n$);
 execute b;
end$migration$;
do $migration$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.automation_insight_runs(uuid,uuid,uuid,uuid,timestamptz,timestamptz,timestamptz)'::regprocedure);
 a:=$a$(select private.automation_run_view(r) v) q$a$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-096 insight run anchor';end if;
 b:=replace(b,a,$n$(select private.automation_run_view(r) v offset 0) q$n$);
 execute b;
end$migration$;

-- The request fields that the original authorization reads besides the organization
-- and center. Requests of one operation with an equal scope share one decision.
-- An operation that is not listed keeps its whole request, so it is decided alone.
create function private.tracking_authorization_scope(op text,r jsonb,manager boolean,starter boolean)
returns jsonb language sql immutable set search_path='' as $$
 select case
  -- The starter guard inspects many request fields.
  when starter then r
  when op in ('center_discipline_set_v1','room_save_v1','availability_save_v1','availability_exception_save_v1','role_revoke_v1',
   'class_save_v1','class_assignment_set_v1','program_apply_v1','session_cancel_apply_v1',
   'person_create_v1','person_update_v1','person_discipline_set_v1','student_activate_v1','student_deactivate_v1',
   'collection_record_v1','sale_apply_v1','sale_terminate_apply_v1','product_publish_v1','event_save_v1','event_publish_v1','event_cancel_apply_v1')
   then '{}'::jsonb
  when op='session_create_v1' then jsonb_build_object('capacity',r->'capacity')
  when op='program_preview_v1' then jsonb_build_object('capacity',r#>'{schedule,capacity}')
  -- A document purchase replaces the request with the stored one.
  when op='sale_preview_v1' and not r?'document_purchase_id' then '{}'::jsonb
  -- Center managers pass these for every target; other actors depend on it.
  when manager and op in ('reservation_create_v1','attendance_start_v1','attendance_mark_v1','attendance_close_v1') then '{}'::jsonb
  else r end
$$;
revoke all on function private.tracking_authorization_scope(text,jsonb,boolean,boolean) from public,anon,authenticated;
grant execute on function private.tracking_authorization_scope(text,jsonb,boolean,boolean) to service_role;

CREATE OR REPLACE FUNCTION private.tracking_directory(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid, p_auth uuid, p_session uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb;summary jsonb;stamp timestamptz:=statement_timestamp();bounds private.offset_page_cursor;descending boolean;manager boolean;starter boolean;shown text;
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;perform private.assert_center(p_org,p_center);
 if r?'interval' and (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
 descending:=private.audit_page_sort(r->'page')='created_at_desc';
 manager:=private.is_manager(p_org,p_actor,p_center);
 starter:=private.current_plan_name(p_org) is not distinct from 'starter';
 -- The summary counts the whole directory unless the caller asks only for its own kind.
 shown:=case when r->>'summary_scope'='kind' then coalesce(r->>'kind','all') else 'all' end;
 bounds:=private.offset_page_bounds((r->'page')-'sort',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,
  'request',case when descending then r-'page'-'request_id'||jsonb_build_object('sort','created_at_desc') else r-'page'-'request_id' end)::text,'sha256'),'hex'));
 with candidates as materialized (
  -- Kind, interval and query narrow the rows before the costly authorization of each original request.
  select 'operation'::text kind,q.id,c.operation,c.request,private.tracking_authorization_scope(c.operation,c.request,manager,starter) scope
  from private.p06_contexts c join core.operation_receipts q on q.id=c.receipt_id and q.org_id=c.org_id
  where shown in ('all','operation') and c.org_id=p_org and c.account_id=p_account and q.actor_account_id=p_account and (c.request->>'center_id')::uuid=p_center
   and (not r?'interval' or q.created_at>=(r#>>'{interval,starts_at}')::timestamptz and q.created_at<(r#>>'{interval,ends_at}')::timestamptz)
   and (r->>'query' is null or q.operation ilike '%'||(r->>'query')||'%' or q.id::text=r->>'query')
  union all
  select 'preview',p.id,c.operation,c.request,private.tracking_authorization_scope(c.operation,c.request,manager,starter)
  from private.p06_previews c join core.previews p on p.org_id=c.org_id and p.id=c.preview_id
  where shown in ('all','preview') and c.org_id=p_org and c.account_id=p_account and p.actor_account_id=p_account and (c.request->>'center_id')::uuid=p_center
   and (not r?'interval' or p.created_at>=(r#>>'{interval,starts_at}')::timestamptz and p.created_at<(r#>>'{interval,ends_at}')::timestamptz)
   and (r->>'query' is null or c.operation ilike '%'||(r->>'query')||'%' or p.id::text=r->>'query' or c.operation='import_preview_v1')
 ), scopes as materialized (
  select distinct on (operation,scope) operation,scope,request from candidates order by operation,scope,id
 ), decisions as materialized (
  select operation,scope,private.tracking_original_allowed(operation,request,p_auth,p_session,ids) allowed from scopes
 ), authorized as materialized (
  select c.kind,c.id from candidates c join decisions d on d.operation=c.operation and d.scope=c.scope and d.allowed
 ), entries as (
  select q.id,q.created_at,'operation'::text kind,q.operation,
   case when q.result_expires_at<=stamp then 'result_expired' else q.state end state,q.state native_state,
   q.result_expires_at expires_at,null::bigint progress_count,null::bigint total_count,null::text safe_error_code,
   null::timestamptz next_attempt_at,case when q.business_reference is not null and q.result_expires_at>stamp then jsonb_build_object('type',c.subject,'id',q.business_reference) end result_reference,
   null::private.p06_jobs job,'{}'::jsonb details,null::text search_name
  from private.p06_contexts c join core.operation_receipts q on q.id=c.receipt_id and q.org_id=c.org_id
  where c.org_id=p_org and c.receipt_id in (select a.id from authorized a where a.kind='operation')
  union all
  select p.id,p.created_at,'preview',c.operation,case when p.state='current' and c.expires_at<=stamp then 'expired' else p.state end,p.state,
   c.expires_at,null,null,null,null,null,null,
   case when c.operation='import_preview_v1' then coalesce((select jsonb_build_object('import_source',s) from private.tracking_import_source(p_org,p_center,p_account,c.request) s),'{}') else '{}' end,
   null
  from private.p06_previews c join core.previews p on p.org_id=c.org_id and p.id=c.preview_id
  where c.org_id=p_org and c.preview_id in (select a.id from authorized a where a.kind='preview')
  union all
  select q.id,q.created_at,'job',c.operation,q.state,q.state,null,c.progress_count,c.total_count,c.safe_error_code,
   case when q.state in ('pending','retry_wait') then q.next_attempt_at end,c.result_reference,c,
   jsonb_build_object('attempts',q.attempts,'max_attempts',3)
   ||case when c.failure_reason is not null then jsonb_build_object('failure_reason',c.failure_reason) else '{}' end
   ||case when c.operation='import_rows_process_v1' then coalesce((select jsonb_build_object('import_source',s)
     ||case when s->>'file_name' is not null then jsonb_build_object('file_name',s->'file_name') else '{}' end from private.tracking_import_source(p_org,p_center,p_account,c.request) s),'{}') else '{}' end,
   null
  from private.p06_jobs c join core.outbox_jobs q on q.org_id=c.org_id and q.id=c.job_id
  where shown in ('all','job') and c.org_id=p_org and c.account_id=p_account and c.center_id=p_center
   and (not r?'interval' or q.created_at>=(r#>>'{interval,starts_at}')::timestamptz and q.created_at<(r#>>'{interval,ends_at}')::timestamptz)
   and private.import_discovery_job_allowed(jsonb_build_object('job_id',c.job_id),p_org,p_center,p_actor,p_account)
  union all
  -- Automation runs of this center, as the center's managers see them on the automation page.
  select x.id,x.created_at,'automation_run','automation_run_v1',x.item->>'state',x.item->>'state',null,
   ((x.item->>'succeeded_count')::bigint+(x.item->>'failed_count')::bigint+(x.item->>'cancelled_count')::bigint),(x.item->>'job_count')::bigint,null,null,
   jsonb_build_object('type','automations','id',x.item->'automation_id'),null,jsonb_build_object('automation_run',x.item),x.item->>'automation_name'
  from (select g.id,g.created_at,private.automation_run_view(g) item from private.automation_job_runs g
   where shown in ('all','automation_run') and manager and g.org_id=p_org and g.center_id=p_center and private.center_accessible(p_org,g.center_id) and g.created_at<=stamp
    and (not r?'interval' or g.created_at>=(r#>>'{interval,starts_at}')::timestamptz and g.created_at<(r#>>'{interval,ends_at}')::timestamptz)
   offset 0) x -- keeps the run view evaluated once per run
  where (x.item->>'job_count')::int>0
 ), visible as materialized (
  select e.*,case when e.kind='job' then private.tracking_job_result(e.job,e.state,p_actor) else '{}'::jsonb end extra from entries e
  where (not r?'interval' or created_at>=(r#>>'{interval,starts_at}')::timestamptz and created_at<(r#>>'{interval,ends_at}')::timestamptz)
   and (r->>'query' is null or operation ilike '%'||(r->>'query')||'%' or id::text=r->>'query' or search_name ilike '%'||(r->>'query')||'%'
    or details#>>'{import_source,file_name}' ilike '%'||(r->>'query')||'%')
 ), listed as materialized (
  select v.created_at,v.id,v.kind,item,v.extra||v.details extra,
   row_number() over(order by case when descending then v.created_at end desc,case when descending then v.id end desc,case when descending then v.kind end desc,v.created_at,v.id,v.kind) position
  from visible v cross join lateral (select v.kind,v.id,v.created_at,v.operation,v.state,v.expires_at,v.progress_count,v.total_count,v.safe_error_code,v.next_attempt_at,v.result_reference) item
  where (coalesce(r->>'kind','all')='all' or v.kind=r->>'kind') and (r->>'state' is null or v.state=r->>'state')
 ), selected as (
  select * from listed x order by x.position limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from listed)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item)||x.extra order by x.position),'[]') from selected x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)||pg_catalog.jsonb_send(x.extra)),''::bytea order by x.position),''::bytea)),'hex') from listed x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item)||x.extra order by x.position),'[]')::text) from listed x) end,stamp)||jsonb_build_object('total_count',size.n),
 (select jsonb_build_object('total',count(*),'previews',count(*) filter(where kind='preview'),'operations',count(*) filter(where kind='operation'),'jobs',count(*) filter(where kind='job'),
  'attention',count(*) filter(where kind='preview' and state='current'),'running',count(*) filter(where kind='job' and state in ('pending','running')),
  'retry',count(*) filter(where kind='job' and state='retry_wait'),'completed',count(*) filter(where kind in ('operation','job') and native_state='succeeded' or kind='preview' and native_state='applied'),
  'automation_runs',count(*) filter(where kind='automation_run'),
  'needs_attention',jsonb_build_object(
   'total',count(*) filter(where kind='preview' and state='current' or kind='job' and (extra#>>'{import_result,outcome}' in ('partial','not_applied') or extra->>'retry_mode'='report_export')
    or kind='automation_run' and state in ('failed','partial')),
   'previews',count(*) filter(where kind='preview' and state='current'),
   'partial_imports',count(*) filter(where kind='job' and extra#>>'{import_result,outcome}' in ('partial','not_applied')),
   'report_retries',count(*) filter(where kind='job' and extra->>'retry_mode'='report_export'),
   'automation_runs',count(*) filter(where kind='automation_run' and state in ('failed','partial')))) from visible)
 into data,summary from size;
 return data||jsonb_build_object('summary',summary);
end
$function$;

commit;
