-- XREQ-095 final slice: per-operation old and new values, settings sections,
-- a searchable record code, rejected and failed attempts kept for 90 days,
-- job attempt details, automation runs in the tracking directory, import
-- rerun sources, the session change notification count and session change
-- email for participants.
begin;

-- Credit corrections keep the remaining balance before and after the write
-- beside the existing account snapshots.
do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.p02_rights(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure);
 a:=$old$ before_data:=jsonb_build_object('sale',to_jsonb(s),'account',to_jsonb(a));$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Credit correction before anchor drift';end if;
 b:=replace(b,a,$new$ before_data:=jsonb_build_object('sale',to_jsonb(s),'account',to_jsonb(a),'remaining',private.credit_available(org,s.id));$new$);
 a:=$old$'after',(select to_jsonb(q) from core.entitlement_accounts q where q.org_id=org and q.id=a.id)$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Credit correction after anchor drift';end if;
 execute replace(b,a,$new$'after',(select to_jsonb(q) from core.entitlement_accounts q where q.org_id=org and q.id=a.id)||jsonb_build_object('remaining',private.credit_available(org,s.id))$new$);
end
$patch$;

-- Credit corrections, freezes and attendance corrections become readable in
-- center audit discovery under the center of their sale or closure.
do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.p06_audit_scope(jsonb,uuid,uuid,uuid)'::regprocedure);
 a:=$old$'events','event_registrations','lesson_requests') then$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit scope type anchor drift';end if;
 b:=replace(b,a,$new$'events','event_registrations','lesson_requests','entitlement_accounts','entitlement_movements','freezes','attendance_closures') then$new$);
 a:=$old$ c:=case when typ='centers' then sid when typ in ('documents','role_assignments') then (row_data->>'scope_center_id')::uuid else (row_data->>'center_id')::uuid end;$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit scope center anchor drift';end if;
 execute replace(b,a,$new$ c:=case when typ='centers' then sid when typ in ('documents','role_assignments') then (row_data->>'scope_center_id')::uuid
  when typ in ('entitlement_accounts','entitlement_movements','freezes') then (select s.center_id from core.sales s where s.org_id=org and s.id=(row_data->>'sale_id')::uuid)
  else (row_data->>'center_id')::uuid end;$new$);
end
$patch$;

