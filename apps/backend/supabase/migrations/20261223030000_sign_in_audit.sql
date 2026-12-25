-- XREQ-103: sign-ins and security events of a center's people are listed in
-- its audit log, an applied import and the remaining instant operations leave
-- the tracked list, a document publication is one audit row, people who only
-- hold a role belong to that center, and a manager can run a failed import or
-- export of somebody else again in their own name.
begin;

-- auth.sessions forgets a sign-in when the session closes; this record stays.
-- The IP address and the session's own label are never copied.
create table private.account_sign_ins(
 id uuid primary key,
 account_id uuid not null references core.accounts(id),
 session_id uuid unique,
 at timestamptz not null,
 device text check(device is null or char_length(device)<=400),
 country text check(country is null or country~'^[A-Z]{2}$'),
 city text check(city is null or (char_length(city) between 1 and 100 and city!~'[[:cntrl:]]')),
 asn bigint check(asn is null or asn between 1 and 4294967295),
 provider text check(provider is null or (char_length(provider) between 1 and 200 and provider!~'[[:cntrl:]]')),
 country_changed boolean not null default false
);
create index account_sign_ins_account on private.account_sign_ins(account_id,at);
alter table private.account_sign_ins enable row level security;
revoke all on private.account_sign_ins from public,anon,authenticated;
grant select,update on private.account_sign_ins to service_role;

-- Only the location arrives later and only erasure clears the session details.
create function private.account_sign_in_guard() returns trigger
 language plpgsql set search_path='' as $function$
begin
 if tg_op='DELETE' or new.id<>old.id or new.account_id<>old.account_id or new.at<>old.at
  or new.session_id is not null and new.session_id is distinct from old.session_id then perform private.fail('INTEGRITY_VIOLATION');end if;
 return new;
end$function$;
create trigger account_sign_ins_guard before update or delete on private.account_sign_ins
 for each row execute function private.account_sign_in_guard();

create function private.account_sign_in_device(p_agent text) returns text
 language sql immutable set search_path='' as $function$
 select nullif(btrim(left(regexp_replace(p_agent,'[[:cntrl:]]',' ','g'),400)),'')
$function$;

-- A new person's first session starts before the account row exists, so the
-- account brings its open sessions along. Whoever signs in to cancel a pending
-- deletion is recorded as well.
create function private.account_sign_in_record() returns trigger
 language plpgsql security definer set search_path='' as $function$
begin
 insert into private.account_sign_ins(id,account_id,session_id,at,device)
 select (private.ops_uuid_bank(1))[1],a.id,s.id,coalesce(s.created_at,clock_timestamp()),private.account_sign_in_device(to_jsonb(s)->>'user_agent')
 from core.accounts a join auth.sessions s on s.user_id=a.auth_user_id
 where a.state in ('active','deletion_pending') and case when tg_table_name='sessions' then s.id=(to_jsonb(new)->>'id')::uuid else a.id=(to_jsonb(new)->>'id')::uuid end
 on conflict(session_id) do nothing;
 return null;
end$function$;
create trigger ftk_account_sign_in after insert on auth.sessions for each row execute function private.account_sign_in_record();
create trigger account_first_sign_in after insert on core.accounts for each row execute function private.account_sign_in_record();

-- Sessions still open today are the only earlier sign-ins with a trace.
insert into private.account_sign_ins(id,account_id,session_id,at,device,country,city,asn,provider,country_changed)
select (private.ops_uuid_bank(1))[1],a.id,s.id,s.created_at,private.account_sign_in_device(to_jsonb(s)->>'user_agent'),l.country,l.city,l.asn,l.provider,coalesce(l.country_changed,false)
from auth.sessions s join core.accounts a on a.auth_user_id=s.user_id and a.state in ('active','deletion_pending')
left join private.account_session_locations l on l.session_id=s.id and l.account_id=a.id
where s.created_at is not null and (s.not_after is null or s.not_after>now());

-- When a role or an account link ended. What happened before stays readable to
-- the center, what the person does afterwards does not.
create table private.access_ends(
 role_id uuid unique references core.role_assignments(id) on delete cascade,
 link_id uuid unique references core.account_links(id) on delete cascade,
 ended_at timestamptz not null default clock_timestamp(),
 check(num_nonnulls(role_id,link_id)=1)
);
alter table private.access_ends enable row level security;
revoke all on private.access_ends from public,anon,authenticated;
grant select,insert,delete on private.access_ends to service_role;
create function private.access_end_record() returns trigger
 language plpgsql set search_path='' as $function$
