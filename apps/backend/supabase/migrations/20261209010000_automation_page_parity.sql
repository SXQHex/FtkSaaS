-- XREQ-089: WF16 Automations tab parity. Manual run with bound preview,
-- versioned delete, segment-based triggers, reminder email action through the
-- existing P14 transport and explicit follow-up assignee. Applied migrations
-- stay immutable; every changed function is replaced here in full.
begin;

create table private.automation_deletions (
 automation_id uuid primary key references core.automations(id),
 org_id uuid not null references core.organizations(id),
 deleted_by_person_id uuid not null,
 deleted_at timestamptz not null default clock_timestamp(),
 foreign key(org_id,automation_id) references core.automations(org_id,id),
 foreign key(org_id,deleted_by_person_id) references core.people(org_id,id)
);

-- A run groups the jobs one start produced: a manual run, or one scheduled
-- discovery pass for one automation and execution center.
create table private.automation_job_runs (
 id uuid primary key,
 org_id uuid not null references core.organizations(id),
 automation_id uuid not null references core.automations(id),
 automation_version bigint not null check (automation_version>=1),
 center_id uuid not null,
 kind text not null check (kind in ('manual','scheduled')),
 initiator_person_id uuid,
 preview_fingerprint text check (preview_fingerprint ~ '^[a-f0-9]{64}$'),
 target_count integer not null check (target_count between 1 and 200),
 check ((kind='manual')=(initiator_person_id is not null and preview_fingerprint is not null)),
 created_at timestamptz not null default clock_timestamp(),
 foreign key(org_id,automation_id) references core.automations(org_id,id),
 foreign key(org_id,center_id) references core.centers(org_id,id),
 foreign key(org_id,initiator_person_id) references core.people(org_id,id)
);
create index automation_job_runs_history on private.automation_job_runs(org_id,automation_id,created_at,id);

alter table private.p05_jobs add column run_id uuid references private.automation_job_runs(id);
create index automation_job_run_members on private.p05_jobs(run_id) where run_id is not null;
create index automation_person_history on private.p05_jobs(org_id,automation_id,person_id) where automation_id is not null;

-- Segment-entry membership ledger. A baseline records the members present when
-- the automation was first evaluated; only later entries create work.
create table private.automation_segment_baselines (
 automation_id uuid not null references core.automations(id),
 center_id uuid not null,
 org_id uuid not null,
 segment_id uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key(automation_id,center_id),
 foreign key(org_id,center_id) references core.centers(org_id,id),
 foreign key(org_id,segment_id) references core.segments(org_id,id)
);
create table private.automation_segment_members (
 automation_id uuid not null,
 center_id uuid not null,
 person_id uuid not null,
 org_id uuid not null,
 entered_at timestamptz not null,
 active boolean not null,
 processed_at timestamptz,
 primary key(automation_id,center_id,person_id),
 foreign key(automation_id,center_id) references private.automation_segment_baselines(automation_id,center_id) on delete cascade,
 foreign key(org_id,person_id) references core.people(org_id,id)
);

create table private.automation_followup_assignments (
 activity_id uuid primary key,
 org_id uuid not null,
 assigned_person_id uuid not null,
 foreign key(org_id,activity_id) references core.crm_activities(org_id,id),
 foreign key(org_id,assigned_person_id) references core.people(org_id,id)
);

alter table private.automation_deletions enable row level security;
alter table private.automation_job_runs enable row level security;
alter table private.automation_segment_baselines enable row level security;
alter table private.automation_segment_members enable row level security;
alter table private.automation_followup_assignments enable row level security;
revoke all on private.automation_deletions,private.automation_job_runs,private.automation_segment_baselines,private.automation_segment_members,private.automation_followup_assignments from public,anon,authenticated;
grant select,insert,update,delete on private.automation_deletions,private.automation_job_runs,private.automation_segment_baselines,private.automation_segment_members,private.automation_followup_assignments to service_role;

create function private.automation_is_deleted(automation uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from private.automation_deletions d where d.automation_id=$1)
$$;

-- FD10 segment audience: active canonical people with a student or lead
-- relationship in the execution center who currently match the segment.
create function private.automation_segment_audience(org uuid,center uuid,segment uuid) returns table(person_id uuid,created_at timestamptz,display_name text) language sql stable security invoker set search_path='' as $$
 select p.id,p.created_at,p.display_name from core.people p
 where $3 is not null and p.org_id=$1 and p.state='active' and private.center_accessible($1,$2) and (
  exists(select 1 from core.center_relationships r where r.org_id=$1 and r.center_id=$2 and r.kind='student' and private.p07_same_person($1,r.person_id,p.id))
  or exists(select 1 from core.leads l where l.org_id=$1 and l.center_id=$2 and private.p07_same_person($1,l.person_id,p.id)))
 and private.p05_segment_matches($1,$2,p.id,$3)
$$;

-- Seven-day per-person guard shared by segment triggers and manual runs.
create function private.automation_recent_target(org uuid,automation uuid,person uuid) returns text language sql stable security invoker set search_path='' as $$
 select case
 when exists(select 1 from private.p05_jobs c join core.outbox_jobs j on j.org_id=c.org_id and j.id=c.job_id where c.org_id=$1 and c.automation_id=$2 and c.person_id=$3 and j.created_at>clock_timestamp()-interval '7 days' and j.state='failed') then 'retry_pending'
 when exists(select 1 from private.p05_jobs c join core.outbox_jobs j on j.org_id=c.org_id and j.id=c.job_id where c.org_id=$1 and c.automation_id=$2 and c.person_id=$3 and j.created_at>clock_timestamp()-interval '7 days' and j.state<>'cancelled') then 'recent_run'
 end
$$;

create function private.automation_assignee_allowed(org uuid,center uuid,person uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from core.people p where p.org_id=$1 and p.id=$3 and p.state='active')
 and (private.is_manager($1,$3,$2) or private.staff_grant($1,$3,$2,'crm.daily'))
$$;

-- Automation email copy comes only from published automation.* email
-- templates of the organization, else the platform catalog.
create function private.automation_email_template(org uuid,code text,languages text[]) returns private.content_templates language plpgsql stable security invoker set search_path='' as $$
declare t private.content_templates;
begin
 if code is null or code!~'^automation\.[a-z0-9_.-]{1,100}$' or coalesce(cardinality(languages),0)=0 then return t;end if;
 t:=private.content_pick('organization:'||org,code,'email',languages);
 if t.id is null then t:=private.content_pick('platform',code,'email',languages);end if;
 return t;
end$$;

create function private.automation_email_recipient_ok(org uuid,center uuid,person uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from core.notification_preferences p where p.org_id=$1 and p.person_id=$3 and p.channel='email' and p.purpose='reminder' and p.enabled)
 and private.transactional_email_recipient($1,$3,$2) is not null
$$;

-- Action readiness shared by save, preview and run. Null means ready.
create function private.automation_action_issue(org uuid,center uuid,action jsonb) returns text language plpgsql stable security invoker set search_path='' as $$
begin
 if action->>'kind'='send_reminder' and action->>'channel'='email' then
  if not private.reminder_email_ready(org) then return 'email_channel_unavailable';end if;
  if (private.automation_email_template(org,action->>'template_key',private.content_languages(org,null,'notification'))).id is null then return 'template_unavailable';end if;
 elsif action->>'kind'='create_followup' and action->>'assigned_to' is not null and center is not null then
  if not private.automation_assignee_allowed(org,center,(action->>'assigned_to')::uuid) then return 'assignee_unavailable';end if;
 end if;
 return null;
end$$;

create function private.automation_definition_validate(org uuid,config_center uuid,definition jsonb) returns void language plpgsql stable security invoker set search_path='' as $$
declare kind text:=definition#>>'{trigger,kind}';action jsonb:=definition->'action';cid uuid;
begin
 if kind in ('weekly','segment_entry') and (definition->>'segment_id' is null or definition->'trigger'?'offset_days' or definition->'trigger'?'recipient_person_ids') then perform private.fail('VALIDATION_FAILED');end if;
 if kind not in ('weekly','segment_entry') and not(definition->'trigger'?'offset_days') then perform private.fail('VALIDATION_FAILED');end if;
 if action?'title' and action->>'kind'<>'send_reminder' then perform private.fail('VALIDATION_FAILED');end if;
 if action?'assigned_to' and action->>'kind'<>'create_followup' then perform private.fail('VALIDATION_FAILED');end if;
 if action->>'channel'='email' then
  if action->>'kind'<>'send_reminder' or action?'title' then perform private.fail('VALIDATION_FAILED');end if;
  if (private.automation_email_template(org,action->>'template_key',private.content_languages(org,null,'notification'))).id is null then perform private.fail('NOT_FOUND');end if;
  -- A closed email channel may be stored only as a disabled automation.
  if coalesce((definition->>'enabled')::bool,true) and not private.reminder_email_ready(org) then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 elsif action->>'channel'<>'in_app' then perform private.fail('VALIDATION_FAILED');end if;
 if action->>'assigned_to' is not null then
  for cid in select value::uuid from jsonb_array_elements_text(definition->'execution_center_ids') loop
   if not private.automation_assignee_allowed(org,cid,(action->>'assigned_to')::uuid) then perform private.fail('FORBIDDEN');end if;
  end loop;
 end if;
end$$;

-- Live target check used by the worker and retry eligibility.
create function private.automation_target_current(org uuid,center uuid,a core.automations,person uuid,target uuid) returns boolean language plpgsql stable security invoker set search_path='' as $$
begin
 if a.trigger->>'kind' in ('weekly','segment_entry') then
  return person=target and exists(select 1 from private.automation_segment_audience(org,center,a.segment_id) z where z.person_id=person);
 end if;
 if a.trigger->>'kind' in ('pending_request','unclosed_attendance') then return false;end if;
 return private.p05_segment_matches(org,center,person,a.segment_id) and exists(select 1 from private.p05_automation_candidates(org,center,a.trigger) z where z.person_id=person and z.target_id=target);
exception when sqlstate 'P0001' then if sqlerrm in ('POLICY_NOT_CONFIGURED','FORBIDDEN','NOT_FOUND') then return false;end if;raise;
end$$;

create function private.automation_job_manual(c private.p05_jobs) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from private.automation_job_runs r where r.org_id=c.org_id and r.id=c.run_id and r.kind='manual')
$$;

create function private.automation_job_current(c private.p05_jobs,a core.automations) returns boolean language plpgsql stable security invoker set search_path='' as $$
begin
 if private.automation_job_manual(c) or a.trigger->>'kind' in ('weekly','segment_entry') then
  return split_part(c.event_key,':',1)=a.version::text and private.p07_automation_allowed(c.org_id,c.center_id,a.trigger,c.target_id) and private.automation_target_current(c.org_id,c.center_id,a,c.person_id,c.target_id);
 end if;
 return private.p07_automation_allowed(c.org_id,c.center_id,a.trigger,c.target_id) and exists(select 1 from private.p05_automation_candidates(c.org_id,c.center_id,a.trigger) z where z.person_id=c.person_id and z.target_id=c.target_id and private.work_alert_after_activation(a.id,c.org_id,a.trigger->>'kind',z.target_id) and a.version::text||':'||z.event_key=c.event_key) and private.p05_segment_matches(c.org_id,c.center_id,c.person_id,a.segment_id);