-- Old and new values named by operation. Only fields listed here leave the
-- stored audit snapshot; everything else in it stays internal.
create function private.audit_detail_changes(p_org uuid,p_action text,p_subject_table text,p_subject_id uuid,p_diff jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare out jsonb:='[]';b jsonb;a jsonb;e jsonb;tz text;starts date;old_end date;new_end date;cur core.product_versions;prev core.product_versions;
begin
 case p_action
 when 'credit_adjust_v1' then
  if p_diff#>>'{request,change,quantity}' ~ '^[0-9]{1,12}$' and p_diff#>>'{request,change,direction}' in ('increase','decrease') then
   out:=out||jsonb_build_array(jsonb_build_object('field','credit_change','old_value',null,'new_value',
    case when p_diff#>>'{request,change,direction}'='increase' then 1 else -1 end*(p_diff#>>'{request,change,quantity}')::bigint));
  end if;
  if jsonb_typeof(p_diff#>'{before,remaining}')='number' and jsonb_typeof(p_diff#>'{after,remaining}')='number' then
   out:=out||jsonb_build_array(jsonb_build_object('field','remaining','old_value',p_diff#>'{before,remaining}','new_value',p_diff#>'{after,remaining}'));
  end if;
 when 'entitlement_extend_v1' then
  if p_diff#>>'{request,change,end_date}' ~ '^\d{4}-\d{2}-\d{2}$' then
   out:=jsonb_build_array(jsonb_build_object('field','end_date','old_value',p_diff#>>'{before,sale,end_date}','new_value',p_diff#>>'{request,change,end_date}'));
  end if;
 when 'freeze_apply_v1' then
  if p_diff#>>'{request,dates,start_date}' ~ '^\d{4}-\d{2}-\d{2}$' and p_diff#>>'{request,dates,end_date}' ~ '^\d{4}-\d{2}-\d{2}$' then
   out:=jsonb_build_array(
    jsonb_build_object('field','freeze_start_date','old_value',null,'new_value',p_diff#>>'{request,dates,start_date}'),
    jsonb_build_object('field','freeze_end_date','old_value',null,'new_value',p_diff#>>'{request,dates,end_date}'),
    jsonb_build_object('field','freeze_days','old_value',null,'new_value',(p_diff#>>'{request,dates,end_date}')::date-(p_diff#>>'{request,dates,start_date}')::date));
  end if;
 when 'freeze_end_apply_v1' then
  tz:=p_diff#>>'{before,sale,timezone}';
  if p_diff#>>'{request,end_date}' ~ '^\d{4}-\d{2}-\d{2}$' and jsonb_typeof(p_diff#>'{before,freeze}')='object'
   and exists(select 1 from pg_catalog.pg_timezone_names z where z.name=tz) then
   starts:=((p_diff#>>'{before,freeze,starts_at}')::timestamptz at time zone tz)::date;
   old_end:=((p_diff#>>'{before,freeze,planned_end}')::timestamptz at time zone tz)::date;
   new_end:=(p_diff#>>'{request,end_date}')::date;
   out:=jsonb_build_array(
    jsonb_build_object('field','freeze_end_date','old_value',old_end::text,'new_value',new_end::text),
    jsonb_build_object('field','freeze_days','old_value',old_end-starts,'new_value',new_end-starts));
  end if;
 when 'session_change_apply_v1' then
  if jsonb_typeof(p_diff->'before')='array' and jsonb_typeof(p_diff->'after')='array' then
   select x into b from jsonb_array_elements(p_diff->'before') x where x->>'id'=p_subject_id::text limit 1;
   select x into a from jsonb_array_elements(p_diff->'after') x where x->>'id'=p_subject_id::text limit 1;
   if b is not null and a is not null then
    out:=jsonb_build_array(
     jsonb_build_object('field','starts_at','old_value',to_jsonb((b->>'starts_at')::timestamptz)#>>'{}','new_value',to_jsonb((a->>'starts_at')::timestamptz)#>>'{}'),
     jsonb_build_object('field','ends_at','old_value',to_jsonb((b->>'ends_at')::timestamptz)#>>'{}','new_value',to_jsonb((a->>'ends_at')::timestamptz)#>>'{}'));
   end if;
  end if;
 when 'attendance_correct_apply_v1' then
  if jsonb_typeof(p_diff->'right_effects')='array' then
   for e in select x from jsonb_array_elements(p_diff->'right_effects') x limit 100 loop
    out:=out||jsonb_build_array(jsonb_build_object('field','attendance_result','old_value',e->>'before_result','new_value',e->>'result',
     'label',(select p.display_name from core.reservations v join core.people p on p.org_id=v.org_id and p.id=private.p07_person_root(v.org_id,v.person_id)
      where v.org_id=p_org and v.id::text=e->>'reservation_id')));
   end loop;
  end if;
 when 'product_publish_v1' then
  if p_subject_table='product_versions' then
   select * into cur from core.product_versions v where v.org_id=p_org and v.id=p_subject_id;
   if cur.id is not null then
    select * into prev from core.product_versions v where v.org_id=p_org and v.product_id=cur.product_id and (v.created_at,v.id)<(cur.created_at,cur.id)
    order by v.created_at desc,v.id desc limit 1;
    out:=jsonb_build_array(
     jsonb_build_object('field','price_minor','old_value',prev.price_minor::text,'new_value',cur.price_minor::text),
     jsonb_build_object('field','currency','old_value',prev.currency,'new_value',cur.currency));
   end if;
  end if;
 else null;
 end case;
 return case when jsonb_array_length(out)>0 then out end;
end$$;

-- Settings sections are the catalog groups of the fields whose stored value
-- changed in the history row the operation wrote.
create function private.audit_settings_sections(p_operation uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(distinct f->>'group' order by f->>'group'),'[]'::jsonb)
 from private.frontend_settings_history h
 cross join lateral (select k from jsonb_object_keys(h.before_values||h.after_values) k
  where h.before_values->k is distinct from h.after_values->k) changed
 join lateral jsonb_array_elements(private.frontend_settings_fields()) f
  on f->>'scope'=split_part(h.scope_key,':',1) and f->>'key'=changed.k
 where h.operation_id=p_operation
$$;

-- Rejected and failed write attempts. The failed transaction rolls back, so
-- the gateway's exception handler writes this row after the rollback. No
-- request body is kept; rows older than 90 days are removed.
create table private.audit_attempts(
 id uuid primary key,
 org_id uuid not null,
 center_id uuid,
 actor_account_id uuid not null,
 actor_person_id uuid not null,
 action text not null check(char_length(action) between 1 and 100),
 subject_table text check(subject_table is null or char_length(subject_table)<=63),
 subject_id uuid,
 error_code text not null check(error_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
 session_id uuid,
 session_started_at timestamptz,
 device text check(device is null or char_length(device)<=400),
 created_at timestamptz not null default clock_timestamp()
);
create index audit_attempts_center on private.audit_attempts(org_id,center_id,created_at,id);
create index audit_attempts_created on private.audit_attempts(created_at);
create index audit_attempts_account on private.audit_attempts(actor_account_id);
alter table private.audit_attempts enable row level security;
revoke all on private.audit_attempts from public,anon,authenticated;
grant select,insert,update,delete on private.audit_attempts to service_role;

create function private.audit_attempt_subject(r jsonb) returns table(subject_table text,subject_id uuid)
language sql immutable security invoker set search_path='' as $$
 select k.t,(r->>k.f)::uuid from (values (1,'session_id','sessions'),(2,'reservation_id','reservations'),(3,'sale_id','sales'),
  (4,'event_id','events'),(5,'class_id','classes'),(6,'product_id','products'),(7,'room_id','rooms'),(8,'document_id','documents'),
  (9,'debt_id','debts'),(10,'lead_id','leads'),(11,'person_id','people')) k(n,f,t)
 where jsonb_typeof(r->k.f)='string' and r->>k.f ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 order by k.n limit 1
$$;

create function private.audit_attempts_prune(p_org uuid default null) returns void
language sql security invoker set search_path='' as $$
 delete from private.audit_attempts x where x.id in(select y.id from private.audit_attempts y
  where y.created_at<clock_timestamp()-interval '90 days' and (p_org is null or y.org_id=p_org) order by y.created_at limit 200)
$$;

-- Only write commands of an actor linked to the organization are kept, so a
-- stranger cannot fill another organization's history.
create function private.audit_attempt_record(p_operation text,r jsonb,p_org uuid,p_center uuid,p_account uuid,p_person uuid,
 p_session uuid,p_code text,p_id uuid) returns void language plpgsql security invoker set search_path='' as $$
declare target record;started timestamptz;agent text;
begin
 if p_org is null or p_person is null or p_account is null or p_id is null or not (r ? 'operation_key')
  or p_code is null or p_code !~ '^[A-Z][A-Z0-9_]{0,63}$'
  or p_code in ('TEMPORARY_FAILURE','OPERATION_IN_PROGRESS','AUTH_REQUIRED','SESSION_REVOKED','CLIENT_UPDATE_REQUIRED')
  or not exists(select 1 from private.runtime_operations o where o.name=p_operation)
  or not exists(select 1 from core.people p where p.org_id=p_org and p.id=p_person)
 then return;end if;
 if p_center is not null and not exists(select 1 from core.centers c where c.org_id=p_org and c.id=p_center) then p_center:=null;end if;
 select * into target from private.audit_attempt_subject(r);
 select s.created_at,left(regexp_replace(to_jsonb(s)->>'user_agent','[[:cntrl:]]',' ','g'),400) into started,agent
 from auth.sessions s join core.accounts c on c.auth_user_id=s.user_id where s.id=p_session and c.id=p_account;
 insert into private.audit_attempts(id,org_id,center_id,actor_account_id,actor_person_id,action,subject_table,subject_id,error_code,session_id,session_started_at,device)
 values(p_id,p_org,p_center,p_account,p_person,p_operation,target.subject_table,target.subject_id,p_code,
  case when started is not null then p_session end,started,nullif(btrim(agent),''))
 on conflict(id) do nothing;
 -- Every recorded attempt also sweeps a bounded batch of expired rows.
 perform private.audit_attempts_prune();
end$$;

do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 a:=$old$
 return jsonb_build_object('ok',false,'error',jsonb_build_object('code',state_name,
  'retryable'$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit attempt handler anchor drift';end if;
 execute replace(b,a,$new$
 perform private.audit_attempt_record(p_operation,r,org,center,actor.id,person,p_session_id,state_name,trace);$new$||a);

 -- Account security history minimization also clears attempt sessions.
 b:=pg_get_functiondef('private.account_security_history_minimize(uuid)'::regprocedure);
 a:=' delete from private.account_last_countries where account_id=a.id;';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit attempt minimization anchor drift';end if;
 execute replace(b,a,a||'
 update private.audit_attempts set session_id=null,session_started_at=null,device=null
 where actor_account_id=a.id and (session_id is not null or session_started_at is not null or device is not null);');

 -- Organization erasure removes the organization''s attempts before the census.
 b:=pg_get_functiondef('private.organization_live_database_erasure(uuid,uuid,uuid)'::regprocedure);
 a:=$old$ scope_pattern:=array_to_string(references_ids,'|');$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit attempt organization erasure anchor drift';end if;
 execute replace(b,a,' delete from private.audit_attempts where org_id=target_org;
'||a);
end
$patch$;

CREATE OR REPLACE FUNCTION private.audit_discovery(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb; bounds private.offset_page_cursor; stamp timestamptz:=statement_timestamp(); descending boolean:=false; actions text[];
 results text[]; code_query text; org_reader boolean;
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
 results:=case when r->'export_csv'='true'::jsonb then array['recorded'] when r->>'outcome'='all' then array['recorded','rejected','failed']
  else array[coalesce(r->>'outcome','recorded')] end;
 code_query:=lower(ltrim(btrim(r->>'query'),'#'));
 if code_query !~ '^[0-9a-f]{4,32}$' then code_query:=null;end if;
 org_reader:=private.is_org_reader(p_org,p_actor);
 if r->'export_csv' is distinct from 'true'::jsonb then
  descending:=private.audit_page_sort(r->'page')='created_at_desc';
  bounds:=private.offset_page_bounds((r->'page')-'sort',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,
   'request',case when descending then r-'page'-'request_id'||jsonb_build_object('sort','created_at_desc') else r-'page'-'request_id' end)::text,'sha256'),'hex'));
 end if;
 with events as materialized (
  select a.* from core.audit_events a where 'recorded'=any(results) and a.org_id=p_org and exists(select 1 from private.runtime_operations o where o.name=a.action)
  and (not r?'interval' or a.created_at>=(r#>>'{interval,starts_at}')::timestamptz and a.created_at<(r#>>'{interval,ends_at}')::timestamptz)
  and (r->>'module' is null or private.tracking_operation_module(a.action)=r->>'module')
 ), settings_rows as materialized (
  -- Settings rows name the acting account; they are shown for the center's
  -- own settings and, to organization readers, for organization settings.
  select a.id,private.audit_settings_sections(a.operation_id) sections from events a
  join private.frontend_settings_history h on h.operation_id=a.operation_id
  where a.action in ('settings_update_v1','settings_reset_apply_v1') and a.subject_table='accounts'
   and (h.scope_key='center:'||p_org||':'||p_center or (org_reader and h.scope_key='organization:'||p_org))
 ), attempts as materialized (
  select t.* from private.audit_attempts t where t.org_id=p_org and t.center_id=p_center
   and t.created_at>=stamp-interval '90 days'
   and (case when t.error_code in ('INTEGRITY_VIOLATION','SERVICE_UNAVAILABLE') then 'failed' else 'rejected' end)=any(results)
   and (not r?'interval' or t.created_at>=(r#>>'{interval,starts_at}')::timestamptz and t.created_at<(r#>>'{interval,ends_at}')::timestamptz)
   and (r->>'module' is null or private.tracking_operation_module(t.action)=r->>'module')
 ), allowed as materialized (
  select s.* from (select subject_table,subject_id from events union select subject_table,subject_id from attempts where subject_id is not null) s where
   private.audit_discovery_allowed(jsonb_build_object('subject',jsonb_build_object('type',s.subject_table,'id',s.subject_id)),p_org,p_center,p_actor)
 ), candidates as materialized (
  select a.id,a.org_id,a.action,a.subject_table,a.subject_id,coalesce(a.reason,a.diff#>>'{request,reason}') reason,a.diff,a.operation_id,a.actor_person_id,
   a.created_at,'recorded'::text result,null::text error_code,st.sections settings_sections,
   actor_session.session_id,actor_session.account_id session_account_id,actor_session.audit_event_id is not null session_linked,
   actor_session.session_started_at,actor_session.device,
   private.session_location_view(actor_session.country,actor_session.city,actor_session.asn,actor_session.provider,actor_session.country_changed) location
  from events a left join settings_rows st on st.id=a.id
  left join private.audit_event_sessions actor_session on actor_session.audit_event_id=a.id and actor_session.org_id=a.org_id
  where st.id is not null or exists(select 1 from allowed z where z.subject_table=a.subject_table and z.subject_id=a.subject_id)
  union all
  select t.id,t.org_id,t.action,coalesce(z.subject_table,'centers'),coalesce(z.subject_id,p_center),null,null,null,t.actor_person_id,
   t.created_at,case when t.error_code in ('INTEGRITY_VIOLATION','SERVICE_UNAVAILABLE') then 'failed' else 'rejected' end,t.error_code,null::jsonb,
   t.session_id,t.actor_account_id,t.session_id is not null,t.session_started_at,t.device,
   (select private.session_location_view(l.country,l.city,l.asn,l.provider,l.country_changed) from private.account_session_locations l
    where l.session_id=t.session_id and l.account_id=t.actor_account_id)
  from attempts t left join allowed z on z.subject_table=t.subject_table and z.subject_id=t.subject_id
 ), labels as materialized (
  select z.subject_table,z.subject_id,l.title,pp.display_name person_display
  from (select distinct subject_table,subject_id from candidates) z left join lateral private.audit_subject_label(p_org,z.subject_table,z.subject_id) l on true
  left join core.people pp on pp.org_id=p_org and pp.id=private.p07_person_root(p_org,l.person_id)
 ), actor_names as materialized (
  select ids.actor_person_id,p.display_name from (select distinct actor_person_id from candidates) ids
  join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,ids.actor_person_id)
 ), listed as materialized (
  select a.created_at,a.id,item
 from candidates a join labels label using(subject_table,subject_id) left join actor_names p using(actor_person_id)
 left join core.operation_receipts receipt on receipt.org_id=a.org_id and receipt.id=a.operation_id
 left join private.account_session_labels session_label on session_label.session_id=a.session_id and session_label.account_id=a.session_account_id
 left join lateral(select jsonb_agg(jsonb_build_object('field',k,'old_value',null,'new_value',v) order by k) v from jsonb_each(coalesce(a.diff,'{}')) d(k,v)
  where k in ('state','version','progress_count','total_count') and jsonb_typeof(v) in ('string','number','boolean','null')) changes on true
 cross join lateral (select case when a.result='recorded' then private.audit_detail_changes(p_org,a.action,a.subject_table,a.subject_id,a.diff) end v) details
 cross join lateral (
  select a.id,a.action,jsonb_build_object('type',a.subject_table,'id',a.subject_id) subject,coalesce(p.display_name,'System') actor_display,
   a.created_at,a.reason,case when changes.v is not null or details.v is not null then jsonb_build_object('changes',coalesce(changes.v,'[]')||coalesce(details.v,'[]')) end diff,
   private.tracking_operation_module(a.action) module,a.result,a.operation_id,
   coalesce(label.title,label.person_display,a.subject_table) subject_title,label.person_display subject_person_display,receipt.state operation_state,
   case when a.session_linked then jsonb_build_object('device',a.device,'label',session_label.label,
    'started_at',a.session_started_at,'location',a.location,'active',a.session_id is not null and exists(select 1 from auth.sessions s
     where s.id=a.session_id and (s.not_after is null or s.not_after>now()))) end actor_session,
   upper(right(replace(a.id::text,'-',''),8)) record_code,a.settings_sections,a.error_code
 ) item
 where (r->>'query' is null or a.action ilike '%'||(r->>'query')||'%' or a.action=any(actions) or p.display_name ilike '%'||(r->>'query')||'%'
  or label.title ilike '%'||(r->>'query')||'%' or label.person_display ilike '%'||(r->>'query')||'%' or a.subject_table ilike '%'||(r->>'query')||'%' or a.subject_id::text=r->>'query'
  or (code_query is not null and replace(a.id::text,'-','') like '%'||code_query))
 ), ordered as materialized (
  select x.*,row_number() over(order by case when descending then x.created_at end desc,case when descending then x.id end desc,x.created_at,x.id) position from listed x
 ), selected as (
  select * from ordered x order by x.position limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from listed)
 select case when r->'export_csv'='true'::jsonb then
  (select private.audit_center_csv(coalesce(jsonb_agg(to_jsonb(x.item)-'subject_person_display'-'actor_session'-'record_code'-'settings_sections'-'error_code' order by x.created_at,x.id),'[]'),p_org,p_center) from listed x)
 else private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item) order by x.position),'[]') from selected x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)),''::bytea order by x.position),''::bytea)),'hex') from ordered x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item) order by x.position),'[]')::text) from ordered x) end,stamp)
  ||jsonb_build_object('total_count',size.n,'retention',jsonb_build_object('recorded','until_organization_erasure','attempt_days',90)) end into data from size;
 return data;
end
$function$;

-- Lease expiry after the last attempt is the only failure the queue can name
-- as a timeout; every other failure keeps its safe error code.
alter table private.p06_jobs add column failure_reason text check(failure_reason is null or failure_reason='timeout');
alter table private.p05_jobs add column failure_reason text check(failure_reason is null or failure_reason='timeout');
-- Queue workers run under narrow roles; the trigger keeps its fixed write
-- under its owner, like the transactional email enqueue trigger.
create function private.job_failure_reason_record() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update private.p06_jobs set failure_reason='timeout' where job_id=new.id and org_id is not distinct from new.org_id and failure_reason is null;
 update private.p05_jobs set failure_reason='timeout' where job_id=new.id and org_id is not distinct from new.org_id and failure_reason is null;
 return null;
end$$;
create trigger job_failure_reason_record after update of state on core.outbox_jobs for each row
 when (old.state='running' and new.state='failed' and old.lease_until is not null and old.lease_until<=clock_timestamp())
 execute function private.job_failure_reason_record();
revoke all on function private.job_failure_reason_record() from public,anon,authenticated;

-- Import source for a rerun: the actor's own stored file, still ready, with
-- the mapping and namespace the original preview used.
create function private.tracking_import_source(p_org uuid,p_center uuid,p_account uuid,request jsonb) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('file_id',f.id,'file_name',case when x.filename<>f.id::text then x.filename end,'mapping',request->'mapping',
  'source_namespace',request->>'source_namespace','rerun_available',f.state='ready' and x.filename<>f.id::text)
 from core.files f join private.p06_files x on x.file_id=f.id and x.account_id=p_account
 where f.org_id=p_org and f.center_id=p_center and f.purpose='import' and request->>'file_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and f.id=(request->>'file_id')::uuid
$$;

CREATE OR REPLACE FUNCTION private.tracking_directory(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid, p_auth uuid, p_session uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb;summary jsonb;stamp timestamptz:=statement_timestamp();bounds private.offset_page_cursor;descending boolean;manager boolean;
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;perform private.assert_center(p_org,p_center);
 if r?'interval' and (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
 descending:=private.audit_page_sort(r->'page')='created_at_desc';
 manager:=private.is_manager(p_org,p_actor,p_center);
 bounds:=private.offset_page_bounds((r->'page')-'sort',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,
  'request',case when descending then r-'page'-'request_id'||jsonb_build_object('sort','created_at_desc') else r-'page'-'request_id' end)::text,'sha256'),'hex'));
 with entries as (
  select q.id,q.created_at,'operation'::text kind,q.operation,
   case when q.result_expires_at<=stamp then 'result_expired' else q.state end state,q.state native_state,
   q.result_expires_at expires_at,null::bigint progress_count,null::bigint total_count,null::text safe_error_code,
   null::timestamptz next_attempt_at,case when q.business_reference is not null and q.result_expires_at>stamp then jsonb_build_object('type',c.subject,'id',q.business_reference) end result_reference,
   null::private.p06_jobs job,'{}'::jsonb details,null::text search_name
  from private.p06_contexts c join core.operation_receipts q on q.id=c.receipt_id and q.org_id=c.org_id
  where c.org_id=p_org and c.account_id=p_account and q.actor_account_id=p_account and (c.request->>'center_id')::uuid=p_center
   and private.tracking_original_allowed(c.operation,c.request,p_auth,p_session,ids)
  union all
  select p.id,p.created_at,'preview',c.operation,case when p.state='current' and c.expires_at<=stamp then 'expired' else p.state end,p.state,
   c.expires_at,null,null,null,null,null,null,
   case when c.operation='import_preview_v1' then coalesce((select jsonb_build_object('import_source',s) from private.tracking_import_source(p_org,p_center,p_account,c.request) s),'{}') else '{}' end,
   null
  from private.p06_previews c join core.previews p on p.org_id=c.org_id and p.id=c.preview_id
  where c.org_id=p_org and c.account_id=p_account and p.actor_account_id=p_account and (c.request->>'center_id')::uuid=p_center
   and private.tracking_original_allowed(c.operation,c.request,p_auth,p_session,ids)
  union all
  select q.id,q.created_at,'job',c.operation,q.state,q.state,null,c.progress_count,c.total_count,c.safe_error_code,
   case when q.state in ('pending','retry_wait') then q.next_attempt_at end,c.result_reference,c,
   jsonb_build_object('attempts',q.attempts,'max_attempts',3)
   ||case when c.failure_reason is not null then jsonb_build_object('failure_reason',c.failure_reason) else '{}' end
   ||case when c.operation='import_rows_process_v1' then coalesce((select jsonb_build_object('import_source',s)
     ||case when s->>'file_name' is not null then jsonb_build_object('file_name',s->'file_name') else '{}' end from private.tracking_import_source(p_org,p_center,p_account,c.request) s),'{}') else '{}' end,
   null
  from private.p06_jobs c join core.outbox_jobs q on q.org_id=c.org_id and q.id=c.job_id
  where c.org_id=p_org and c.account_id=p_account and c.center_id=p_center
   and private.import_discovery_job_allowed(jsonb_build_object('job_id',c.job_id),p_org,p_center,p_actor,p_account)
  union all
  -- Automation runs of this center, as the center's managers see them on the automation page.
  select x.id,x.created_at,'automation_run','automation_run_v1',x.item->>'state',x.item->>'state',null,
   ((x.item->>'succeeded_count')::bigint+(x.item->>'failed_count')::bigint+(x.item->>'cancelled_count')::bigint),(x.item->>'job_count')::bigint,null,null,
   jsonb_build_object('type','automations','id',x.item->'automation_id'),null,jsonb_build_object('automation_run',x.item),x.item->>'automation_name'
  from (select g.id,g.created_at,private.automation_run_view(g) item from private.automation_job_runs g
   where manager and g.org_id=p_org and g.center_id=p_center and private.center_accessible(p_org,g.center_id) and g.created_at<=stamp) x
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

-- The session change preview says how many members will be notified: the
-- active members, other than the actor, with an active reservation in a
-- session in the change scope, or none when notify_members is false.
create function private.session_change_notify_count(p_org uuid,p_center uuid,p_actor uuid,p_rows jsonb) returns bigint
language sql stable security invoker set search_path='' as $$
 select count(distinct private.p07_person_root(p_org,v.person_id))
 from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) n
 join core.reservations v on v.org_id=p_org and v.center_id=p_center and v.state='active'
  and n->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and v.session_id=(n->>'id')::uuid
 join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,v.person_id) and p.state='active'
 where p.id is distinct from p_actor
$$;

do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.execute_schedule_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,uuid,uuid,uuid)'::regprocedure);
 a:=$old$  if schedule_requirement is not null then out:=out||jsonb_build_object('configuration_requirement',schedule_requirement);end if;$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Session change notify count anchor drift';end if;
 execute replace(b,a,a||$new$
  if p_operation='session_change_preview_v1' then out:=out||jsonb_build_object('notify_member_count',
   case when r->'notify_members' is distinct from 'false'::jsonb then private.session_change_notify_count(org,center,person,schedule_rows) else 0 end);end if;$new$);

 -- Participants of a changed session also get the existing approved
 -- "Ders değişikliği" email when their transactional email preference is on.
 b:=pg_get_functiondef('private.transactional_email_context(core.notifications)'::regprocedure);
 a:=$old$ when n.kind='session_change_apply_v1' then 'Ders değişikliği'$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Session change email anchor drift';end if;
 execute replace(b,a,$new$ when n.kind in ('session_change_apply_v1','session_changed_for_participant') then 'Ders değişikliği'$new$);
end
$patch$;

revoke all on function private.audit_detail_changes(uuid,text,text,uuid,jsonb),private.audit_settings_sections(uuid),
 private.audit_attempt_subject(jsonb),private.audit_attempts_prune(uuid),
 private.audit_attempt_record(text,jsonb,uuid,uuid,uuid,uuid,uuid,text,uuid),private.tracking_import_source(uuid,uuid,uuid,jsonb),
 private.session_change_notify_count(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.audit_detail_changes(uuid,text,text,uuid,jsonb),private.audit_settings_sections(uuid),
 private.audit_attempt_subject(jsonb),private.audit_attempts_prune(uuid),
 private.audit_attempt_record(text,jsonb,uuid,uuid,uuid,uuid,uuid,text,uuid),private.tracking_import_source(uuid,uuid,uuid,jsonb),
 private.session_change_notify_count(uuid,uuid,uuid,jsonb) to service_role;

commit;
