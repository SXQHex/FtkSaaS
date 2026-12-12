begin;

alter table core.segments drop constraint segments_state_check;
alter table core.segments add constraint segments_state_check check (state in ('active','inactive','deleted'));

create function private.segment_delete(r jsonb,p_org uuid,p_center uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare seg core.segments;new_version bigint;
begin
 select s.* into seg
 from core.segments s
 join private.p05_configuration_scopes x on x.org_id=s.org_id and x.entity_id=s.id
 where s.org_id=p_org and s.id=(r->>'segment_id')::uuid and s.state<>'deleted'
  and x.center_id is not distinct from p_center
 for update of s;
 if not found then perform private.fail('NOT_FOUND');end if;
 if seg.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 if r->>'name' is distinct from seg.name or r->'definition' is distinct from seg.definition then
  perform private.fail('VALIDATION_FAILED');
 end if;
 if exists(select 1 from core.automations a where a.org_id=p_org and a.segment_id=seg.id
  and not private.automation_is_deleted(a.id)) then
  perform private.fail('INVALID_STATE_TRANSITION');
 end if;
 update core.segments set state='deleted',version=version+1 where org_id=p_org and id=seg.id returning version into new_version;
 return jsonb_build_object('data',null,'primary_id',seg.id,'subject','segments','version',new_version);
end
$$;

create function private.automation_job_retryable(c private.p05_jobs,j core.outbox_jobs,a core.automations,x private.p05_configuration_scopes)
returns boolean language sql stable security invoker set search_path='' as $$
 select j.state='failed' and private.automation_retry_eligible(c,a,x)
  and not exists(select 1 from core.automation_runs z
   where z.org_id=c.org_id and z.automation_id=a.id and z.person_id=c.person_id and z.event_key=c.event_key)
$$;

create function private.automation_retry_fingerprint(run_id uuid,actor uuid,targets jsonb) returns text
language sql immutable security invoker set search_path='' as $$
 select encode(extensions.digest(jsonb_build_array(run_id,actor,targets)::text,'sha256'),'hex')
 where jsonb_array_length(targets)>0
$$;

create function private.automation_retry_run(r jsonb,p_org uuid,p_center uuid,p_actor uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare a core.automations;x private.p05_configuration_scopes;run private.automation_job_runs;targets jsonb;target jsonb;fingerprint text;
begin
 a:=private.automation_locked(r,p_org);
 select * into run from private.automation_job_runs
 where org_id=p_org and automation_id=a.id and id=(r#>>'{retry_run,run_id}')::uuid;
 if run.id is null or (p_center is not null and p_center<>run.center_id)
  or not private.center_accessible(p_org,run.center_id) or not private.is_manager(p_org,p_actor,run.center_id) then
  perform private.fail('NOT_FOUND');
 end if;
 if run.automation_version<>a.version then perform private.fail('PREVIEW_STALE');end if;
 select * into x from private.p05_configuration_scopes where org_id=p_org and entity_id=a.id;

 -- Serialize job transitions in the same order for all bulk requests.
 perform j.id from private.p05_jobs c join core.outbox_jobs j on j.org_id=c.org_id and j.id=c.job_id
 where c.org_id=p_org and c.automation_id=a.id and c.run_id=run.id and c.center_id=run.center_id
 order by j.id for update of j;
 select jsonb_agg(jsonb_build_array(j.id,j.version) order by j.id) into targets
 from private.p05_jobs c join core.outbox_jobs j on j.org_id=c.org_id and j.id=c.job_id
 where c.org_id=p_org and c.automation_id=a.id and c.run_id=run.id and c.center_id=run.center_id
  and private.automation_job_retryable(c,j,a,x);
 fingerprint:=private.automation_retry_fingerprint(run.id,p_actor,targets);
 if fingerprint is null or fingerprint is distinct from r#>>'{retry_run,preview_fingerprint}' then
  perform private.fail('PREVIEW_STALE');
 end if;
 for target in select value from jsonb_array_elements(targets) loop
  perform private.automation_retry(r-'retry_run'||jsonb_build_object('retry_job',jsonb_build_object('id',target->0,'version',target->1)),p_org,p_center,p_actor);
 end loop;
 return jsonb_build_object('data',null,'primary_id',a.id,'subject','automations','version',a.version);
end
$$;

create function private.reminder_email_user_settings(p_org uuid,p_person uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select private.frontend_settings_defaults('user')||coalesce(s.values,'{}')
 from (values (1)) seed(n)
 left join lateral (
  select l.account_id from core.account_links l
  where l.org_id=p_org and l.person_id=p_person and l.state='active' and l.verified_at is not null
  order by l.created_at,l.id limit 1
 ) link on true
 left join private.frontend_settings s on s.scope_key='user:'||link.account_id
$$;

create function private.automation_email_effect(p_org uuid,p_center uuid,p_person uuid,p_at timestamptz) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare preference boolean;settings jsonb;quiet_until timestamptz;
begin
 select p.enabled into preference from core.notification_preferences p
 where p.org_id=p_org and p.person_id=p_person and p.channel='email' and p.purpose='reminder';
 if preference is false then return '{"permission":"disabled","quiet_until":null,"timezone":null}';end if;
 if private.transactional_email_recipient(p_org,p_person,p_center) is null then
  return '{"permission":"unavailable","quiet_until":null,"timezone":null}';
 end if;
 if preference is null then return '{"permission":"disabled","quiet_until":null,"timezone":null}';end if;
 settings:=private.reminder_email_user_settings(p_org,p_person);
 quiet_until:=private.reminder_quiet_until(settings,p_at);
 if quiet_until>p_at then
  return jsonb_build_object('permission','allowed','quiet_until',quiet_until,'timezone',settings->>'timezone_name');
 end if;
 return '{"permission":"allowed","quiet_until":null,"timezone":null}';
end
$$;

revoke all on function private.segment_delete(jsonb,uuid,uuid),
 private.automation_job_retryable(private.p05_jobs,core.outbox_jobs,core.automations,private.p05_configuration_scopes),
 private.automation_retry_fingerprint(uuid,uuid,jsonb),private.automation_retry_run(jsonb,uuid,uuid,uuid),
 private.reminder_email_user_settings(uuid,uuid),private.automation_email_effect(uuid,uuid,uuid,timestamptz)
 from public,anon,authenticated;
grant execute on function private.segment_delete(jsonb,uuid,uuid),
 private.automation_job_retryable(private.p05_jobs,core.outbox_jobs,core.automations,private.p05_configuration_scopes),
 private.automation_retry_fingerprint(uuid,uuid,jsonb),private.automation_retry_run(jsonb,uuid,uuid,uuid),
 private.reminder_email_user_settings(uuid,uuid),private.automation_email_effect(uuid,uuid,uuid,timestamptz)
 to service_role;

do $patch$
declare patch record;body text;
begin
 for patch in select * from (values
 ('private.p05_notifications(text,jsonb,uuid,uuid,uuid,uuid,uuid[])',
  $old$  if op='automation_save_v1' and r?'retry_job' then$old$,
  $new$  if op='segment_save_v1' and r?'delete' then return private.segment_delete(r,org,c);end if;
  if op='automation_save_v1' and r?'retry_run' then return private.automation_retry_run(r,org,center,actor);end if;
  if op='automation_save_v1' and r?'retry_job' then$new$),
 ('private.p05_notifications(text,jsonb,uuid,uuid,uuid,uuid,uuid[])',
  $old$   else update core.segments set name=r->>'name',definition=r->'definition',version=version+1 where org_id=org and id=pid and version=(r->>'expected_version')::bigint$old$,
  $new$   else
    if not exists(select 1 from core.segments s where s.org_id=org and s.id=pid and s.state<>'deleted') then perform private.fail('NOT_FOUND');end if;
    update core.segments set name=r->>'name',definition=r->'definition',version=version+1 where org_id=org and id=pid and state<>'deleted' and version=(r->>'expected_version')::bigint$new$),
 ('private.p05_notifications(text,jsonb,uuid,uuid,uuid,uuid,uuid[])',
  $old$   if segment is not null and not exists(select 1 from core.segments s join private.p05_configuration_scopes x on x.entity_id=s.id where s.org_id=org and s.id=segment and s.state='active' and (x.center_id is null or (c is not null and x.center_id=c))) then perform private.fail('NOT_FOUND');end if;$old$,
  $new$   if segment is not null then
    -- A concurrent delete and a new reference cannot both succeed.
    perform s.id from core.segments s join private.p05_configuration_scopes x on x.org_id=s.org_id and x.entity_id=s.id
    where s.org_id=org and s.id=segment and s.state='active' and (x.center_id is null or x.center_id=c)
    for share of s;
    if not found then perform private.fail('NOT_FOUND');end if;
   end if;$new$),
 ('private.p05_management(jsonb,uuid,uuid,uuid,uuid)',
  $old$where op='segment_save_v1' and s.org_id=org and x.center_id$old$,
  $new$where op='segment_save_v1' and s.org_id=org and s.state<>'deleted' and x.center_id$new$),
 ('private.automation_job_item(private.p05_jobs,core.outbox_jobs,core.automations,private.p05_configuration_scopes)',
  $old$j.state='failed' and private.automation_retry_eligible(c,a,x) and not exists(select 1 from core.automation_runs z where z.org_id=c.org_id and z.automation_id=a.id and z.person_id=c.person_id and z.event_key=c.event_key)$old$,
  $new$private.automation_job_retryable(c,j,a,x)$new$),
 ('private.automation_insight_directory(jsonb,uuid,uuid,uuid,uuid)',
  $old$where s.org_id=org and s.id=(k->>'segment_id')::uuid and x.center_id$old$,
  $new$where s.org_id=org and s.id=(k->>'segment_id')::uuid and s.state<>'deleted' and x.center_id$new$),
 ('private.automation_insight_directory(jsonb,uuid,uuid,uuid,uuid)',
  $old$  if k?'interval' and (lo is null or hi is null or not isfinite(lo) or not isfinite(hi) or lo>=hi) then$old$,
  $new$  if coalesce((k->>'include_retry_fingerprint')::boolean,false) and (view_name<>'jobs' or not k?'run_id' or k?'interval') then
   perform private.fail('VALIDATION_FAILED');
  end if;
  if k?'interval' and (lo is null or hi is null or not isfinite(lo) or not isfinite(hi) or lo>=hi) then$new$),
 ('private.automation_insight_directory(jsonb,uuid,uuid,uuid,uuid)',
  $old$'segment_match',jsonb_build_object('person_id',p.id,'display_name',p.display_name)$old$,
  $new$'segment_match',jsonb_build_object('person_id',p.id,'display_name',p.display_name)
    ||case when coalesce((k->>'include_email_effect')::boolean,false) then jsonb_build_object(
     'email_effect',private.automation_email_effect(org,execution_center,p.id,statement_timestamp())) else '{}'::jsonb end$new$),
 ('private.automation_insight_directory(jsonb,uuid,uuid,uuid,uuid)',
  $old$'skip_reason',p.skip_reason),'_at',p.created_at)$old$,
  $new$'skip_reason',p.skip_reason)
    ||case when coalesce((k->>'include_email_effect')::boolean,false) and selected.action->>'channel'='email' then jsonb_build_object(
     'email_effect',private.automation_email_effect(org,execution_center,p.person_id,statement_timestamp())) else '{}'::jsonb end,'_at',p.created_at)$new$),
 ('private.automation_insight_directory(jsonb,uuid,uuid,uuid,uuid)',
  $old$'email_delivery','not_supported') into items,summary;$old$,
  $new$'email_delivery','not_supported')
   ||case when coalesce((k->>'include_retry_fingerprint')::boolean,false) then jsonb_build_object('retry_fingerprint',
    private.automation_retry_fingerprint((k->>'run_id')::uuid,actor,(
     select jsonb_agg(jsonb_build_array(j.id,j.item->'version') order by j.id)
     from scoped j where (j.item->>'retry_available')::boolean))) else '{}'::jsonb end into items,summary;$new$),
 ('private.reminder_email_not_before(core.notifications)',
  $old$ select l.account_id into account from core.account_links l where l.org_id=n.org_id and l.person_id=n.recipient_person_id and l.state='active' and l.verified_at is not null order by l.created_at,l.id limit 1;
 select private.frontend_settings_defaults('user')||coalesce((select values from private.frontend_settings where scope_key='user:'||account),'{}') into settings;$old$,
  $new$ settings:=private.reminder_email_user_settings(n.org_id,n.recipient_person_id);$new$),
 ('private.reminder_email_not_before(core.notifications)','declare account uuid;settings jsonb;','declare settings jsonb;')
 ) as edits(target,anchor,replacement) loop
  body:=pg_get_functiondef(patch.target::regprocedure);
  if cardinality(string_to_array(body,patch.anchor))<>2 then raise exception 'Automation management anchor changed for %',patch.target;end if;
  execute replace(body,patch.anchor,patch.replacement);
 end loop;
end
$patch$;

commit;