end$$;

-- Scheduled discovery for segment triggers. segment_entry keeps a membership
-- ledger; weekly works on the current audience. Both honor the 7-day guard.
create function private.automation_segment_candidates(org uuid,center uuid,a core.automations) returns table(person_id uuid,target_id uuid,event_key text) language plpgsql security invoker set search_path='' as $$
#variable_conflict use_column
declare b private.automation_segment_baselines;current_members uuid[];
begin
 if a.segment_id is null then return;end if;
 if a.trigger->>'kind'='weekly' then
  return query select z.person_id,z.person_id,'weekly:'||z.person_id::text||':'||to_char(clock_timestamp() at time zone 'UTC','YYYYMMDD')
   from private.automation_segment_audience(org,center,a.segment_id) z where private.automation_recent_target(org,a.id,z.person_id) is null;
  return;
 elsif a.trigger->>'kind'<>'segment_entry' then return;end if;
 select * into b from private.automation_segment_baselines where automation_id=a.id and center_id=center for update;
 if b.automation_id is null or b.segment_id is distinct from a.segment_id then
  delete from private.automation_segment_baselines where automation_id=a.id and center_id=center;
  insert into private.automation_segment_baselines(automation_id,center_id,org_id,segment_id) values(a.id,center,org,a.segment_id);
  insert into private.automation_segment_members(automation_id,center_id,person_id,org_id,entered_at,active,processed_at)
   select a.id,center,z.person_id,org,clock_timestamp(),true,clock_timestamp() from private.automation_segment_audience(org,center,a.segment_id) z;
  return;
 end if;
 current_members:=array(select z.person_id from private.automation_segment_audience(org,center,a.segment_id) z);
 update private.automation_segment_members m set active=false where m.automation_id=a.id and m.center_id=center and m.active and not (m.person_id=any(current_members));
 insert into private.automation_segment_members(automation_id,center_id,person_id,org_id,entered_at,active)
  select a.id,center,u,org,clock_timestamp(),true from unnest(current_members) u
  on conflict(automation_id,center_id,person_id) do update set active=true,entered_at=excluded.entered_at,processed_at=null where not private.automation_segment_members.active;
 update private.automation_segment_members m set processed_at=clock_timestamp() where m.automation_id=a.id and m.center_id=center and m.active and m.processed_at is null and private.automation_recent_target(org,a.id,m.person_id) is not null;
 return query select m.person_id,m.person_id,'segment_entry:'||m.person_id::text||':'||(extract(epoch from m.entered_at)*1000000)::bigint::text
  from private.automation_segment_members m where m.automation_id=a.id and m.center_id=center and m.active and m.processed_at is null;
end$$;

-- Manual run plan: every currently targeted person with a skip reason, or
-- null when the person is eligible now.
create function private.automation_run_plan(org uuid,a core.automations,center uuid) returns table(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text) language plpgsql stable security invoker set search_path='' as $$
begin
 if a.trigger->>'kind' in ('weekly','segment_entry') then
  return query select z.person_id,z.person_id,z.created_at,z.display_name,coalesce(private.automation_recent_target(org,a.id,z.person_id),
   case when a.action->>'channel'='email' and not private.automation_email_recipient_ok(org,center,z.person_id) then 'email_not_allowed' end,
   case when not private.p07_automation_allowed(org,center,a.trigger,z.person_id) then 'closure_restricted' end)
  from private.automation_segment_audience(org,center,a.segment_id) z;
 elsif a.trigger->>'kind' not in ('pending_request','unclosed_attendance') then
  return query select q.person_id,q.target_id,p.created_at,p.display_name,coalesce(private.automation_recent_target(org,a.id,q.person_id),
   case when a.action->>'channel'='email' and not private.automation_email_recipient_ok(org,center,q.person_id) then 'email_not_allowed' end,
   case when not private.p07_automation_allowed(org,center,a.trigger,q.target_id) then 'closure_restricted' end)
  from (select distinct on (z.person_id) z.person_id,z.target_id from private.p05_automation_candidates(org,center,a.trigger) z
   where private.p05_segment_matches(org,center,z.person_id,a.segment_id) order by z.person_id,z.target_id) q
  join core.people p on p.org_id=org and p.id=q.person_id and p.state='active';
 end if;
end$$;

create function private.automation_run_blocked(org uuid,a core.automations,x private.p05_configuration_scopes,center uuid) returns text language plpgsql stable security invoker set search_path='' as $$
begin
 if coalesce(private.access_mode(org) not in ('normal','grace'),true) then return 'billing_restricted';end if;
 if not center=any(coalesce(x.execution_center_ids,'{}')) or not private.center_accessible(org,center) then return 'center_unavailable';end if;
 if a.trigger->>'kind' in ('pending_request','unclosed_attendance') then return 'trigger_not_supported';end if;
 if a.trigger->>'kind' in ('weekly','segment_entry') and not exists(select 1 from core.segments s join private.p05_configuration_scopes y on y.entity_id=s.id where s.org_id=org and s.id=a.segment_id and s.state='active' and (y.center_id is null or y.center_id=center)) then return 'segment_unavailable';end if;
 return private.automation_action_issue(org,center,a.action);
end$$;

create function private.automation_run_fingerprint(a core.automations,center uuid,targets jsonb) returns text language sql immutable security invoker set search_path='' as $$
 select encode(extensions.digest(jsonb_build_object('automation',(a).id,'version',(a).version,'center',center,'targets',targets)::text,'sha256'),'hex')
$$;

