begin;
-- XREQ-100: the center audit list decided which rows are listed and built every
-- row's names, changes and session for the whole organization, then returned one
-- page. The set, order and count are now decided first; row details are built
-- only for the returned page. Response fields and authorization are unchanged.
-- The same query serves one page and the whole organization, so a cached plan for
-- one size must not serve the other. Request contexts and settings history are
-- looked up by operation instead of being read whole.
drop function private.audit_visible_events(uuid,uuid,uuid,uuid[]);
CREATE FUNCTION private.audit_visible_events(p_org uuid, p_center uuid, p_actor uuid, p_ids uuid[],p_sections boolean default true)
 RETURNS TABLE(event_id uuid, subject_table text, subject_id uuid, scope text, deleted boolean, settings_sections jsonb)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare org_reader boolean:=private.is_org_reader(p_org,p_actor);manager boolean:=private.is_manager(p_org,p_actor,p_center);reports boolean;finance boolean;imports boolean;
begin
 reports:=org_reader or manager or private.p06_granted(p_org,p_actor,p_center,'report.read');
 if not reports then return;end if;
 finance:=org_reader or manager or private.p06_granted(p_org,p_actor,p_center,'finance.read');
 imports:=org_reader or manager or private.tracking_import_viewer(p_org,p_center,p_actor,false);
 return query
 with listed_actions as materialized (
  select o.action from (select distinct a.action from unnest(p_ids) k join core.audit_events a on a.org_id=p_org and a.id=k) o
  where private.audit_operation_visibility(o.action) is distinct from 'hidden'
 ), events as materialized (
  select a.id,a.action,a.operation_id,n.subject_table t,n.subject_id i from unnest(p_ids) k join core.audit_events a on a.org_id=p_org and a.id=k
  cross join lateral private.audit_named_subject(a.action,a.subject_table,a.subject_id,a.diff) n
  where a.action in (select o.action from listed_actions o)
 ), scopes as materialized (
  select s.t,s.i,x.relation,private.audit_scope_readable(x.relation,x.gate,org_reader,manager,finance,imports) readable from (select distinct e.t,e.i from events e where e.t<>'accounts') s cross join lateral private.audit_subject_scope(p_org,p_center,s.t,s.i) x
 ), sections as materialized (
  select x.operation_id,x.sections from private.audit_settings_sections((select array_agg(e.operation_id) from events e where p_sections and e.t='accounts' and e.action in ('settings_update_v1','settings_reset_apply_v1'))) x
 )
 select e.id,e.t,e.i,case when s.relation='missing' then 'center' else s.relation end,s.relation='missing',null::jsonb
 from events e join scopes s on s.t=e.t and s.i=e.i
 where s.readable
  or s.relation='missing' and (org_reader or manager) 
   and coalesce((select c.org_id=p_org and c.request->>'center_id'=p_center::text from private.p06_contexts c where c.receipt_id=e.operation_id),false)
 union all
 -- Settings rows name the acting account; they are shown for the center's
 -- own settings and, to organization readers, for organization settings.
 select e.id,e.t,e.i,case when h.scope_key like 'center:%' then 'center' else 'organization' end,false,coalesce(c.sections,'[]'::jsonb)
 from events e cross join lateral (select x.scope_key from private.frontend_settings_history x where x.operation_id=e.operation_id offset 0) h left join sections c on c.operation_id=e.operation_id
 where e.t='accounts' and e.action in ('settings_update_v1','settings_reset_apply_v1')
  and (h.scope_key='center:'||p_org||':'||p_center or org_reader and h.scope_key='organization:'||p_org);
end$function$;
revoke all on function private.audit_visible_events(uuid,uuid,uuid,uuid[],boolean) from public,anon,authenticated;
grant execute on function private.audit_visible_events(uuid,uuid,uuid,uuid[],boolean) to service_role;

