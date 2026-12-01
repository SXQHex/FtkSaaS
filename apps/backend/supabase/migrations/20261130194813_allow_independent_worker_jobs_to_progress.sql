begin;

-- Directory erasure locks the organization before deleting its worker bindings.
-- Workers first reject unbound callers, acquire the lifecycle fence, then pin the still-live grant.
create function private.lock_worker_binding(target_org uuid,lane text) returns void
language plpgsql security invoker set search_path='' as $$
begin
 case lane
  when 'p05' then perform 1 from private.p05_worker_scopes w where w.db_role=session_user and w.org_id=target_org for key share;
  when 'p06' then perform 1 from private.p06_worker_scopes w where w.db_role=session_user and w.org_id=target_org for key share;
  when 'p07' then perform 1 from private.p07_worker_scopes w where w.db_role=session_user and w.org_id=target_org for key share;
  else perform private.fail('FORBIDDEN');
 end case;
 if not found then perform private.fail('FORBIDDEN');end if;
end $$;
revoke all on function private.lock_worker_binding(uuid,text) from public,anon,authenticated;

do $migration$
declare
 source text:=pg_get_functiondef('private.p05_jobs_claim'::regproc);
 prior text;
begin
 prior:=$prior$ perform 1 from core.organizations where id=org for update;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p05_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ perform 1 from core.organizations where id=org for share;
 perform private.lock_worker_binding(org,'p05');$updated$);
 prior:=$prior$ perform private.reminder_jobs_seed(org,ids[301:500]);$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p05_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ -- One transaction discovers new work. Concurrent claims can consume already prepared jobs.
 if pg_try_advisory_xact_lock(hashtextextended('p05.discovery.'||org::text,0)) then
 perform private.reminder_jobs_seed(org,ids[301:500]);$updated$);
 prior:=$prior$ claim_at:=clock_timestamp();$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p05_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ end if;
 claim_at:=clock_timestamp();$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p07_jobs_claim'::regproc);
 prior text;
begin
 prior:=$prior$ perform 1 from core.organizations where id=org and state='active' for update;if not found then return '[]'::jsonb;end if;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p07_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ perform 1 from core.organizations where id=org and state='active' for share;if not found then return '[]'::jsonb;end if;
 perform private.lock_worker_binding(org,'p07');$updated$);
 prior:=$prior$ for s in select x.* from core.saas_subscriptions x$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p07_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ -- One transaction discovers new work. Concurrent claims can consume already prepared jobs.
 if pg_try_advisory_xact_lock(hashtextextended('p07.discovery.'||org::text,0)) then
 for s in select x.* from core.saas_subscriptions x$updated$);
 prior:=$prior$ claim_at:=clock_timestamp();$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p07_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$ end if;
 claim_at:=clock_timestamp();$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p06_jobs_claim'::regproc);
 prior text;
begin
 prior:=$prior$perform 1 from core.organizations where id=org for no key update;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_jobs_claim definition';
 end if;
 source:=replace(source,prior,$updated$perform 1 from core.organizations where id=org for share;
 perform private.lock_worker_binding(org,'p06');$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p06_maintenance'::regproc);
 prior text;
begin
 prior:=$prior$perform 1 from core.organizations where id=org for no key update;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_maintenance definition';
 end if;
 source:=replace(source,prior,$updated$perform 1 from core.organizations where id=org for no key update;
 perform private.lock_worker_binding(org,'p06');$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p05_worker_execute'::regproc);
 prior text;
begin
 prior:=$prior$perform 1 from core.organizations where id=org for update;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p05_worker_execute definition';
 end if;
 source:=replace(source,prior,$updated$if op='outbox_deliver_v1' then
  perform 1 from core.organizations where id=org for share;
 else perform 1 from core.organizations where id=org for update;end if;
 perform private.lock_worker_binding(org,'p05');$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p06_worker_execute'::regproc);
 prior text;
begin
 prior:=$prior$perform 1 from core.organizations where id=org for update;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_worker_execute definition';
 end if;
 source:=replace(source,prior,$updated$if op='report_build_v1' then
  perform 1 from core.organizations where id=org for share;
 else perform 1 from core.organizations where id=org for update;end if;
 perform private.lock_worker_binding(org,'p06');$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p07_worker_execute'::regproc);
 prior text;
begin
 prior:=$prior$perform 1 from core.organizations where id=org for update;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p07_worker_execute definition';
 end if;
 source:=replace(source,prior,$updated$perform 1 from core.organizations where id=org for update;
 perform private.lock_worker_binding(org,'p07');$updated$);
 execute source;
end $migration$;

commit;