-- Versioned definition gate shared by retry, run and delete.
create function private.automation_locked(r jsonb,org uuid) returns core.automations language plpgsql security invoker set search_path='' as $$
declare a core.automations;x private.p05_configuration_scopes;
begin
 perform private.require_feature(org,'F24');
 select * into a from core.automations where org_id=org and id=(r->>'automation_id')::uuid for update;
 select * into x from private.p05_configuration_scopes where org_id=org and entity_id=a.id;
 if a.id is null or x.entity_id is null or x.center_id is distinct from (r#>>'{scope,center_id}')::uuid or private.automation_is_deleted(a.id) then perform private.fail('NOT_FOUND');end if;
 if a.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 if coalesce(r->'definition','{}')||jsonb_build_object('segment_id',coalesce(r#>'{definition,segment_id}','null'::jsonb)) is distinct from
  jsonb_build_object('name',a.name,'trigger',a.trigger,'action',a.action,'segment_id',a.segment_id,'execution_center_ids',x.execution_center_ids,'enabled',x.enabled) then perform private.fail('VALIDATION_FAILED');end if;
 return a;
end$$;

-- Job rows stay worker-owned; this definer only attaches the already-created
-- pending outbox job to its recorded manual run.
create function private.automation_manual_job_insert(org uuid,run uuid,jid uuid,person uuid,target uuid) returns void language plpgsql security definer set search_path='' as $$
declare m private.automation_job_runs;
begin
 select * into m from private.automation_job_runs where org_id=org and id=run and kind='manual';
 if m.id is null or not exists(select 1 from core.outbox_jobs j where j.org_id=org and j.id=jid and j.kind='p05.automation' and j.state='pending' and j.attempts=0)
  or (select count(*) from private.p05_jobs c where c.org_id=org and c.run_id=run)>=m.target_count then perform private.fail('INTEGRITY_VIOLATION');end if;
 insert into private.p05_jobs(job_id,org_id,operation,target_id,center_id,person_id,automation_id,event_key,run_id) values(jid,org,'automation_run_v1',target,m.center_id,person,m.automation_id,m.automation_version::text||':manual:'||run::text,run);
end$$;

create function private.automation_run_now(r jsonb,org uuid,center uuid,actor uuid,ids uuid[]) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a core.automations;x private.p05_configuration_scopes;ec uuid:=(r#>>'{run_now,execution_center_id}')::uuid;targets jsonb;run uuid;idx int:=300;t record;jid uuid;
begin
 a:=private.automation_locked(r,org);select * into x from private.p05_configuration_scopes where org_id=org and entity_id=a.id;
 if ec is null or (center is not null and center<>ec) or (x.center_id is not null and x.center_id<>ec) then perform private.fail('VALIDATION_FAILED');end if;
 if not private.is_manager(org,actor,ec) then perform private.fail('FORBIDDEN');end if;
 if private.automation_run_blocked(org,a,x,ec) is not null then perform private.fail('INVALID_STATE_TRANSITION');end if;
 select coalesce(jsonb_agg(jsonb_build_array(p.person_id,p.target_id) order by p.person_id,p.target_id),'[]') into targets from private.automation_run_plan(org,a,ec) p where p.skip_reason is null;
 if jsonb_array_length(targets) not between 1 and 200 then perform private.fail('INVALID_STATE_TRANSITION');end if;
 if private.automation_run_fingerprint(a,ec,targets) is distinct from r#>>'{run_now,preview_fingerprint}' then perform private.fail('PREVIEW_STALE');end if;
 run:=private.new_id(ids,299);
 insert into private.automation_job_runs(id,org_id,automation_id,automation_version,center_id,kind,initiator_person_id,preview_fingerprint,target_count) values(run,org,a.id,a.version,ec,'manual',actor,r#>>'{run_now,preview_fingerprint}',jsonb_array_length(targets));
 for t in select (e->>0)::uuid person_id,(e->>1)::uuid target_id from jsonb_array_elements(targets) e loop
  jid:=private.new_id(ids,idx);idx:=idx+1;
  insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at) values(jid,org,'p05.automation','p05.automation:'||a.id::text||':'||a.version::text||':'||t.person_id::text||':manual:'||run::text,'pending',0,clock_timestamp());
  perform private.automation_manual_job_insert(org,run,jid,t.person_id,t.target_id);
 end loop;
 return jsonb_build_object('data',null,'primary_id',a.id,'subject','automations','version',a.version);
end$$;

create function private.automation_delete(r jsonb,org uuid,center uuid,actor uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a core.automations;ver bigint;
begin
 if (r->>'delete')::bool is distinct from true then perform private.fail('VALIDATION_FAILED');end if;
 a:=private.automation_locked(r,org);
 insert into private.automation_deletions(automation_id,org_id,deleted_by_person_id) values(a.id,org,actor);
 update core.automations set state='inactive',version=version+1 where org_id=org and id=a.id returning version into ver;
 update private.p05_configuration_scopes set enabled=false where entity_id=a.id;
 with open_jobs as materialized(
  select j.id from core.outbox_jobs j join private.p05_jobs c on c.org_id=j.org_id and c.job_id=j.id where c.org_id=org and c.automation_id=a.id and j.state in ('pending','retry_wait','running') for update of j
 ),cancelled as(update core.outbox_jobs j set state='cancelled',lease_until=null,version=j.version+1 from open_jobs o where j.id=o.id returning j.id)
 update private.p05_jobs c set safe_error_code='AUTOMATION_DELETED',lease_hash=null from cancelled x where c.job_id=x.id;
 delete from private.automation_segment_baselines where automation_id=a.id;
 return jsonb_build_object('data',null,'primary_id',a.id,'subject','automations','version',ver);
end$$;

create function private.automation_job_item(c private.p05_jobs,j core.outbox_jobs,a core.automations,x private.p05_configuration_scopes) returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',j.id,'version',j.version,'center_id',c.center_id,'person_id',c.person_id,'state',j.state,'attempts',j.attempts,
  'next_attempt_at',j.next_attempt_at,'safe_error_code',c.safe_error_code,'result_reference',coalesce(c.domain_result,c.result#>'{data,result_reference}'),
  'retry_available',j.state='failed' and private.automation_retry_eligible(c,a,x) and not exists(select 1 from core.automation_runs z where z.org_id=c.org_id and z.automation_id=a.id and z.person_id=c.person_id and z.event_key=c.event_key),
  'created_at',j.created_at,'automation_id',a.id,'automation_version',a.version,'automation_name',a.name,'configuration_creator_person_id',x.creator_person_id,
  'initiator_kind',case when r.kind='manual' then 'manual' else 'automation' end,'run_id',c.run_id,'initiator_person_id',r.initiator_person_id,
  'email_job',case when c.domain_result->>'type'='notifications' then private.transactional_email_status((c.domain_result->>'id')::uuid) end)
 from (values(1)) d(n) left join private.automation_job_runs r on r.org_id=c.org_id and r.id=c.run_id
$$;

-- Run-level result for the "last run" badge: one start (manual or one
-- scheduled pass) is partial when some of its per-person jobs did not succeed.
create function private.automation_run_summaries(org uuid,automation uuid,actor uuid) returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]') from (
  select r.id,r.created_at,jsonb_build_object('run_id',r.id,'initiator_kind',case when r.kind='manual' then 'manual' else 'automation' end,'initiator_person_id',r.initiator_person_id,
   'center_id',r.center_id,'automation_version',r.automation_version,'created_at',r.created_at,
   'state',case when s.in_progress>0 then 'in_progress' when s.succeeded=s.total then 'succeeded' when s.cancelled=s.total then 'cancelled' when s.succeeded>0 then 'partial' else 'failed' end,
   'job_count',s.total,'succeeded_count',s.succeeded,'failed_count',s.failed,'cancelled_count',s.cancelled,'in_progress_count',s.in_progress,'retry_available_count',s.retry,
   'email_accepted_count',s.accepted,'email_delivered_count',s.delivered) item
  from private.automation_job_runs r cross join lateral (
   select count(*) total,count(*) filter (where z.i->>'state'='succeeded') succeeded,count(*) filter (where z.i->>'state'='failed') failed,
    count(*) filter (where z.i->>'state'='cancelled') cancelled,count(*) filter (where z.i->>'state' in ('pending','running','retry_wait')) in_progress,
    count(*) filter (where (z.i->>'retry_available')::boolean) retry,count(*) filter (where z.i#>>'{email_job,state}'='succeeded') accepted,
    count(*) filter (where z.i#>>'{email_job,email_delivery,state}'='delivered') delivered
   from (select private.automation_job_item(c,j,a,x) i from private.p05_jobs c join core.outbox_jobs j on j.org_id=c.org_id and j.id=c.job_id
    join core.automations a on a.org_id=c.org_id and a.id=c.automation_id join private.p05_configuration_scopes x on x.org_id=a.org_id and x.entity_id=a.id
    where c.org_id=r.org_id and c.run_id=r.id) z) s
  where r.org_id=$1 and r.automation_id=$2 and s.total>0 and private.is_manager($1,$3,r.center_id) order by r.created_at desc,r.id desc limit 10) q
$$;

revoke all on function private.automation_is_deleted(uuid),private.automation_segment_audience(uuid,uuid,uuid),private.automation_recent_target(uuid,uuid,uuid),private.automation_assignee_allowed(uuid,uuid,uuid),
 private.automation_email_template(uuid,text,text[]),private.automation_email_recipient_ok(uuid,uuid,uuid),private.automation_action_issue(uuid,uuid,jsonb),private.automation_definition_validate(uuid,uuid,jsonb),
 private.automation_target_current(uuid,uuid,core.automations,uuid,uuid),private.automation_job_current(private.p05_jobs,core.automations),private.automation_segment_candidates(uuid,uuid,core.automations),
 private.automation_run_plan(uuid,core.automations,uuid),private.automation_run_blocked(uuid,core.automations,private.p05_configuration_scopes,uuid),private.automation_run_fingerprint(core.automations,uuid,jsonb),
 private.automation_locked(jsonb,uuid),private.automation_run_now(jsonb,uuid,uuid,uuid,uuid[]),private.automation_delete(jsonb,uuid,uuid,uuid),
 private.automation_job_item(private.p05_jobs,core.outbox_jobs,core.automations,private.p05_configuration_scopes),private.automation_run_summaries(uuid,uuid,uuid),private.automation_job_manual(private.p05_jobs),private.automation_manual_job_insert(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.automation_is_deleted(uuid),private.automation_segment_audience(uuid,uuid,uuid),private.automation_recent_target(uuid,uuid,uuid),private.automation_assignee_allowed(uuid,uuid,uuid),
 private.automation_email_template(uuid,text,text[]),private.automation_email_recipient_ok(uuid,uuid,uuid),private.automation_action_issue(uuid,uuid,jsonb),private.automation_definition_validate(uuid,uuid,jsonb),
 private.automation_target_current(uuid,uuid,core.automations,uuid,uuid),private.automation_job_current(private.p05_jobs,core.automations),private.automation_segment_candidates(uuid,uuid,core.automations),
 private.automation_run_plan(uuid,core.automations,uuid),private.automation_run_blocked(uuid,core.automations,private.p05_configuration_scopes,uuid),private.automation_run_fingerprint(core.automations,uuid,jsonb),
 private.automation_locked(jsonb,uuid),private.automation_run_now(jsonb,uuid,uuid,uuid,uuid[]),private.automation_delete(jsonb,uuid,uuid,uuid),
 private.automation_job_item(private.p05_jobs,core.outbox_jobs,core.automations,private.p05_configuration_scopes),private.automation_run_summaries(uuid,uuid,uuid),private.automation_job_manual(private.p05_jobs),private.automation_manual_job_insert(uuid,uuid,uuid,uuid,uuid) to service_role;

CREATE OR REPLACE FUNCTION private.p05_jobs_claim(org uuid, ids uuid[], lim integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare run uuid;claim_at timestamptz;j core.outbox_jobs;item record;jid uuid;idx int:=1;tok text;out_data jsonb:='[]';cfg record;candidate record;c uuid;fingerprint text;
begin
 perform private.p05_worker_scope(org);
 if lim<1 or lim>50 then perform private.fail('VALIDATION_FAILED');end if;
 perform 1 from core.organizations where id=org for share;
 perform private.lock_worker_binding(org,'p05');
 if private.access_mode(org) not in ('normal','grace') then return '[]';end if;
 perform private.require_feature(org,'F26');

 -- One transaction discovers new work. Concurrent claims can consume already prepared jobs.
 if pg_try_advisory_xact_lock(hashtextextended('p05.discovery.'||org::text,0)) then
 perform private.reminder_jobs_seed(org,ids[301:500]);
 for cfg in select a.*,x.execution_center_ids,x.creator_person_id from core.automations a join private.p05_configuration_scopes x on x.entity_id=a.id join core.saas_subscriptions s on s.org_id=a.org_id join core.saas_plan_versions p on p.id=s.plan_version_id where a.org_id=org and a.state='active' and x.enabled and p.name in ('pro','business') and 'F24'=any(p.features) order by a.created_at,a.id loop
  exit when idx>200;
  foreach c in array cfg.execution_center_ids loop
   exit when idx>200;
   if not private.center_accessible(org,c) or not private.is_manager(org,cfg.creator_person_id,c) then continue;end if;
   begin
   run:=null;
   for candidate in select z.* from (select * from private.p05_automation_candidates(org,c,cfg.trigger) where cfg.trigger->>'kind' not in ('weekly','segment_entry') union all select * from private.automation_segment_candidates(org,c,(select a from core.automations a where a.id=cfg.id))) z where private.work_alert_after_activation(cfg.id,org,cfg.trigger->>'kind',z.target_id) and private.p07_automation_allowed(org,c,cfg.trigger,z.target_id) and not exists(select 1 from core.outbox_jobs j where j.org_id=org and j.kind='p05.automation' and j.dedupe_key='p05.automation:'||cfg.id::text||':'||cfg.version::text||':'||z.person_id::text||':'||z.event_key) and private.p05_segment_matches(org,c,z.person_id,cfg.segment_id) order by person_id,target_id limit 100 loop
    exit when idx>200;
    fingerprint:='p05.automation:'||cfg.id::text||':'||cfg.version::text||':'||candidate.person_id::text||':'||candidate.event_key;
    jid:=private.new_id(ids,idx);idx:=idx+1;
    insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at) values(jid,org,'p05.automation',fingerprint,'pending',0,clock_timestamp()) on conflict do nothing;
    if found then
     -- One scheduled pass per automation and center forms one run.
     if run is null then run:=private.new_id(ids,idx);idx:=idx+1;insert into private.automation_job_runs(id,org_id,automation_id,automation_version,center_id,kind,target_count) values(run,org,cfg.id,cfg.version,c,'scheduled',1);
     else update private.automation_job_runs set target_count=target_count+1 where id=run;end if;
     insert into private.p05_jobs(job_id,org_id,operation,target_id,center_id,person_id,automation_id,event_key,run_id) values(jid,org,'automation_run_v1',candidate.target_id,c,candidate.person_id,cfg.id,cfg.version::text||':'||candidate.event_key,run);
    end if;
    if cfg.trigger->>'kind'='segment_entry' then update private.automation_segment_members set processed_at=clock_timestamp() where automation_id=cfg.id and center_id=c and person_id=candidate.person_id;end if;
   end loop;
   exception when SQLSTATE 'P0001' then if SQLERRM not in ('POLICY_NOT_CONFIGURED','FORBIDDEN','PLAN_FEATURE_UNAVAILABLE','NOT_FOUND') then raise;end if;end;
  end loop;
 end loop;
 end if;
 claim_at:=clock_timestamp();
 with expired as materialized (
  select j.id from core.outbox_jobs j join private.p05_jobs c on c.org_id=j.org_id and c.job_id=j.id
  where j.org_id=org and j.state='running' and j.lease_until<=claim_at and j.attempts>=3
  order by j.id for update of j skip locked
 ), failed as (
  update core.outbox_jobs j set state='failed',lease_until=null,version=j.version+1 from expired x where j.id=x.id returning j.id
 ) update private.p05_jobs c set safe_error_code=coalesce(c.safe_error_code,'TEMPORARY_FAILURE') from failed f where c.org_id=org and c.job_id=f.id;

 for j in select j.* from core.outbox_jobs j where j.org_id=org and exists(select 1 from private.p05_jobs c where c.org_id=j.org_id and c.job_id=j.id offset 0) and j.attempts<3
   and ((j.state in ('pending','retry_wait') and coalesce(j.next_attempt_at,'-infinity'::timestamptz)<=claim_at)
    or (j.state='running' and j.lease_until<=claim_at))
   order by j.created_at,j.id limit lim for update of j skip locked loop
  tok:=encode(extensions.gen_random_bytes(32),'hex');update private.p05_jobs set lease_hash=encode(extensions.digest(tok,'sha256'),'hex'),operation_key=private.new_id(ids,idx),payload_hash=null,result=null where job_id=j.id;idx:=idx+1;
  update core.outbox_jobs set state='running',attempts=attempts+1,lease_until=clock_timestamp()+interval '60 seconds',version=version+1 where id=j.id;
  select operation into fingerprint from private.p05_jobs where job_id=j.id;
  out_data:=out_data||jsonb_build_array(jsonb_build_object('operation',fingerprint,'request',jsonb_build_object('client_api_version',1,'request_id',private.new_id(ids,idx),'org_id',org,'operation_key',(select operation_key from private.p05_jobs where job_id=j.id),'job_id',j.id,'lease_token',tok)));idx:=idx+1;
 end loop;
 return out_data;
end$function$;

CREATE OR REPLACE FUNCTION private.p05_worker_execute(op text, r jsonb, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare org uuid:=(r->>'org_id')::uuid;j core.outbox_jobs;c private.p05_jobs;a core.automations;x private.p05_configuration_scopes;res core.reservations;sal core.sales;policy core.policy_versions;run_id uuid:=private.new_id(ids,2);nid uuid:=private.new_id(ids,20);out_data jsonb;code text;did uuid;subject text:='outbox_jobs';l core.leads;allowed boolean:=true;m private.automation_job_runs;t private.content_templates;reminder jsonb;
begin
 perform private.p05_worker_scope(org);if op='outbox_deliver_v1' then
  perform 1 from core.organizations where id=org for share;
 else perform 1 from core.organizations where id=org for update;end if;
 perform private.lock_worker_binding(org,'p05');
 select * into j from core.outbox_jobs where org_id=org and id=(r->>'job_id')::uuid for update;
 select * into c from private.p05_jobs where job_id=j.id and org_id=org;
 if c.job_id is null or c.operation<>op or c.operation_key is distinct from (r->>'operation_key')::uuid or c.lease_hash is distinct from encode(extensions.digest(r->>'lease_token','sha256'),'hex') or r->>'center_id' is not null then perform private.fail('FORBIDDEN');end if;
 if c.payload_hash is not null and c.payload_hash<>encode(extensions.digest((r-'request_id')::text,'sha256'),'hex') then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
 if j.state<>'succeeded' and (j.state<>'running' or j.lease_until<=clock_timestamp()) then perform private.fail('OPERATION_IN_PROGRESS');end if;
 begin
 if private.access_mode(org) not in ('normal','grace') then perform private.fail('SERVICE_UNAVAILABLE');end if;
 perform private.require_feature(org,'F26');
 if c.center_id is not null and not private.center_accessible(org,c.center_id) then perform private.fail('NOT_FOUND');end if;
 if op='automation_run_v1' then
  perform private.require_feature(org,'F24');select * into a from core.automations where org_id=org and id=c.automation_id;select * into x from private.p05_configuration_scopes where entity_id=a.id and org_id=org;
  if a.id is null or x.entity_id is null or not exists(select 1 from core.saas_subscriptions s join core.saas_plan_versions p on p.id=s.plan_version_id where s.org_id=org and p.name in ('pro','business')) or a.state<>'active' or private.automation_is_deleted(a.id) or not(c.center_id=any(x.execution_center_ids)) then perform private.fail('FORBIDDEN');end if;
  select * into m from private.automation_job_runs where org_id=org and id=c.run_id;
  if m.kind is distinct from 'manual' then
   if not x.enabled or not private.is_manager(org,x.creator_person_id,c.center_id) then perform private.fail('FORBIDDEN');end if;
  else
   -- Manual runs work while switched off; the initiator's live authority replaces the schedule gate.
   if m.automation_id<>a.id or m.center_id<>c.center_id or not private.is_manager(org,m.initiator_person_id,c.center_id) then perform private.fail('FORBIDDEN');end if;
  end if;
 elsif op='reminder_schedule_v1' then
  perform private.require_feature(org,'F27');
  if not exists(select 1 from core.saas_subscriptions s join core.saas_plan_versions p on p.id=s.plan_version_id where s.org_id=org and p.name in ('pro','business')) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 end if;
 if j.state='succeeded' and c.result is not null then return c.result;end if;

  if op='outbox_deliver_v1' then
   if j.kind<>'in_app' or j.notification_id is null or not exists(select 1 from core.notifications where org_id=org and id=j.notification_id and recipient_person_id=c.person_id) then perform private.fail('NOT_FOUND');end if;
   did:=j.notification_id;subject:='notifications';
  elsif op='reminder_schedule_v1' then
   reminder:=private.reminder_context(org,c.center_id,c.person_id,c.event_key,c.target_id);
   allowed:=reminder is not null and (c.reminder_source_version is null or reminder->>'source_version'=c.reminder_source_version);
   if allowed and (reminder->>'due_at')::timestamptz>clock_timestamp() then
    update core.outbox_jobs set state='pending',attempts=greatest(attempts-1,0),lease_until=null,next_attempt_at=(reminder->>'due_at')::timestamptz,version=version+1 where id=j.id;
    return jsonb_build_object('ok',true,'data',jsonb_build_object('job_id',j.id,'state','pending'),'trace_id',private.new_id(ids,1));
   end if;
   if allowed then
    insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload) values(nid,org,c.person_id,'reminder',c.target_id,jsonb_build_object('template_key','p05.'||c.event_key,'reminder_center_id',c.center_id,'reminder_source_version',reminder->>'source_version','subject',jsonb_build_object('type',reminder->>'subject_type','id',c.target_id)));
    did:=nid;subject:='notifications';
   else did:=j.id;subject:='outbox_jobs';end if;
  elsif op='automation_run_v1' then
   allowed:=private.automation_job_current(c,a);
   if allowed and a.action->>'kind'='send_reminder' and a.action->>'channel'='email' then allowed:=private.automation_email_recipient_ok(org,c.center_id,c.person_id);end if;
   if allowed then
    insert into core.automation_runs(id,org_id,automation_id,person_id,event_key,state) values(run_id,org,a.id,c.person_id,c.event_key,'running');
    if a.action->>'kind'='send_reminder' and a.action->>'channel'='email' then
     perform private.require_feature(org,'F27');
     if not private.reminder_email_ready(org) then perform private.fail('SERVICE_UNAVAILABLE');end if;
     t:=private.automation_email_template(org,a.action->>'template_key',private.content_languages(org,c.person_id,'notification'));
     if t.id is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
     -- The P14 enqueue trigger turns this record into the reminder-purpose email job.
     insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload) values(nid,org,c.person_id,'automation_email',c.person_id,jsonb_build_object('template_key',a.action->>'template_key','subject',jsonb_build_object('type','people','id',c.person_id),'reminder_center_id',c.center_id,'automation_id',a.id,'automation_version',a.version));
    elsif a.action->>'kind'='send_reminder' then
     perform private.require_feature(org,'F27');
     if a.action->>'channel'<>'in_app' then perform private.fail('SERVICE_UNAVAILABLE');end if;
     if private.p05_optional_allowed(org,c.person_id,'reminder') then insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload) values(nid,org,c.person_id,'reminder',case when a.trigger->>'kind' in ('pending_request','unclosed_attendance') then c.target_id else c.person_id end,jsonb_build_object('template_key',a.action->>'template_key','subject',jsonb_build_object('type',case a.trigger->>'kind' when 'pending_request' then 'lesson_requests' when 'unclosed_attendance' then 'sessions' else 'people' end,'id',case when a.trigger->>'kind' in ('pending_request','unclosed_attendance') then c.target_id else c.person_id end)));end if;
    elsif a.action->>'kind'='create_followup' then
     if a.action->>'assigned_to' is not null and not private.automation_assignee_allowed(org,c.center_id,(a.action->>'assigned_to')::uuid) then perform private.fail('FORBIDDEN');end if;
     select * into l from core.leads where org_id=org and center_id=c.center_id and person_id=c.person_id and state='open' order by created_at,id limit 1;
     insert into core.crm_activities(id,org_id,center_id,lead_id,person_id,kind,due_at,note) values(nid,org,c.center_id,l.id,c.person_id,'followup',clock_timestamp(),a.action->>'template_key');
     insert into private.p05_automation_activities values(nid,a.id,run_id);
     if a.action->>'assigned_to' is not null then insert into private.automation_followup_assignments(activity_id,org_id,assigned_person_id) values(nid,org,(a.action->>'assigned_to')::uuid);end if;
    else perform private.fail('VALIDATION_FAILED');end if;
    update private.p05_jobs set domain_result=case when a.action->>'kind'='create_followup' then jsonb_build_object('type','crm_activities','id',nid) when exists(select 1 from core.notifications n where n.org_id=org and n.id=nid) then jsonb_build_object('type','notifications','id',nid) end where job_id=j.id;
    update core.automation_runs set state='succeeded',version=version+1 where id=run_id;did:=run_id;subject:='automation_runs';
   else did:=j.id;subject:='outbox_jobs';end if;
  else perform private.fail('FORBIDDEN');end if;
  out_data:=jsonb_build_object('ok',true,'data',jsonb_build_object('job_id',j.id,'state','succeeded','result_reference',jsonb_build_object('type',subject,'id',did)),'trace_id',private.new_id(ids,1));
  insert into core.operation_receipts(id,org_id,actor_fingerprint,operation,key_hash,payload_hash,state,result,result_expires_at,business_reference) values(private.new_id(ids,3),org,'worker:p05:'||session_user,op,encode(extensions.digest(r->>'operation_key','sha256'),'hex'),encode(extensions.digest((r-'request_id')::text,'sha256'),'hex'),'succeeded',out_data,clock_timestamp()+interval '30 days',did);
  insert into core.audit_events(id,org_id,action,subject_table,subject_id,operation_id,diff) values(private.new_id(ids,4),org,op,subject,did,private.new_id(ids,3),jsonb_build_object('worker_role',session_user,'job_id',j.id,'center_id',c.center_id,'creator_person_id',x.creator_person_id));
  update core.outbox_jobs set state='succeeded',lease_until=null,version=version+1 where id=j.id;
  update private.p05_jobs set safe_error_code=null,result=out_data,payload_hash=encode(extensions.digest((r-'request_id')::text,'sha256'),'hex') where job_id=j.id;
  set constraints all immediate;set constraints all deferred;return out_data;
 exception when others then if j.state='succeeded' then raise;end if;code:=case when SQLSTATE='P0001' and SQLERRM in ('FORBIDDEN','NOT_FOUND','VALIDATION_FAILED','PLAN_FEATURE_UNAVAILABLE','PLAN_LIMIT_REACHED','POLICY_NOT_CONFIGURED','SERVICE_UNAVAILABLE','BILLING_OPERATION_RESTRICTED','INVALID_STATE_TRANSITION','SUBSCRIPTION_NOT_STARTED') then SQLERRM else 'INTEGRITY_VIOLATION' end;end;
 update private.p05_jobs set safe_error_code=code where job_id=j.id;
 update core.outbox_jobs set state=case when attempts>=3 then 'failed' else 'retry_wait' end,lease_until=null,next_attempt_at=clock_timestamp()+interval '5 seconds',version=version+1 where id=j.id;
 return jsonb_build_object('ok',false,'error',jsonb_build_object('code',code,'retryable',j.attempts<3,'trace_id',private.new_id(ids,1)));
end$function$;

CREATE OR REPLACE FUNCTION private.p05_notifications(op text, r jsonb, org uuid, center uuid, actor uuid, operation uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare pid uuid:=private.new_id(ids,2);ver bigint:=1;data jsonb;subject text;c uuid;definition jsonb;row_data record;existing private.p05_configuration_scopes;cid uuid;segment uuid;condition jsonb;
begin
 if op='notifications_list_v1' then data:=private.p05_notification_page(r,org,actor);subject:='notifications';
 elsif op='notification_mark_read_v1' then
  update core.notifications set read_at=coalesce(read_at,clock_timestamp()),version=version+1 where org_id=org and id=(r->>'notification_id')::uuid and recipient_person_id=actor and version=(r->>'expected_version')::bigint returning id,version into pid,ver;
  if not found then perform private.fail('VERSION_CONFLICT');end if;subject:='notifications';
 elsif op='notification_preferences_set_v1' then
  perform private.notification_channel_guard(r);
  -- Transactional in-app notices are mandatory. Optional messages default off.
  if r->>'channel'='in_app' and r->>'purpose'='transactional' and not(r->>'enabled')::bool then perform private.fail('FORBIDDEN');end if;
  insert into core.notification_preferences(id,org_id,person_id,channel,purpose,enabled) values(pid,org,actor,r->>'channel',r->>'purpose',r->>'channel'='in_app' and r->>'purpose'='transactional') on conflict do nothing;
  update core.notification_preferences set enabled=(r->>'enabled')::bool,version=version+1 where org_id=org and person_id=actor and channel=r->>'channel' and purpose=r->>'purpose' and version=(r->>'expected_version')::bigint returning id,version into pid,ver;
  if not found then perform private.fail('VERSION_CONFLICT');end if;subject:='notification_preferences';
 elsif op in ('segment_save_v1','automation_save_v1') then
  c:=private.p05_configuration(org,center,actor,r->'scope');definition:=r->'definition';
  if op='automation_save_v1' and r?'retry_job' then return private.automation_retry(r,org,center,actor);end if;
  if op='automation_save_v1' and r?'run_now' then return private.automation_run_now(r,org,center,actor,ids);end if;
  if op='automation_save_v1' and r?'delete' then return private.automation_delete(r,org,center,actor);end if;

  subject:=case when op='segment_save_v1' then 'segments' else 'automations' end;pid:=coalesce((r->>(case when op='segment_save_v1' then 'segment_id' else 'automation_id' end))::uuid,pid);
  select * into existing from private.p05_configuration_scopes where entity_id=pid and org_id=org;
  if existing.entity_id is null then
   if r->>'expected_version' is not null or r->>(case when op='segment_save_v1' then 'segment_id' else 'automation_id' end) is not null then perform private.fail('VERSION_CONFLICT');end if;
  elsif existing.center_id is distinct from c or (op='automation_save_v1' and private.automation_is_deleted(pid)) then perform private.fail('NOT_FOUND');
  elsif r->>'expected_version' is null then perform private.fail('VERSION_CONFLICT');end if;
  if op='segment_save_v1' then
   if coalesce(jsonb_array_length(definition->'all'),0)+coalesce(jsonb_array_length(definition->'any'),0)=0 then perform private.fail('VALIDATION_FAILED');end if;
   for condition in select value from jsonb_array_elements(coalesce(definition->'all','[]')||coalesce(definition->'any','[]')) loop
    if condition->>'operator'<>'is_null' and not(condition?'value') then perform private.fail('VALIDATION_FAILED');end if;
   end loop;
   if existing.entity_id is null then insert into core.segments(id,org_id,name,definition,state) values(pid,org,r->>'name',definition,'active');
   else update core.segments set name=r->>'name',definition=r->'definition',version=version+1 where org_id=org and id=pid and version=(r->>'expected_version')::bigint returning version into ver;if not found then perform private.fail('VERSION_CONFLICT');end if;end if;
  else
   perform private.work_alert_validate(org,definition);
   perform private.automation_definition_validate(org,c,definition);
   if coalesce(jsonb_array_length(definition->'execution_center_ids'),0)=0 then perform private.fail('VALIDATION_FAILED');end if;
   for cid in select value::text::uuid from jsonb_array_elements_text(definition->'execution_center_ids') loop
    perform private.assert_center(org,cid);if c is not null and c<>cid then perform private.fail('FORBIDDEN');end if;
   end loop;
   segment:=(definition->>'segment_id')::uuid;
   if segment is not null and not exists(select 1 from core.segments s join private.p05_configuration_scopes x on x.entity_id=s.id where s.org_id=org and s.id=segment and s.state='active' and (x.center_id is null or (c is not null and x.center_id=c))) then perform private.fail('NOT_FOUND');end if;
   if existing.entity_id is null then insert into core.automations(id,org_id,name,trigger,segment_id,action,state) values(pid,org,definition->>'name',definition->'trigger',segment,definition->'action','active');
   else
    -- A trigger, segment or re-enable change starts a new entry baseline: no blind catch-up.
    if exists(select 1 from core.automations a where a.org_id=org and a.id=pid and (a.trigger->>'kind' is distinct from definition#>>'{trigger,kind}' or a.segment_id is distinct from segment)) or (not existing.enabled and coalesce((definition->>'enabled')::bool,true)) then delete from private.automation_segment_baselines where automation_id=pid;end if;
    update core.automations set name=definition->>'name',trigger=definition->'trigger',segment_id=segment,action=definition->'action',version=version+1 where org_id=org and id=pid and version=(r->>'expected_version')::bigint returning version into ver;if not found then perform private.fail('VERSION_CONFLICT');end if;end if;
  end if;
  insert into private.p05_configuration_scopes(entity_id,org_id,center_id,creator_person_id,execution_center_ids,enabled) values(pid,org,c,actor,case when op='automation_save_v1' then array(select jsonb_array_elements_text(definition->'execution_center_ids')::uuid) end,coalesce((definition->>'enabled')::bool,true))
  on conflict(entity_id) do update set execution_center_ids=excluded.execution_center_ids,enabled=excluded.enabled,creator_person_id=excluded.creator_person_id;
 else perform private.fail('NOT_FOUND');end if;
 return jsonb_build_object('data',data,'primary_id',pid,'subject',subject,'version',ver);
end$function$;

CREATE OR REPLACE FUNCTION private.automation_retry(r jsonb, org uuid, center uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare a core.automations;x private.p05_configuration_scopes;c private.p05_jobs;j core.outbox_jobs;definition jsonb;
begin
 perform private.require_feature(org,'F24');
 select * into a from core.automations where org_id=org and id=(r->>'automation_id')::uuid for update;
 select * into x from private.p05_configuration_scopes where org_id=org and entity_id=a.id;
 if a.id is null or x.entity_id is null or x.center_id is distinct from (r#>>'{scope,center_id}')::uuid or private.automation_is_deleted(a.id) then perform private.fail('NOT_FOUND');end if;
 if a.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 if a.state<>'active' then perform private.fail('INVALID_STATE_TRANSITION');end if;
 definition:=jsonb_build_object('name',a.name,'trigger',a.trigger,'action',a.action,'segment_id',a.segment_id,'execution_center_ids',x.execution_center_ids,'enabled',x.enabled);
 if coalesce(r->'definition','{}')||jsonb_build_object('segment_id',coalesce(r#>'{definition,segment_id}','null'::jsonb)) is distinct from definition then perform private.fail('VALIDATION_FAILED');end if;
 select * into c from private.p05_jobs where org_id=org and automation_id=a.id and job_id=(r#>>'{retry_job,id}')::uuid;
 if c.job_id is null or (center is not null and c.center_id<>center) or not private.is_manager(org,actor,c.center_id) then perform private.fail('NOT_FOUND');end if;
 if not private.automation_job_manual(c) and not x.enabled then perform private.fail('INVALID_STATE_TRANSITION');end if;
 select * into j from core.outbox_jobs where org_id=org and id=c.job_id for update;
 if j.version is distinct from (r#>>'{retry_job,version}')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 if j.state<>'failed' or split_part(c.event_key,':',1)<>a.version::text or exists(select 1 from core.automation_runs z where z.org_id=org and z.automation_id=a.id and z.person_id=c.person_id and z.event_key=c.event_key) then perform private.fail('INVALID_STATE_TRANSITION');end if;
 if not private.automation_retry_eligible(c,a,x) then perform private.fail('INVALID_STATE_TRANSITION');end if;
 update core.outbox_jobs set state='pending',attempts=0,lease_until=null,next_attempt_at=clock_timestamp(),version=version+1 where id=j.id;
 -- Invalidate every old lease before the next claim; successful domain effects
 -- are never retried, even with a new operation key.
 update private.p05_jobs set lease_hash=null,operation_key=null,payload_hash=null,result=null,domain_result=null,safe_error_code=null where job_id=j.id;
 return jsonb_build_object('data',null,'primary_id',a.id,'subject','automations','version',a.version);
end$function$;

CREATE OR REPLACE FUNCTION private.automation_retry_eligible(c private.p05_jobs, a core.automations, x private.p05_configuration_scopes)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 if not coalesce(a.state='active' and not private.automation_is_deleted(a.id) and private.current_plan_name(c.org_id) in ('pro','business') and private.access_mode(c.org_id) in ('normal','grace') and c.center_id=any(x.execution_center_ids) and private.center_accessible(c.org_id,c.center_id) and case when not private.automation_job_manual(c) then x.enabled and private.is_manager(c.org_id,x.creator_person_id,c.center_id) else exists(select 1 from private.automation_job_runs m where m.org_id=c.org_id and m.id=c.run_id and private.is_manager(c.org_id,m.initiator_person_id,c.center_id)) end and split_part(c.event_key,':',1)=a.version::text,false) then return false;end if;
 perform private.require_feature(c.org_id,'F24');
 return private.automation_job_current(c,a);
exception when sqlstate 'P0001' then if sqlerrm in ('PLAN_FEATURE_UNAVAILABLE','POLICY_NOT_CONFIGURED','NOT_FOUND','FORBIDDEN','SUBSCRIPTION_NOT_STARTED') then return false;end if;raise;
end$function$;

CREATE OR REPLACE FUNCTION private.automation_recent_jobs(org uuid, automation uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(jsonb_agg(private.automation_job_item(q.c,q.j,q.a,q.x) order by q.created_at desc,q.id desc),'[]') from (
 select j.created_at,j.id,c,j,a,x
 from private.p05_jobs c join core.outbox_jobs j on j.id=c.job_id join core.automations a on a.org_id=c.org_id and a.id=c.automation_id join private.p05_configuration_scopes x on x.entity_id=a.id
 where c.org_id=$1 and c.automation_id=$2 and private.is_manager($1,$3,c.center_id) order by j.created_at desc,j.id desc limit 20
 ) q
$function$;

CREATE OR REPLACE FUNCTION private.automation_insight_jobs(org uuid, config_center uuid, actor uuid, automation uuid, lo timestamp with time zone, hi timestamp with time zone, stamp timestamp with time zone)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, state text, item jsonb, result_ref jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select j.id,j.created_at,j.state,
 private.automation_job_item(c,j,a,x),
 coalesce(c.domain_result,c.result#>'{data,result_reference}')
 from private.p05_jobs c join core.outbox_jobs j on j.org_id=c.org_id and j.id=c.job_id
 join core.automations a on a.org_id=c.org_id and a.id=c.automation_id
 join private.p05_configuration_scopes x on x.org_id=c.org_id and x.entity_id=a.id
 where c.org_id=org and x.center_id is not distinct from config_center and (automation is null or a.id=automation)
  and private.center_accessible(org,c.center_id) and private.is_manager(org,actor,c.center_id) and j.created_at<=stamp
  and (lo is null or j.created_at>=lo) and (hi is null or j.created_at<hi)
$function$;

CREATE OR REPLACE FUNCTION private.p05_management(r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare op text:=r->>'operation';k jsonb:=r#>'{selector,key}';items jsonb;lim int:=coalesce((r#>>'{page,limit}')::int,50);cur jsonb;at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();token text;h text:=md5(jsonb_build_object('actor',actor,'request',r-'request_id'-'page')::text);
begin
 if r#>>'{selector,operation}' is distinct from op or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' or lim<1 or lim>200 then perform private.fail('VALIDATION_FAILED');end if;
 perform private.p05_access(op,r||k,org,center,actor,account);
 if r#>>'{page,cursor}' is not null then
  begin cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'UTF8')::jsonb;at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if cur->>'scope' is distinct from h or at is null or last_id is null or asof is null or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 with rows as(
 select f.id,f.created_at,f.version,f.state,'files'::text subject,jsonb_build_object('name',p.name,'mime',f.mime,'bytes',f.size_bytes) vals from core.files f join private.p05_files p on p.file_id=f.id where op='document_upload_prepare_v1' and f.org_id=org and f.center_id is not distinct from center and p.account_id=account
 union all select v.id,v.created_at,v.version,'published','document_versions',jsonb_build_object('document_id',v.document_id,'file_id',v.file_id,'version_label',v.version_label,'requirements',coalesce((select jsonb_agg(jsonb_build_object('gate',q.operation,'scope',q.scope,'renewed_acceptance',q.renewed_acceptance) order by q.id) from core.document_requirements q where q.org_id=org and q.document_version_id=v.id),'[]'::jsonb),'scope',k->'scope') from core.document_versions v join core.documents d on d.org_id=v.org_id and d.id=v.document_id where op in ('document_version_publish_v1','document_publication_preview_v1') and v.org_id=org and v.file_id=(k->>'file_id')::uuid and d.scope_center_id is not distinct from (k#>>'{scope,center_id}')::uuid and (k->>'document_id' is null or v.document_id=(k->>'document_id')::uuid)
 union all select f.id,f.created_at,f.version,f.state,'files',jsonb_strip_nulls(jsonb_build_object('file_id',f.id,'checksum',f.checksum)) from core.files f where op='file_upload_complete_v1' and f.org_id=org and f.id=(k->>'file_id')::uuid and (exists(select 1 from private.p05_files p where p.file_id=f.id and p.account_id=account) or exists(select 1 from private.p06_files p where p.file_id=f.id and p.account_id=account))
 union all select n.id,n.created_at,n.version,case when n.read_at is null then 'unread' else 'read' end,'notifications',jsonb_build_object('notification_id',n.id) from core.notifications n where op='notification_mark_read_v1' and n.org_id=org and n.id=(k->>'notification_id')::uuid and n.recipient_person_id=actor
 union all select n.id,n.created_at,n.version,'active','notification_preferences',jsonb_build_object('channel',n.channel,'purpose',n.purpose,'enabled',n.enabled) from core.notification_preferences n where op='notification_preferences_set_v1' and n.org_id=org and n.person_id=actor and n.channel=k->>'channel' and n.purpose=k->>'purpose'
 union all select s.id,s.created_at,s.version,s.state,'segments',jsonb_build_object('segment_id',s.id,'name',s.name,'definition',s.definition,'scope',k->'scope') from core.segments s join private.p05_configuration_scopes x on x.entity_id=s.id where op='segment_save_v1' and s.org_id=org and x.center_id is not distinct from (k#>>'{scope,center_id}')::uuid and (k->>'segment_id' is null or s.id=(k->>'segment_id')::uuid)
 union all select a.id,a.created_at,a.version,a.state,'automations',jsonb_build_object('recent_jobs',private.automation_recent_jobs(org,a.id,actor),'recent_runs',private.automation_run_summaries(org,a.id,actor),'automation_id',a.id,'definition',jsonb_build_object('name',a.name,'trigger',a.trigger,'action',a.action,'segment_id',a.segment_id,'execution_center_ids',x.execution_center_ids,'enabled',x.enabled),'scope',k->'scope') from core.automations a join private.p05_configuration_scopes x on x.entity_id=a.id where op='automation_save_v1' and a.org_id=org and not private.automation_is_deleted(a.id) and x.center_id is not distinct from (k#>>'{scope,center_id}')::uuid and (k->>'automation_id' is null or a.id=(k->>'automation_id')::uuid)
 union all select a.id,a.created_at,a.version,'accepted','document_acceptances',jsonb_build_object('document_version_id',a.document_version_id,'context',a.context)||coalesce((select jsonb_build_object('digital_acceptance',private.digital_acceptance_view(a)) from private.digital_document_acceptances e where e.org_id=a.org_id and e.acceptance_id=a.id),'{}'::jsonb) from core.document_acceptances a where op='document_accept_v1' and a.org_id=org and a.person_id=actor and a.document_version_id=(k->>'document_version_id')::uuid
 ),page as(select * from rows where created_at<=asof and (cur is null or (created_at,id)>(at,last_id)) order by created_at,id limit lim+1)
 select coalesce(jsonb_agg(jsonb_build_object('operation',op,'entity',jsonb_build_object('type',subject,'id',id),'exists',true,'state',state,'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type',subject,'id',id),'version',version)),'as_of',asof,'current',jsonb_build_object('operation',op,'values',vals),'_at',created_at) order by created_at,id),'[]'::jsonb) into items from page;
 if jsonb_array_length(items)>lim then items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',(items->-1)#>'{entity,id}','as_of',asof)::text,'UTF8'),'hex');end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality a(x,n);
 return jsonb_build_object('data',jsonb_build_object('items',items,'next_cursor',token,'as_of',asof),'primary_id',org,'subject','organizations');
end$function$;

CREATE OR REPLACE FUNCTION private.automation_insight_directory(r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare op text:=r->>'operation';x private.p05_configuration_scopes;blocked text;preview jsonb;templates jsonb;plan jsonb;k jsonb:=r#>'{selector,key}';view_name text:=k->>'discovery';c uuid;execution_center uuid:=(k->>'execution_center_id')::uuid;
 seg core.segments;selected core.automations;lim int:=coalesce((r#>>'{page,limit}')::int,50);sorting text;h text;cur jsonb;last_at timestamptz;last_id uuid;
 stamp timestamptz:=statement_timestamp();items jsonb;token text;summary jsonb;lo timestamptz:=(k#>>'{interval,starts_at}')::timestamptz;hi timestamptz:=(k#>>'{interval,ends_at}')::timestamptz;
begin
 if op not in ('segment_save_v1','automation_save_v1') or r#>>'{selector,operation}' is distinct from op or lim<1 or lim>200
  or (r->'entity' is not null and r->'entity'<>'null'::jsonb) then perform private.fail('VALIDATION_FAILED');end if;
 perform private.p05_access(op,r||k,org,center,actor,account);
 c:=case when k#>>'{scope,kind}'='center' then (k#>>'{scope,center_id}')::uuid else null end;
 if op='segment_save_v1' then
  if view_name is null or view_name not in ('matches','automations') then perform private.fail('VALIDATION_FAILED');end if;
  select s.* into seg from core.segments s join private.p05_configuration_scopes x on x.org_id=s.org_id and x.entity_id=s.id
   where s.org_id=org and s.id=(k->>'segment_id')::uuid and x.center_id is not distinct from c;
  if seg.id is null then perform private.fail('NOT_FOUND');end if;
  if view_name='matches' then
   if seg.state<>'active' or execution_center is null or (c is not null and c<>execution_center) or not private.center_accessible(org,execution_center) then perform private.fail('NOT_FOUND');end if;
   if not private.is_manager(org,actor,execution_center) then perform private.fail('FORBIDDEN');end if;
  end if;
 else
  if view_name is null or view_name not in ('jobs','run_preview','templates') or (view_name='run_preview' and (k->>'automation_id' is null or execution_center is null)) then perform private.fail('VALIDATION_FAILED');end if;
  if k->>'automation_id' is not null then
   select a.* into selected from core.automations a join private.p05_configuration_scopes x on x.org_id=a.org_id and x.entity_id=a.id
    where a.org_id=org and a.id=(k->>'automation_id')::uuid and x.center_id is not distinct from c;
   if selected.id is null or (view_name='run_preview' and private.automation_is_deleted(selected.id)) then perform private.fail('NOT_FOUND');end if;
  end if;
  if view_name='run_preview' then
   select * into x from private.p05_configuration_scopes where org_id=org and entity_id=selected.id;
   if (c is not null and c<>execution_center) or not private.center_accessible(org,execution_center) then perform private.fail('NOT_FOUND');end if;
   if not private.is_manager(org,actor,execution_center) then perform private.fail('FORBIDDEN');end if;
  end if;
  if k?'interval' and (lo is null or hi is null or not isfinite(lo) or not isfinite(hi) or lo>=hi) then perform private.fail('VALIDATION_FAILED');end if;
 end if;
 sorting:=coalesce(r#>>'{page,sort}',case when view_name='jobs' then 'created_at_desc' else 'created_at_asc' end);
 if sorting not in ('created_at_asc','created_at_desc') then perform private.fail('VALIDATION_FAILED');end if;
 h:=encode(extensions.digest(jsonb_build_object('actor',actor,'account',account,'request',r-'request_id'-'page','sort',sorting,'segment_version',seg.version)::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'id' is null or cur->>'as_of' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;stamp:=(cur->>'as_of')::timestamptz;
   if not isfinite(last_at) or not isfinite(stamp) or stamp>statement_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 if view_name='matches' then
  with audience as materialized(select * from private.segment_insight_people(org,execution_center,actor,seg.id)),page as (
   select * from audience p where p.matches and (last_id is null or sorting='created_at_asc' and (p.created_at,p.id)>(last_at,last_id) or sorting='created_at_desc' and (p.created_at,p.id)<(last_at,last_id))
    order by case when sorting='created_at_asc' then p.created_at end,case when sorting='created_at_desc' then p.created_at end desc,
     case when sorting='created_at_asc' then p.id end,case when sorting='created_at_desc' then p.id end desc limit lim+1
  ) select coalesce((select jsonb_agg(jsonb_build_object('operation','segment_save_v1','entity',jsonb_build_object('type','people','id',p.id),'exists',true,'state','active',
   'versions','[]'::jsonb,'as_of',stamp,'current',null,'segment_match',jsonb_build_object('person_id',p.id,'display_name',p.display_name),'_at',p.created_at) order by
   case when sorting='created_at_asc' then p.created_at end,case when sorting='created_at_desc' then p.created_at end desc,case when sorting='created_at_asc' then p.id end,case when sorting='created_at_desc' then p.id end desc) from page p),'[]'),
   jsonb_build_object('audience_count',(select count(*) from audience),'matched_count',(select count(*) from audience where matches),
    'using_automations',(select count(*) from core.automations a join private.p05_configuration_scopes x on x.org_id=a.org_id and x.entity_id=a.id where a.org_id=org and a.segment_id=seg.id and not private.automation_is_deleted(a.id) and ((x.center_id is null and private.is_org_reader(org,actor)) or (x.center_id is not null and private.center_accessible(org,x.center_id) and private.is_manager(org,actor,x.center_id))))) into items,summary;
 elsif view_name='automations' then
  select coalesce(jsonb_agg(q.item order by case when sorting='created_at_asc' then q.created_at end,case when sorting='created_at_desc' then q.created_at end desc,case when sorting='created_at_asc' then q.id end,case when sorting='created_at_desc' then q.id end desc),'[]') into items from (
   select a.id,a.created_at,jsonb_build_object('operation','automation_save_v1','entity',jsonb_build_object('type','automations','id',a.id),'exists',true,'state',a.state,
    'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','automations','id',a.id),'version',a.version)),'as_of',stamp,'current',null,
    'automation_reference',jsonb_build_object('id',a.id,'version',a.version,'name',a.name,'enabled',x.enabled),'_at',a.created_at) item
   from core.automations a join private.p05_configuration_scopes x on x.org_id=a.org_id and x.entity_id=a.id
   where a.org_id=org and a.segment_id=seg.id and not private.automation_is_deleted(a.id) and ((x.center_id is null and private.is_org_reader(org,actor)) or (x.center_id is not null and private.center_accessible(org,x.center_id) and private.is_manager(org,actor,x.center_id)))
    and (last_id is null or sorting='created_at_asc' and (a.created_at,a.id)>(last_at,last_id) or sorting='created_at_desc' and (a.created_at,a.id)<(last_at,last_id))
   order by case when sorting='created_at_asc' then a.created_at end,case when sorting='created_at_desc' then a.created_at end desc,
    case when sorting='created_at_asc' then a.id end,case when sorting='created_at_desc' then a.id end desc limit lim+1
  ) q;
 elsif view_name='templates' then
  items:='[]';
  select coalesce(jsonb_agg(q.item order by q.code),'[]') into templates from (
   select distinct on (t.code) t.code,jsonb_build_object('template_key',t.code,'scope',case when t.scope_key='platform' then 'platform' else 'organization' end,'title',t.content->>'title','language',t.language,'version',t.version) item
   from private.content_templates t cross join lateral (select private.automation_email_template(org,t.code,private.content_languages(org,null,'notification')) picked) p
   where t.channel='email' and t.code~'^automation\.[a-z0-9_.-]{1,100}$' and t.scope_key in ('platform','organization:'||org) and t.id=(p.picked).id
   order by t.code limit 100) q;
 elsif view_name='run_preview' then
  blocked:=private.automation_run_blocked(org,selected,x,execution_center);
  plan:='[]';
  if blocked is null then
   begin plan:=coalesce((select jsonb_agg(to_jsonb(p)) from private.automation_run_plan(org,selected,execution_center) p),'[]');
   exception when sqlstate 'P0001' then if sqlerrm not in ('POLICY_NOT_CONFIGURED','FORBIDDEN') then raise;end if;blocked:='policy_not_configured';end;
  end if;
  if blocked is null and (select count(*) from jsonb_to_recordset(plan) as pr(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text) where skip_reason is null)>200 then blocked:='too_many_targets';end if;
  if blocked is null and not exists(select 1 from jsonb_to_recordset(plan) as pr(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text) where skip_reason is null) then blocked:='no_eligible_targets';end if;
  with page as (
   select * from jsonb_to_recordset(plan) as p(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text) where (last_id is null or sorting='created_at_asc' and (p.created_at,p.person_id)>(last_at,last_id) or sorting='created_at_desc' and (p.created_at,p.person_id)<(last_at,last_id))
   order by case when sorting='created_at_asc' then p.created_at end,case when sorting='created_at_desc' then p.created_at end desc,
    case when sorting='created_at_asc' then p.person_id end,case when sorting='created_at_desc' then p.person_id end desc limit lim+1
  ) select coalesce((select jsonb_agg(jsonb_build_object('operation','automation_save_v1','entity',jsonb_build_object('type','people','id',p.person_id),'exists',true,'state',null,
   'versions','[]'::jsonb,'as_of',stamp,'current',null,'automation_run_target',jsonb_build_object('person_id',p.person_id,'display_name',p.display_name,'outcome',case when p.skip_reason is null then 'eligible' else 'skipped' end,'skip_reason',p.skip_reason),'_at',p.created_at) order by
   case when sorting='created_at_asc' then p.created_at end,case when sorting='created_at_desc' then p.created_at end desc,case when sorting='created_at_asc' then p.person_id end,case when sorting='created_at_desc' then p.person_id end desc) from page p),'[]') into items;
  preview:=jsonb_build_object('automation_id',selected.id,'automation_version',selected.version,'execution_center_id',execution_center,'action_kind',selected.action->>'kind','action_channel',selected.action->>'channel',
   'target_count',(select count(*) from jsonb_to_recordset(plan) as pr(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text)),'eligible_count',(select count(*) from jsonb_to_recordset(plan) as pr(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text) where skip_reason is null),'skipped_count',(select count(*) from jsonb_to_recordset(plan) as pr(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text) where skip_reason is not null),
   'blocked_reason',blocked,'preview_fingerprint',case when blocked is null then private.automation_run_fingerprint(selected,execution_center,(select coalesce(jsonb_agg(jsonb_build_array(p.person_id,p.target_id) order by p.person_id,p.target_id),'[]') from jsonb_to_recordset(plan) as p(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text) where p.skip_reason is null)) end);
 else
  with scoped as materialized(select * from private.automation_insight_jobs(org,c,actor,selected.id,lo,hi,stamp)),page as (
   select * from scoped j where (coalesce(k->>'state','all')='all' or j.state=k->>'state')
    and (last_id is null or sorting='created_at_asc' and (j.created_at,j.id)>(last_at,last_id) or sorting='created_at_desc' and (j.created_at,j.id)<(last_at,last_id))
   order by case when sorting='created_at_asc' then j.created_at end,case when sorting='created_at_desc' then j.created_at end desc,
    case when sorting='created_at_asc' then j.id end,case when sorting='created_at_desc' then j.id end desc limit lim+1
  ) select coalesce((select jsonb_agg(jsonb_build_object('operation','automation_save_v1','entity',jsonb_build_object('type','outbox_jobs','id',j.id),'exists',true,'state',j.state,
   'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','outbox_jobs','id',j.id),'version',j.item->'version')),'as_of',stamp,'current',null,'automation_job',j.item,'_at',j.created_at) order by
   case when sorting='created_at_asc' then j.created_at end,case when sorting='created_at_desc' then j.created_at end desc,case when sorting='created_at_asc' then j.id end,case when sorting='created_at_desc' then j.id end desc) from page j),'[]'),
   jsonb_build_object('total',(select count(*) from scoped),'pending',(select count(*) from scoped where state='pending'),'running',(select count(*) from scoped where state='running'),
    'retry_wait',(select count(*) from scoped where state='retry_wait'),'succeeded',(select count(*) from scoped where state='succeeded'),'failed',(select count(*) from scoped where state='failed'),
    'cancelled',(select count(*) from scoped where state='cancelled'),'notifications_created',(select count(distinct result_ref->>'id') from scoped where result_ref->>'type'='notifications'),
    'followups_created',(select count(distinct result_ref->>'id') from scoped where result_ref->>'type'='crm_activities'),'retry_available',(select count(*) from scoped where (item->>'retry_available')::bool),'email_delivery','not_supported') into items,summary;
 end if;
 if jsonb_array_length(items)>lim then items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',items->-1#>'{entity,id}','as_of',stamp)::text,'utf8'),'hex');end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]') into items from jsonb_array_elements(items) with ordinality a(x,n);
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',stamp)||case when view_name='matches' then jsonb_build_object('segment_summary',summary) when view_name='jobs' then jsonb_build_object('automation_queue_summary',summary) when view_name='run_preview' then jsonb_build_object('automation_run_preview',preview) when view_name='templates' then jsonb_build_object('automation_templates',templates) else '{}'::jsonb end;
end$function$;

CREATE OR REPLACE FUNCTION private.transactional_email_enqueue()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare ctx jsonb;delivery_purpose text:=case when new.kind in ('reminder','automation_email') then 'reminder' else 'transactional' end;
begin
 if (delivery_purpose='reminder' and not private.reminder_email_ready(new.org_id)) or not private.transactional_email_ready(new.org_id) or not exists(select 1 from core.notification_preferences p where p.org_id=new.org_id and p.person_id=new.recipient_person_id and p.channel='email' and p.purpose=delivery_purpose and p.enabled) then return new;end if;
 ctx:=private.transactional_email_context(new);if ctx is null then return new;end if;
 -- Existing notification UUIDv7 deterministically identifies its email job.
 insert into core.outbox_jobs(id,org_id,notification_id,kind,dedupe_key,state,attempts,next_attempt_at) values(new.id,new.org_id,new.id,'transactional_email','transactional_email:'||new.id::text,'pending',0,clock_timestamp());
 insert into private.transactional_email_jobs(job_id,org_id,center_id,subject_version,purpose,reminder_source_version) values(new.id,new.org_id,(ctx->>'center_id')::uuid,(ctx->>'version')::bigint,delivery_purpose,ctx->>'source_version');return new;
end$function$;

CREATE OR REPLACE FUNCTION private.transactional_email_context(n core.notifications)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare c uuid;v bigint;target uuid:=n.subject_id;typ text:=n.payload#>>'{subject,type}';title text;
begin
 if n.kind='automation_email' then
  -- Edited, disabled schedule or deleted definitions stop not-yet-sent email.
  select a.version into v from core.automations a where a.org_id=n.org_id and a.id=(n.payload->>'automation_id')::uuid and a.state='active' and a.version=(n.payload->>'automation_version')::bigint and not private.automation_is_deleted(a.id);
  c:=(n.payload->>'reminder_center_id')::uuid;
  if v is null or c is null or not private.center_accessible(n.org_id,c) then return null;end if;
  return jsonb_build_object('center_id',c,'version',v);
 end if;
 if n.kind='reminder' then
  if n.payload->>'template_key' not in ('p05.lesson','p05.entitlement','p05.event','p05.payment') or n.payload->>'reminder_center_id' is null then return null;end if;
  return private.reminder_context(n.org_id,(n.payload->>'reminder_center_id')::uuid,n.recipient_person_id,substr(n.payload->>'template_key',5),n.subject_id);
 end if;
 title:=case
 when n.kind in ('reservation_create_v1','reservation_cancel_v1','reservation_impact_apply_v1') then 'Rezervasyon sonucu'
 when n.kind in ('lesson_request_reject_v1','lesson_request_offer_alternative_v1','lesson_request_accept_alternative_v1','lesson_request_approve_v1') then 'Ders talebi sonucu'
 when n.kind in ('session_cancelled_by_center','session_cancel_apply_v1') then 'Ders iptali'
 when n.kind='session_change_apply_v1' then 'Ders değişikliği'
 when n.kind in ('seat_offer','seat_offer_accept_v1','seat_offer_reject_v1','p01_expired') then 'Yer teklifi sonucu'
 when n.kind in ('collection_record_v1','collection_correct_apply_v1') then 'Tahsilat sonucu'
 when n.kind in ('sale_refund_apply_v1','student_credit_refund_v1') then 'İade sonucu'
 when n.kind in ('role_assign_v1','role_revoke_v1') then 'Erişim değişikliği' end;
 if title is null then return null;end if;
 if n.kind='seat_offer' then typ:='seat_offers';end if;
 if n.kind='p01_expired' then typ:=case when n.payload->>'operation'='request_expire_v1' then 'lesson_requests' else 'seat_offers' end;end if;
 case typ
 when 'sessions' then select center_id,version into c,v from core.sessions where org_id=n.org_id and id=target;
 when 'reservations' then select center_id,version into c,v from core.reservations where org_id=n.org_id and id=target;
 when 'lesson_requests' then select center_id,version into c,v from core.lesson_requests where org_id=n.org_id and id=target;
 when 'seat_offers' then select center_id,version into c,v from core.seat_offers where org_id=n.org_id and id=target and (n.kind<>'seat_offer' or (state='active' and expires_at>clock_timestamp()));
 when 'sales' then select center_id,version into c,v from core.sales where org_id=n.org_id and id=target;
 when 'cash_movements' then select center_id,version into c,v from core.cash_movements where org_id=n.org_id and id=target;
 when 'role_assignments' then select scope_center_id,version into c,v from core.role_assignments where org_id=n.org_id and id=target;
 else return null;end case;
 if c is null or v is null or not private.center_accessible(n.org_id,c) then return null;end if;
 return jsonb_build_object('center_id',c,'version',v,'title',title);
end$function$;

CREATE OR REPLACE FUNCTION private.transactional_email_allowed(j core.outbox_jobs, s private.transactional_email_jobs)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare n core.notifications;ctx jsonb;recipient jsonb;
begin
 select * into n from core.notifications where org_id=j.org_id and id=j.notification_id;
 if n.id is null or not private.transactional_email_ready(j.org_id) then return false;end if;
 ctx:=private.transactional_email_context(n);recipient:=private.transactional_email_recipient(j.org_id,n.recipient_person_id,s.center_id);
 if s.purpose='reminder' and (not private.reminder_email_ready(j.org_id) or (n.kind='reminder' and (ctx->>'source_version' is distinct from s.reminder_source_version or ctx->>'source_version' is distinct from n.payload->>'reminder_source_version')) or private.reminder_email_not_before(n) is null) then return false;end if;
 return coalesce((ctx->>'center_id')::uuid=s.center_id and (ctx->>'version')::bigint=s.subject_version and recipient is not null and (s.recipient is null or (s.recipient=recipient->>'email' and s.account_id=(recipient->>'account_id')::uuid)) and exists(select 1 from core.notification_preferences p where p.org_id=j.org_id and p.person_id=n.recipient_person_id and p.channel='email' and p.purpose=s.purpose and p.enabled),false);
end$function$;

CREATE OR REPLACE FUNCTION private.reminder_email_not_before(n core.notifications)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare account uuid;settings jsonb;ctx jsonb;quiet timestamptz;
begin
 if n.kind not in ('reminder','automation_email') then return clock_timestamp();end if;
 ctx:=private.transactional_email_context(n);if ctx is null then return null;end if;
 select l.account_id into account from core.account_links l where l.org_id=n.org_id and l.person_id=n.recipient_person_id and l.state='active' and l.verified_at is not null order by l.created_at,l.id limit 1;
 select private.frontend_settings_defaults('user')||coalesce((select values from private.frontend_settings where scope_key='user:'||account),'{}') into settings;
 if n.kind='automation_email' then return private.reminder_quiet_until(settings,clock_timestamp());end if;
 quiet:=private.reminder_quiet_until(settings,greatest(clock_timestamp(),(ctx->>'due_at')::timestamptz));
 if quiet is null or quiet>=(ctx->>'expires_at')::timestamptz then return null;end if;return quiet;
end$function$;

CREATE OR REPLACE FUNCTION private.notification_email_selection(n core.notifications, sender text, recipient text, app_origin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare t private.content_templates;copy jsonb;org_name text;
begin
 if n.kind='automation_email' then t:=private.automation_email_template(n.org_id,n.payload->>'template_key',private.content_languages(n.org_id,n.recipient_person_id,'notification'));
 else t:=private.content_pick('platform',private.notification_content_code(n),'email',private.content_languages(n.org_id,n.recipient_person_id,'notification'));end if;
 copy:=private.content_render(t,jsonb_build_object('app_url',app_origin));
 select left(regexp_replace(name,'[\r\n]',' ','g'),100) into org_name from core.organizations where id=n.org_id;
 return jsonb_build_object('template_id',t.id,'language',t.language,'version',t.version,'payload',jsonb_build_object('from',sender,'to',jsonb_build_array(recipient),'subject','['||org_name||'] '||(copy->>'title'),'text',copy->>'text'));
end$function$;

CREATE OR REPLACE FUNCTION private.content_variables(code text, channel text)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select case when channel='email' and code='account.invitation' then '{"link":"string"}'::jsonb
 when channel='email' and (code like 'notification.%' or code like 'automation.%') then '{"app_url":"string"}'::jsonb
 when channel='document' and code='instructor.agreement' then '{"facts":"string"}'::jsonb
 else '{}'::jsonb end
$function$;

CREATE OR REPLACE FUNCTION private.content_catalog_access(r jsonb, org uuid, center uuid, person uuid, platform boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare sk text:=r->>'scope_key';
begin
 if sk='platform' then
  if org is not null or center is not null or not platform then perform private.fail('FORBIDDEN');end if;
 elsif org is not null and center is null and sk='organization:'||org and r->>'channel'='email' and r->>'code'~'^automation\.[a-z0-9_.-]{1,100}$' then
  -- Organization automation email copy: reminder/transactional only, F24 and org configuration authority.
  perform private.p05_configuration(org,null,person,'{"kind":"organization"}'::jsonb);perform private.require_feature(org,'F24');
 elsif org is not null and sk=(case when center is null then 'organization:'||org else 'center:'||org||':'||center end) then
  if r->>'channel'<>'document' or r->>'code' not like 'document.%' and r->>'code'<>'instructor.agreement' and r->>'code' not like 'notice.sharing.%' then perform private.fail('FORBIDDEN');end if;
  perform private.p05_configuration(org,center,person,case when center is null then '{"kind":"organization"}'::jsonb else jsonb_build_object('kind','center','center_id',center) end);
  perform private.require_feature(org,case when r->>'code'='instructor.agreement' then 'F20' else 'F30' end);
 else perform private.fail('FORBIDDEN');end if;
end$function$;

CREATE OR REPLACE FUNCTION private.crm_followup_rows(p_org uuid, p_center uuid, p_actor uuid)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, version bigint, due_at timestamp with time zone, completed_at timestamp with time zone, assigned_to uuid, item jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select a.id,a.created_at,a.version,a.followup_due_at,a.completed_at,coalesce(fa.assigned_person_id,l.assigned_person_id),
 jsonb_build_object('kind','followup','activity_id',a.id,'lead_id',l.id,'person_id',l.person_id,'display_name',p.display_name,
  'assigned_to',coalesce(fa.assigned_person_id,l.assigned_person_id),'assigned_name',(select n.display_name from core.people n where n.org_id=p_org and n.id=private.p07_person_root(p_org,coalesce(fa.assigned_person_id,l.assigned_person_id))),
  'due_at',a.followup_due_at,'completed_at',a.completed_at,'note',a.note)
 from core.crm_activities a join core.leads l on l.org_id=a.org_id and l.id=a.lead_id and l.center_id=a.center_id
 join core.people p on p.org_id=l.org_id and p.id=private.p07_person_root(p_org,l.person_id)
 left join private.automation_followup_assignments fa on fa.org_id=a.org_id and fa.activity_id=a.id
 where a.org_id=p_org and a.center_id=p_center and a.followup_due_at is not null and private.center_accessible(p_org,p_center)
 and coalesce(private.p04_can_lead(p_org,p_center,p_actor,coalesce(fa.assigned_person_id,l.assigned_person_id)),false)
$function$;

CREATE OR REPLACE FUNCTION private.p07_automation_allowed(org uuid, center uuid, trigger jsonb, target uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare due_at timestamptz;days int:=(trigger->>'offset_days')::int;
begin
 if not exists(select 1 from private.p07_closure_epochs where org_id=org) then return true;end if;
 if trigger->>'kind'='lead_followup_due' then
  select a.due_at-make_interval(days=>days) into due_at from core.crm_activities a where a.org_id=org and a.center_id=center and a.id=target;
 elsif trigger->>'kind'='entitlement_expiring' then
  select valid_until-make_interval(days=>days) into due_at from core.sales where org_id=org and center_id=center and id=target;
 elsif trigger->>'kind'='student_inactive' then
  select coalesce(last_seen.at,cr.started_at)+make_interval(days=>days) into due_at from private.person_center_relationships cr left join lateral(select max(coalesce(s.actual_started_at,s.starts_at)) at from core.attendance_entries a join core.reservations r on r.org_id=a.org_id and r.id=a.reservation_id join core.sessions s on s.org_id=r.org_id and s.id=r.session_id where r.org_id=org and r.center_id=center and r.person_id=cr.person_id and a.result='attended' and r.state='completed') last_seen on true where cr.org_id=org and cr.center_id=center and cr.id=target;
 elsif trigger->>'kind'='pending_request' then select q.created_at+make_interval(days=>days) into due_at from core.lesson_requests q where q.org_id=org and q.center_id=center and q.id=target;
 elsif trigger->>'kind'='unclosed_attendance' then select s.actual_started_at+make_interval(days=>days) into due_at from core.sessions s where s.org_id=org and s.center_id=center and s.id=target;
 elsif trigger->>'kind' in ('weekly','segment_entry') then due_at:=clock_timestamp();
 else return false;end if;
 return private.p07_due_allowed(org,due_at);
end$function$;

commit;