CREATE OR REPLACE FUNCTION private.audit_discovery(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare data jsonb; bounds private.offset_page_cursor; stamp timestamptz:=statement_timestamp(); descending boolean:=false; actions text[];
 results text[]; code_query text; org_reader boolean; manager boolean; finance boolean; imports boolean;
 page_ids uuid[]; total bigint; list_fingerprint text;
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;
 perform private.assert_center(p_org,p_center);

 if r->'export_csv'='true'::jsonb and not private.is_org_reader(p_org,p_actor)
  and not private.is_manager(p_org,p_actor,p_center) and not private.p06_granted(p_org,p_actor,p_center,'report.export')
 then perform private.fail('FORBIDDEN');end if;

 if not private.is_org_reader(p_org,p_actor) and not private.is_manager(p_org,p_actor,p_center) and not private.p06_granted(p_org,p_actor,p_center,'report.read') then perform private.fail('FORBIDDEN');end if;
 if r?'interval' and (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
 if r?'query_actions' then
  if r->>'query' is null or jsonb_typeof(r->'query_actions')<>'array' then perform private.fail('VALIDATION_FAILED');end if;
  select array_agg(x) into actions from jsonb_array_elements_text(r->'query_actions') x;
 end if;
 -- result keeps its recorded-only meaning; outcome selects attempts too.
 if r?'result' and r->>'result'<>'recorded' then perform private.fail('VALIDATION_FAILED');end if;
 if r?'outcome' and r->>'outcome' not in ('recorded','rejected','failed','all') then perform private.fail('VALIDATION_FAILED');end if;
 results:=case when r->>'outcome'='all' then array['recorded','rejected','failed']
  else array[coalesce(r->>'outcome','recorded')] end;
 code_query:=lower(ltrim(btrim(r->>'query'),'#'));
 if code_query !~ '^[0-9a-f]{4,32}$' then code_query:=null;end if;
 org_reader:=private.is_org_reader(p_org,p_actor);
 manager:=private.is_manager(p_org,p_actor,p_center);
 finance:=org_reader or manager or private.p06_granted(p_org,p_actor,p_center,'finance.read');
 imports:=org_reader or manager or private.tracking_import_viewer(p_org,p_center,p_actor,false);
 if r->'export_csv' is distinct from 'true'::jsonb then
  descending:=private.audit_page_sort(r->'page')='created_at_desc';
  bounds:=private.offset_page_bounds((r->'page')-'sort',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,
   'request',case when descending then r-'page'-'request_id'||jsonb_build_object('sort','created_at_desc') else r-'page'-'request_id' end)::text,'sha256'),'hex'));
 end if;
 -- Which rows are listed, in which order and how many. Names are read here only
 -- for a search; changes, sessions and the other row details wait for the page.
 with events as materialized (
  select a.* from core.audit_events a where 'recorded'=any(results) and a.org_id=p_org and exists(select 1 from private.runtime_operations o where o.name=a.action)
  and (not r?'interval' or a.created_at>=(r#>>'{interval,starts_at}')::timestamptz and a.created_at<(r#>>'{interval,ends_at}')::timestamptz)
  and (r->>'module' is null or private.tracking_operation_module(a.action)=r->>'module')
 ), visible as materialized (
  select x.* from private.audit_visible_events(p_org,p_center,p_actor,(select array_agg(e.id) from events e),false) x
 ), attempts as materialized (
  select t.* from private.audit_attempts t where t.org_id=p_org and t.center_id=p_center
   and private.audit_operation_visibility(t.action) is distinct from 'hidden'
   and t.created_at>=stamp-interval '90 days'
   and (case when t.error_code in ('INTEGRITY_VIOLATION','SERVICE_UNAVAILABLE') then 'failed' else 'rejected' end)=any(results)
   and (not r?'interval' or t.created_at>=(r#>>'{interval,starts_at}')::timestamptz and t.created_at<(r#>>'{interval,ends_at}')::timestamptz)
   and (r->>'module' is null or private.tracking_operation_module(t.action)=r->>'module')
 ), attempt_subjects as materialized (
  select s.subject_table,s.subject_id,x.relation from (select distinct t.subject_table,t.subject_id from attempts t where t.subject_id is not null) s
  cross join lateral private.audit_subject_scope(p_org,p_center,s.subject_table,s.subject_id) x
  where private.audit_scope_readable(x.relation,x.gate,org_reader,manager,finance,imports)
 ), keys as materialized (
  select a.id,a.created_at,a.action,a.actor_person_id,case when a.subject_table='product_drafts' then st.subject_table else a.subject_table end subject_table,
   case when a.subject_table='product_drafts' then st.subject_id else a.subject_id end subject_id,st.subject_table label_table,st.subject_id label_id,st.scope,st.deleted
  from events a join visible st on st.event_id=a.id
  union all
  select t.id,t.created_at,t.action,t.actor_person_id,case when z.subject_table in ('settlement_requests','instructor_offers') then 'centers' else coalesce(z.subject_table,'centers') end,
   case when z.subject_table in ('settlement_requests','instructor_offers') then p_center else coalesce(z.subject_id,p_center) end,coalesce(z.subject_table,'centers'),coalesce(z.subject_id,p_center),coalesce(z.relation,'center'),false
  from attempts t left join attempt_subjects z on z.subject_table=t.subject_table and z.subject_id=t.subject_id
 ), labels as materialized (
  select z.label_table,z.label_id,l.title,pp.display_name person_display
  from (select distinct k.label_table,k.label_id from keys k where r->>'query' is not null) z left join lateral private.audit_subject_label(p_org,z.label_table,z.label_id) l on true
  left join core.people pp on pp.org_id=p_org and pp.id=private.p07_person_root(p_org,l.person_id)
 ), actor_names as materialized (
  select ids.actor_person_id,p.display_name from (select distinct k.actor_person_id from keys k where r->>'query' is not null) ids
  join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,ids.actor_person_id)
 ), listed as materialized (
  select a.id,a.scope,a.deleted,row_number() over(order by case when descending then a.created_at end desc,case when descending then a.id end desc,a.created_at,a.id) position
  from keys a left join labels label using(label_table,label_id) left join actor_names p using(actor_person_id)
 where (r->>'query' is null or a.action ilike '%'||(r->>'query')||'%' or a.action=any(actions) or p.display_name ilike '%'||(r->>'query')||'%'
  or label.title ilike '%'||(r->>'query')||'%' or label.person_display ilike '%'||(r->>'query')||'%' or a.subject_table ilike '%'||(r->>'query')||'%' or a.subject_id::text=r->>'query'
  or (code_query is not null and replace(a.id::text,'-','') like '%'||code_query))
 )
 select (select array_agg(x.id order by x.position) from listed x where bounds.page_limit is null or x.position>bounds.page_offset and x.position<=bounds.page_offset::bigint+bounds.page_limit),
  size.n,case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(convert_to(coalesce(string_agg(concat_ws(':',x.id,x.scope,x.deleted),',' order by x.position),''),'UTF8')),'hex') from listed x) end
 into page_ids,total,list_fingerprint from (select count(*) n from listed) size;
 with events as materialized (
  select a.* from core.audit_events a where a.org_id=p_org and a.id=any(page_ids)
 ), visible as materialized (
  select x.* from private.audit_visible_events(p_org,p_center,p_actor,(select array_agg(e.id) from events e),true) x
 ), attempts as materialized (
  select t.* from private.audit_attempts t where t.org_id=p_org and t.center_id=p_center and t.id=any(page_ids)
 ), attempt_subjects as materialized (
  select s.subject_table,s.subject_id,x.relation from (select distinct t.subject_table,t.subject_id from attempts t where t.subject_id is not null) s
  cross join lateral private.audit_subject_scope(p_org,p_center,s.subject_table,s.subject_id) x
  where private.audit_scope_readable(x.relation,x.gate,org_reader,manager,finance,imports)
 ), candidates as materialized (
  select a.id,a.org_id,a.action,case when a.subject_table='product_drafts' then st.subject_table else a.subject_table end subject_table,
   case when a.subject_table='product_drafts' then st.subject_id else a.subject_id end subject_id,st.subject_table label_table,st.subject_id label_id,st.scope,st.deleted subject_deleted,coalesce(a.reason,a.diff#>>'{request,reason}') reason,a.diff,a.operation_id,a.actor_account_id,a.actor_person_id,
   a.created_at,'recorded'::text result,null::text error_code,null::text failure_reason,null::jsonb request_fields,st.settings_sections,
   actor_session.session_id,actor_session.account_id session_account_id,actor_session.audit_event_id is not null session_linked,
   actor_session.session_started_at,actor_session.device,
   private.session_location_view(actor_session.country,actor_session.city,actor_session.asn,actor_session.provider,actor_session.country_changed) location
  from events a join visible st on st.event_id=a.id
  left join private.audit_event_sessions actor_session on actor_session.audit_event_id=a.id and actor_session.org_id=a.org_id
  union all
  select t.id,t.org_id,t.action,case when z.subject_table in ('settlement_requests','instructor_offers') then 'centers' else coalesce(z.subject_table,'centers') end,case when z.subject_table in ('settlement_requests','instructor_offers') then p_center else coalesce(z.subject_id,p_center) end,coalesce(z.subject_table,'centers'),coalesce(z.subject_id,p_center),coalesce(z.relation,'center'),false,null,null,null,t.actor_account_id,t.actor_person_id,
   t.created_at,case when t.error_code in ('INTEGRITY_VIOLATION','SERVICE_UNAVAILABLE') then 'failed' else 'rejected' end,t.error_code,t.failure_reason,
   -- A refused money command keeps its amounts from readers without finance.read.
   case when finance then t.request_fields else (select jsonb_agg(x order by n) from jsonb_array_elements(t.request_fields) with ordinality f(x,n) where x->>'path' !~ '(^|[._])(minor|currency)$') end,null::jsonb,
   t.session_id,t.actor_account_id,t.session_id is not null,t.session_started_at,t.device,
   (select private.session_location_view(l.country,l.city,l.asn,l.provider,l.country_changed) from private.account_session_locations l
    where l.session_id=t.session_id and l.account_id=t.actor_account_id)
  from attempts t left join attempt_subjects z on z.subject_table=t.subject_table and z.subject_id=t.subject_id
 ), labels as materialized (
  select z.label_table,z.label_id,l.title,pp.display_name person_display
  from (select distinct c.label_table,c.label_id from candidates c) z left join lateral private.audit_subject_label(p_org,z.label_table,z.label_id) l on true
  left join core.people pp on pp.org_id=p_org and pp.id=private.p07_person_root(p_org,l.person_id)
 ), actor_names as materialized (
  select ids.actor_person_id,p.display_name from (select distinct actor_person_id from candidates) ids
  join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,ids.actor_person_id)
 ), listed as materialized (
  select a.created_at,a.id,a.label_table,a.label_id,item
 from candidates a join labels label using(label_table,label_id) left join actor_names p using(actor_person_id)
 left join core.operation_receipts receipt on receipt.org_id=a.org_id and receipt.id=a.operation_id
 left join private.account_session_labels session_label on session_label.session_id=a.session_id and session_label.account_id=a.session_account_id
 left join lateral(select jsonb_agg(jsonb_build_object('field',k,'old_value',null,'new_value',v) order by k) v from jsonb_each(coalesce(a.diff,'{}')) d(k,v)
  where k in ('state','version','progress_count','total_count') and jsonb_typeof(v) in ('string','number','boolean','null')) changes on true
 cross join lateral (select case when a.result='recorded' then private.audit_detail_changes(p_org,a.action,a.subject_table,a.subject_id,a.diff) end v) details
 cross join lateral (
  select a.id,a.action,jsonb_build_object('type',a.subject_table,'id',a.subject_id) subject,coalesce(p.display_name,'System') actor_display,
   a.created_at,a.reason,case when changes.v is not null or details.v is not null then jsonb_build_object('changes',coalesce(changes.v,'[]')||coalesce(details.v,'[]')) end diff,
   private.tracking_operation_module(a.action) module,a.result,a.operation_id,
   coalesce(label.title,label.person_display) subject_title,label.person_display subject_person_display,receipt.state operation_state,
   case when a.session_linked then jsonb_build_object('device',a.device,'label',session_label.label,
    'started_at',a.session_started_at,'location',a.location,'active',a.session_id is not null and exists(select 1 from auth.sessions s
     where s.id=a.session_id and (s.not_after is null or s.not_after>now()))) end actor_session,
   upper(right(replace(a.id::text,'-',''),8)) record_code,a.settings_sections,a.error_code,a.failure_reason,a.request_fields,
   private.audit_actor_state(a.actor_account_id,a.actor_person_id) actor_state,a.scope,a.subject_deleted
 ) item
 )
 select case when r->'export_csv'='true'::jsonb then
  (select private.audit_center_csv(coalesce(jsonb_agg(to_jsonb(x.item)-'actor_session'||case when (to_jsonb(x.item)->>'result')='recorded' then jsonb_build_object('diff',private.audit_event_details(p_org,x.id,to_jsonb(x.item)->'diff',finance)->'diff') else '{}' end order by x.created_at,x.id),'[]'),p_org,p_center) from listed x)
 else private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item)-case when to_jsonb(x.item)->>'subject_title' is null then 'subject_title' else '' end||jsonb_build_object('subject_context',private.audit_subject_context(p_org,x.label_table,x.label_id))||case when (to_jsonb(x.item)->>'result')='recorded' then private.audit_event_details(p_org,x.id,to_jsonb(x.item)->'diff',finance) else '{"amount":null,"effects":null}' end order by array_position(page_ids,x.id)),'[]') from listed x),
  bounds,total,list_fingerprint,null,stamp)
  ||jsonb_build_object('total_count',total,'retention',jsonb_build_object('recorded','until_organization_erasure','attempt_days',90)) end into data;
 return data;