begin
 if tg_table_name='role_assignments' then
  if new.state='active' then delete from private.access_ends where role_id=new.id;
  else insert into private.access_ends(role_id) values(new.id) on conflict(role_id) do nothing;end if;
 elsif new.state='active' then delete from private.access_ends where link_id=new.id;
 else insert into private.access_ends(link_id) values(new.id) on conflict(link_id) do nothing;end if;
 return null;
end$function$;
create trigger access_end_record after update of state on core.role_assignments for each row
 when (old.state is distinct from new.state) execute function private.access_end_record();
create trigger access_end_record after update of state on core.account_links for each row
 when (old.state is distinct from new.state) execute function private.access_end_record();

-- Sign-ins and security events of the people an audit reader may see: a center
-- manager those of the center, organization readers everyone linked, any other
-- reader only their own. Nothing from before the account was linked.
create function private.audit_account_access(p_org uuid,p_center uuid,p_actor uuid,p_account uuid,p_from timestamptz,p_until timestamptz,p_ids uuid[] default null)
 returns table(id uuid,created_at timestamptz,action text,account_id uuid,person_id uuid,scope text,session_id uuid,session_known boolean,started_at timestamptz,device text,location jsonb)
 language plpgsql stable set search_path='' set plan_cache_mode='force_custom_plan' as $function$
declare org_reader boolean:=private.is_org_reader(p_org,p_actor);manager boolean:=private.is_manager(p_org,p_actor,p_center);
begin
 return query
 with links as materialized (
  select l.account_id account,l.person_id linked,private.p07_person_root(p_org,l.person_id) root,l.verified_at since,
   case when l.state='active' then 'infinity' else (select e.ended_at from private.access_ends e where e.link_id=l.id) end until
  from core.account_links l where l.org_id=p_org and l.verified_at is not null and (org_reader or manager or l.account_id=p_account)
 ), placed as materialized (
  select k.*,greatest(
   (select max(case when a.state='active' then 'infinity' else e.ended_at end) from core.role_assignments a left join private.access_ends e on e.role_id=a.id
    where a.org_id=p_org and a.scope_center_id=p_center and a.person_id in (k.linked,k.root)),
   (select max(case when y.state='active' then 'infinity' else y.ended_at end) from core.center_relationships y
    where y.org_id=p_org and y.center_id=p_center and y.kind<>'instructor' and y.person_id in (k.linked,k.root))) center_until
  from links k where k.until is not null
 ), windows as materialized (
  select p.*,case when org_reader or p.account=p_account then p.until when manager and p.center_until is not null then least(p.until,p.center_until) end shown_until from placed p
 ), happened as materialized (
  select distinct on (x.id) x.id,x.at,x.action,x.session_id,w.account,w.root,w.center_until from windows w cross join lateral (
   select s.id,s.at,'signed_in'::text action,s.session_id from private.account_sign_ins s where s.account_id=w.account and s.at>=w.since and s.at<w.shown_until
   union all
   select e.id,e.at,e.action,e.session_id from private.account_security_events e where e.account_id=w.account and e.at>=w.since and e.at<w.shown_until) x
  where (p_from is null or x.at>=p_from) and (p_until is null or x.at<p_until) and (p_ids is null or x.id=any(p_ids)) order by x.id
 )
 select h.id,h.at,h.action,h.account,h.root,case when h.at<h.center_until then 'center' else 'organization' end,h.session_id,
  s.id is not null,s.at,s.device,private.session_location_view(s.country,s.city,s.asn,s.provider,s.country_changed)
 from happened h left join private.account_sign_ins s on s.session_id=h.session_id and s.account_id=h.account;
end$function$;

