begin;
-- User decision 25 December 2026: the audit and tracking lists read each page
-- row's details with reusable plans. Answers and authorization do not change.
-- 1. The recorded reason came from SQL functions nested in each other. Such a
--    function is parsed and planned again on every nested call, so every row
--    paid for it. The same expressions now run in plpgsql, which keeps plans.
-- 2. audit_discovery needs custom plans for its own list queries, but that
--    setting also reached every function it calls. The row functions and the
--    subject scope take a fixed set of keys and may reuse their plans again.
-- 3. The notification summary of a command that sent none was always null and
--    is no longer built.
create or replace function private.audit_request_reason(p_request jsonb) returns text language plpgsql immutable set search_path='' as $$
begin
 return coalesce(nullif(btrim(p_request->>'reason'),''),nullif(btrim(p_request#>>'{request,reason}'),''),nullif(btrim(p_request#>>'{change,reason}'),''),nullif(btrim(p_request#>>'{work_calendar_exception,reason}'),''),
  -- One command can correct or mark several people, each with its own reason.
  (select string_agg(x.reason,'; ' order by x.n) from (select btrim(e->>'reason') reason,min(n) n
   from jsonb_array_elements(case when jsonb_typeof(p_request->'corrections')='array' then p_request->'corrections' when jsonb_typeof(p_request->'entries')='array' then p_request->'entries' else '[]' end) with ordinality z(e,n)
   where nullif(btrim(e->>'reason'),'') is not null group by 1) x));
end$$;
create or replace function private.audit_command_reason(p_org uuid,r jsonb) returns text language plpgsql stable set search_path='' as $$
begin
 return coalesce(private.audit_request_reason(r),(select coalesce(private.audit_request_reason(x.payload),private.audit_request_reason(x.payload->'request'),private.audit_request_reason(c.request),private.audit_request_reason(l.payload))
  from (select coalesce(r#>>'{preview,id}',r#>>'{impact_approval,id}',r#>>'{impact_approval,preview,id}')::uuid id) p
  left join (core.previews v join private.preview_payloads x on x.preview_id=v.id) on v.id=p.id and v.org_id=p_org
  left join private.p06_previews c on c.preview_id=p.id and c.org_id=p_org left join private.p07_lifecycle_previews l on l.id=p.id and l.org_id=p_org));
end$$;
create or replace function private.audit_recorded_reason(e core.audit_events) returns text language plpgsql stable set search_path='' as $$
begin
 return coalesce(e.reason,e.diff#>>'{request,reason}',(select private.audit_command_reason(e.org_id,c.request) from private.p06_contexts c where c.receipt_id=e.operation_id and c.org_id=e.org_id),
  case when e.action='event_cancel_apply_v1' then (select private.audit_request_reason(x.payload) from core.previews v join private.preview_payloads x on x.preview_id=v.id
   where v.org_id=e.org_id and v.operation=e.action and v.state='applied' and v.dependencies#>>'{versions,0,entity,id}'=e.subject_id::text order by v.created_at desc,v.id desc limit 1) end);
end$$;
do $patch$
declare body text:=pg_get_functiondef('private.audit_tracking_link(uuid,uuid,uuid,text,uuid,boolean,boolean)'::regprocedure);
 sent_old constant text:=$a$  if e.operation_id is not null then sent:=$a$;
 sent_new constant text:=$a$  if e.operation_id is not null and (e.action='notification_dispatch_retry_v1'
   or exists(select 1 from private.notification_dispatches d where d.org_id=p_org and d.operation_id=e.operation_id)) then sent:=$a$;
begin
 if array_length(string_to_array(body,sent_old),1)<>2 then raise exception 'Audit tracking link anchor drift';end if;
 execute replace(body,sent_old,sent_new);
end$patch$;
alter function private.audit_listed_details(uuid,uuid,text,uuid,jsonb,boolean) set plan_cache_mode to auto;
alter function private.audit_tracking_link(uuid,uuid,uuid,text,uuid,boolean,boolean) set plan_cache_mode to auto;
alter function private.audit_subject_context(uuid,text,uuid) set plan_cache_mode to auto;
alter function private.audit_subject_label(uuid,text,uuid) set plan_cache_mode to auto;
alter function private.audit_detail_changes(uuid,text,text,uuid,jsonb) set plan_cache_mode to auto;
alter function private.audit_recorded_reason(core.audit_events) set plan_cache_mode to auto;
alter function private.audit_subject_scope(uuid,uuid,text,uuid) set plan_cache_mode to auto;
revoke all on function private.audit_request_reason(jsonb),private.audit_command_reason(uuid,jsonb),private.audit_recorded_reason(core.audit_events),
 private.audit_tracking_link(uuid,uuid,uuid,text,uuid,boolean,boolean) from public,anon,authenticated;
commit;