end
$function$;

-- pg_cron history has no index beyond its primary key, so every prune read the
-- whole table from disk: the invitation lane's five second limit cancelled it and
-- its dispatch each hour. One shared walk along the primary key now reads at most
-- 300 rows a minute and continues where it stopped. Retention windows are unchanged.
create table private.cron_history_prune_state(
 singleton boolean primary key default true check(singleton),
 last_runid bigint not null default 0,
 ran_at timestamptz not null default '-infinity'
);
alter table private.cron_history_prune_state enable row level security;
revoke all on private.cron_history_prune_state from public,anon,authenticated,service_role;
insert into private.cron_history_prune_state default values;

create function private.cron_history_prune() returns void
language plpgsql security definer set search_path='' as $$
declare walked bigint; reached bigint; recent boolean;
begin
 if to_regclass('cron.job_run_details') is null then return;end if;
 update private.cron_history_prune_state s set ran_at=clock_timestamp()
  where s.singleton in (select x.singleton from private.cron_history_prune_state x where x.ran_at<=clock_timestamp()-interval '1 minute' for update skip locked)
  returning s.last_runid into walked;
 if not found then return;end if;
 -- This scheduler's own technical rows only. The walk starts over at the first
 -- row still inside the shortest window or at the end of the table.
 execute $prune$with batch as materialized (
   select d.runid,d.jobid,d.status,d.end_time,d.start_time from cron.job_run_details d where d.runid>$1 order by d.runid limit 300
  ), pruned as (
   delete from cron.job_run_details d using batch b join cron.job j on j.jobid=b.jobid
   where d.runid=b.runid and j.jobname in ('ftksaas-ops-p01','ftksaas-ops-p05','ftksaas-ops-p06','ftksaas-ops-p07','ftksaas-ops-p07_privacy','ftksaas-invitations')
    and b.end_time<clock_timestamp()-case when b.status='succeeded' then interval '3 days' else interval '14 days' end
  ) select max(b.runid),count(*)<300 or coalesce(bool_or(coalesce(b.end_time,b.start_time)>=clock_timestamp()-interval '3 days'),false) from batch b$prune$
  into reached,recent using walked;
 update private.cron_history_prune_state s set last_runid=case when recent then 0 else reached end where s.singleton;
