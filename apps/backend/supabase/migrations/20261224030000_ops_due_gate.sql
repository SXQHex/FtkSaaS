begin;
-- Cron worker redesign, step 3. User decision, 24 December 2026.
-- The due ledger from 20261224020000 ran in shadow mode without a single miss.
-- p01, p05 and p07 now act on it:
--  * a tick whose lane has nothing due and no fallback sweep due ends at once;
--  * inside a tick, an organization with nothing due and a fresh sweep is passed
--    over without running its claim.
-- A visit that runs its claim still clears what it finished and records the
-- sweep time, so policy and segment discoveries keep the one-minute fallback.
-- Organizations whose access is closed need no separate suspension: their claim
-- returns nothing, the visit clears their rows, and after a payment or renewal
-- the next fallback sweep finds their queued work again.
-- p06 keeps visiting every scope: its maintenance moves to the night window in
-- the next step, together with the new cron groups.

do $patch$
declare body text:=pg_get_functiondef('private.ops_tick_step(text,text,jsonb)'::regprocedure);
 a_start text:=$a$  return ctx||jsonb_build_object('lane',lane,'next','claim',$a$;
 a_claim text:=$a$  if ctx->>'enabled'='true' and (org is not null or (lane<>'p06' and ctx->>'has_scope'='true')) then$a$;
 a_observe text:=$a$  if ctx ? 'visit_at' and not coalesce((ctx->>'it_claim_error')::boolean,false) then$a$;
begin
 if array_length(string_to_array(body,a_start),1)<>2 or array_length(string_to_array(body,a_claim),1)<>2
  or array_length(string_to_array(body,a_observe),1)<>2
 then raise exception 'Ops tick anchor drift';end if;
 -- The cron command always runs claim, execute and advance after start. A gated
 -- tick carries no scope, so the claim does nothing and advance ends the tick.
 body:=replace(body,a_start,$b$  if lane in ('p01','p05','p07') and ctx->>'due_lane'='false' then
   ctx:=ctx||jsonb_build_object('org',null,'has_scope',false);
  end if;
$b$||a_start);
 body:=replace(body,a_claim,$b$  if ctx->>'enabled'='true' and (org is not null or (lane<>'p06' and ctx->>'has_scope'='true'))
   and (lane not in ('p01','p05','p07') or coalesce((ctx->>'due_pre')::boolean,true)) then$b$);
 -- A passed-over visit proves nothing, so it neither clears rows nor moves the sweep.
 body:=replace(body,a_observe,$b$  if ctx ? 'visit_at' and not coalesce((ctx->>'it_claim_error')::boolean,false)
   and (lane not in ('p01','p05','p07') or (ctx->>'due_pre')::boolean) then$b$);
 execute body;
end$patch$;

-- Foreign keys on rows that cron and erasure paths delete or re-key. Without an
-- index each parent delete scans the whole child table.
create index p07_lifecycle_events_account_fk on private.p07_lifecycle_events(account_id);
create index p06_contexts_account_fk on private.p06_contexts(account_id);
create index p06_previews_account_fk on private.p06_previews(account_id);
create index frontend_settings_history_actor_fk on private.frontend_settings_history(actor_account_id);
create index frontend_settings_previews_actor_fk on private.frontend_settings_previews(actor_account_id);
create index personal_calendar_history_account_fk on private.personal_calendar_history(account_id);
create index p07_jobs_subscription_fk on private.p07_jobs(subscription_id);
create index p07_jobs_org_fk on private.p07_jobs(org_id);
create index p07_lifecycle_previews_org_fk on private.p07_lifecycle_previews(org_id);
create index saas_change_requests_subscription_fk on core.saas_change_requests(org_id,subscription_id);
create index audit_event_sessions_event_fk on private.audit_event_sessions(org_id,audit_event_id);
create index p06_export_purges_job_fk on private.p06_export_purges(job_id);
commit;