do $patch$
declare source text;pair record;
begin
 for pair in select * from (values
  -- The first location of a session completes its sign-in; erasure clears both.
  ('private.account_session_location_record(jsonb,uuid,uuid,uuid[],jsonb)',
   $t$  update private.audit_event_sessions set country=stored.country$t$,
   $t$  update private.account_sign_ins set country=stored.country,city=stored.city,asn=stored.asn,provider=stored.provider,country_changed=stored.country_changed
  where session_id=p_session_id and account_id=account;
  update private.audit_event_sessions set country=stored.country$t$),
  ('private.account_security_history_minimize(uuid)',
   $t$ delete from private.account_last_countries where account_id=a.id;$t$,
   $t$ update private.account_sign_ins set session_id=null,device=null,country=null,city=null,asn=null,provider=null,country_changed=false
 where account_id=a.id and (session_id is not null or device is not null or country is not null or city is not null or asn is not null or provider is not null or country_changed);
 delete from private.account_last_countries where account_id=a.id;$t$),
  -- A role in the center places the person there, as it already did the account link.
  ('private.audit_subject_scope(uuid,uuid,text,uuid)',
   $t$or p_table='account_links' and exists(select 1 from core.role_assignments y where y.org_id=p_org and y.scope_center_id=p_center and y.person_id=pid)$t$,
   $t$or exists(select 1 from core.role_assignments y where y.org_id=p_org and y.scope_center_id=p_center and y.person_id in (pid,private.p07_person_root(p_org,pid)))$t$),
  -- Audit list.
  ('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)',
   $t$and a.action not in ('import_upload_prepare_v1','import_rows_process_v1','report_build_v1')
  and (a.action<>'file_upload_complete_v1' or not exists(select 1 from core.audit_events u
   where u.org_id=p_org and u.subject_table=a.subject_table and u.subject_id=a.subject_id and u.action='import_upload_prepare_v1'))$t$,
   $t$and a.action not in ('import_upload_prepare_v1','import_rows_process_v1','report_build_v1','document_upload_prepare_v1','file_upload_complete_v1')$t$),
  ('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)',
   $t$  -- An import is its applying row and an export its starting row. The upload
  -- of a document stays; the upload of an import file is part of its import.$t$,
   $t$  -- An import is its applying row, an export its starting row and a document
  -- its publication. An upload alone changes nothing.$t$),
  ('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)',
   $t$private.tracking_operation_module(x.action)=r->>'module')
 ), visible as materialized ($t$,
   $t$private.tracking_operation_module(x.action)=r->>'module')
 ), access_rows as materialized (
  select x.* from (select 1 where 'recorded'=any(results) and coalesce(r->>'module','SECURITY')='SECURITY') wanted
  cross join lateral private.audit_account_access(p_org,p_center,p_actor,p_account,(r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz) x
 ), visible as materialized ($t$),
  ('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)',
   $t$x.person_id,x.scope,false from account_rows x$t$,
   $t$x.person_id,x.scope,false from account_rows x
  union all
  select x.id,x.created_at,x.action,x.person_id,'people',x.person_id,'people',x.person_id,x.scope,false from access_rows x$t$),
  -- The session's label belongs to its owner: no account is named to look it up.
  ('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)',
   $t$private.audit_account_records(p_org,p_center,p_actor) x where x.id=any(page_ids)$t$,
   $t$private.audit_account_records(p_org,p_center,p_actor) x where x.id=any(page_ids)
  union all
  select x.id,p_org,x.action,'people',x.person_id,'people',x.person_id,x.scope,false,null,null,null,x.account_id,x.person_id,
   x.created_at,'recorded',null,null,null,'[]',null,x.session_id,null,x.session_known,x.started_at,x.device,x.location
  from private.audit_account_access(p_org,p_center,p_actor,p_account,null,null,coalesce(page_ids,'{}')) x$t$),
  ('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)',
   $t$   private.tracking_operation_module(a.action) module,$t$,
   $t$   case when a.action like '%\_v1' then private.tracking_operation_module(a.action) else 'SECURITY' end module,$t$),
  ('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)',
   $t$"job_result":null,"contains_personal_data":null}' end order by$t$,
   $t$"job_result":null,"contains_personal_data":null,"affected_session_count":null}' end order by$t$),
  ('private.audit_listed_details(uuid,uuid,text,uuid,jsonb,boolean)',
   $t$begin
 if p_action=$t$,
   $t$begin
 -- An account event carries no value, only how many sessions it closed.
 if p_action not like '%\_v1' then
  return '{"diff":null,"amount":null,"effects":null,"job_result":null,"contains_personal_data":null}'::jsonb||jsonb_build_object('affected_session_count',
   (select e.affected_count from private.account_security_events e where e.id=p_id and e.action in ('session_revoked','other_sessions_revoked')));
 end if;
 if p_action=$t$),
  ('private.audit_listed_details(uuid,uuid,text,uuid,jsonb,boolean)',
   $t$'job_result',null,'contains_personal_data',null);$t$,$t$'job_result',null,'contains_personal_data',null,'affected_session_count',null);$t$),
  ('private.audit_listed_details(uuid,uuid,text,uuid,jsonb,boolean)',
   $t$return details||outcome;$t$,$t$return details||outcome||'{"affected_session_count":null}';$t$),
  -- Tracked list: a finished import is its job, and a preview leaves with the
  -- instant operation that applied it, whatever previewed it.
  ('private.tracking_instant_operation(uuid,text,uuid)',
   $t$'settings_reset_preview_v1') then true$t$,
   $t$'settings_reset_preview_v1',
   'import_apply_v1','import_preview_v1','document_version_publish_v1','document_publication_preview_v1','center_manager_revoke_v1','negative_limit_set_v1',
   'organization_close_apply_v1','organization_delete_apply_v1','account_delete_apply_v1') then true$t$),
  ('private.tracking_directory(jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[])',
   $t$and private.tracking_instant_operation(p_org,p.operation,(p.record->>'applied_operation_id')::uuid)$t$,
   $t$and (private.tracking_instant_operation(p_org,p.operation,(p.record->>'applied_operation_id')::uuid)
   or exists(select 1 from core.audit_events e where e.operation_id=(p.record->>'applied_operation_id')::uuid and e.org_id is not distinct from p_org and private.tracking_instant_operation(p_org,e.action,e.operation_id)))$t$),
  -- A manager may run a failed job of somebody else again, never approve a preview.
  ('private.tracking_directory(jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[])',
   $t$import_writer and c.account_id=p_account and$t$,$t$import_writer and (c.account_id=p_account or center_viewer and q.state='failed') and$t$),
  ('private.tracking_directory(jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[])',
   $t$    -- Reading another person's work never allows running it.$t$,$t$    -- Another person's preview is never approved; their failed job may be run again by a manager.$t$),
  ('private.tracking_directory(jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[])',
   $t$when x.kind='job' then b.own and ($t$,$t$when x.kind='job' then (b.own or center_viewer) and ($t$),
  -- The file of a job can now belong to another account than the job.
  ('private.tracking_import_source(uuid,uuid,uuid,jsonb)',
   $t$x on x.file_id=f.id and x.account_id=p_account$t$,$t$x on x.file_id=f.id$t$),
  ('private.p06_import(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)',
   $t$x on x.file_id=f.id and x.account_id=account where f.org_id=org and f.id=(r->>'file_id')::uuid and f.center_id=center and f.purpose='import' for update of f;$t$,
   $t$x on x.file_id=f.id where f.org_id=org and f.id=(r->>'file_id')::uuid and f.center_id=center and f.purpose='import'
   and (x.account_id=account or f.state='ready' and (private.is_manager(org,actor,center) or private.is_org_reader(org,actor)) and exists(
    select 1 from core.import_jobs i join core.outbox_jobs q on q.org_id=i.org_id and q.id=i.id where i.org_id=org and i.center_id=center and i.file_id=f.id and q.state='failed')) for update of f;$t$),
  ('private.p06_import_copy_candidates(uuid,uuid)',
   $t$join private.p06_files a on a.file_id=f.id and a.account_id=j.requester_account_id$t$,$t$join private.p06_files a on a.file_id=f.id$t$),
  ('private.p06_import_copy_candidates(uuid,uuid)',
   $t$('accounts',j.requester_account_id),('people',f.owner_person_id)$t$,$t$('accounts',j.requester_account_id),('accounts',a.account_id),('people',f.owner_person_id)$t$),
  -- The skipped rows belong to the job, whoever uploaded its file.
  ('private.p06_import_apply_result(uuid,uuid,uuid,uuid,boolean)',
   $t$p.file_id=f.id and p.account_id=account$t$,$t$p.file_id=f.id$t$),
  ('private.p06_import_apply_result(uuid,uuid,uuid,uuid,boolean)',
   $t$f.owner_person_id=actor and $t$,$t$$t$),
  ('private.p06_report_retry_source(uuid,uuid,uuid,uuid,uuid)',
   $t$and p.account_id=account and p.operation='report_build_v1'$t$,
   $t$and p.operation='report_build_v1' and (p.account_id=account
   or p.center_id is not null and (private.is_manager(org,actor,p.center_id) or private.is_org_reader(org,actor)))$t$),
  ('private.p06_report_retry_source(uuid,uuid,uuid,uuid,uuid)',
   $t$j.requester_account_id=account$t$,$t$j.requester_account_id=source.account_id$t$)
 ) v(target,anchor,replacement) loop
  source:=pg_get_functiondef(pair.target::regprocedure);
  if cardinality(string_to_array(source,pair.anchor))<>2 then raise exception 'Account access audit anchor drift: % %',pair.target,pair.anchor;end if;
  execute replace(source,pair.anchor,pair.replacement);
 end loop;
end$patch$;

revoke all on function private.account_sign_in_guard(),private.account_sign_in_device(text),private.account_sign_in_record(),private.access_end_record(),
 private.audit_account_access(uuid,uuid,uuid,uuid,timestamptz,timestamptz,uuid[]) from public,anon,authenticated;
grant execute on function private.audit_account_access(uuid,uuid,uuid,uuid,timestamptz,timestamptz,uuid[]) to service_role;

commit;