end$$;
revoke all on function private.cron_history_prune() from public,anon,authenticated,service_role;

do $patch$
declare body text; target regprocedure; parts text[];
begin
 foreach target in array array['private.ops_finish(text,text,text,integer,integer,integer)','private.invitation_dispatch()']::regprocedure[] loop
  body:=pg_get_functiondef(target);
  parts:=string_to_array(body,$a$ if to_regclass('cron.job_run_details') is not null and extract(minute from $a$);
  if cardinality(parts)<>2 or strpos(parts[2],$a$ end if;$a$)=0 then raise exception 'Cron history prune anchor drift';end if;
  execute parts[1]||' perform private.cron_history_prune();'||substr(parts[2],strpos(parts[2],$a$ end if;$a$)+length($a$ end if;$a$));
 end loop;
end$patch$;

-- User decision, 23 December 2026: organizations opened before the automatic
-- binding join the ordinary lanes and their waiting jobs are processed.
insert into private.p01_worker_scopes(db_role,org_id) select 'ftk_ops_p01',o.id from core.organizations o where o.state='active' on conflict do nothing;
insert into private.p05_worker_scopes(db_role,org_id) select 'ftk_ops_p05',o.id from core.organizations o where o.state='active' on conflict do nothing;
insert into private.p06_worker_scopes(db_role,org_id) select 'ftk_ops_p06',o.id from core.organizations o where o.state='active' on conflict do nothing;
insert into private.p07_worker_scopes(db_role,org_id) select 'ftk_ops_p07',o.id from core.organizations o where o.state='active' on conflict do nothing;
commit;
