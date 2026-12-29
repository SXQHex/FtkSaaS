CREATE OR REPLACE FUNCTION private.p05_notifications(op text, r jsonb, org uuid, center uuid, actor uuid, operation uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare pid uuid:=private.new_id(ids,2);ver bigint:=1;data jsonb;subject text;c uuid;definition jsonb;row_data record;existing private.p05_configuration_scopes;cid uuid;segment uuid;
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
  if op='segment_save_v1' and r?'delete' then return private.segment_delete(r,org,c);end if;
  if op='automation_save_v1' and r?'retry_run' then return private.automation_retry_run(r,org,center,actor);end if;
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
   perform private.segment_definition_validate(definition);
   if existing.entity_id is null then insert into core.segments(id,org_id,name,definition,state) values(pid,org,r->>'name',definition,'active');
   else
    if not exists(select 1 from core.segments s where s.org_id=org and s.id=pid and s.state<>'deleted') then perform private.fail('NOT_FOUND');end if;
    update core.segments set name=r->>'name',definition=r->'definition',version=version+1 where org_id=org and id=pid and state<>'deleted' and version=(r->>'expected_version')::bigint returning version into ver;if not found then perform private.fail('VERSION_CONFLICT');end if;end if;
  else
   perform private.work_alert_validate(org,definition);
   perform private.automation_definition_validate(org,c,definition);
   if coalesce(jsonb_array_length(definition->'execution_center_ids'),0)=0 then perform private.fail('VALIDATION_FAILED');end if;
   for cid in select value::text::uuid from jsonb_array_elements_text(definition->'execution_center_ids') loop
    perform private.assert_center(org,cid);if c is not null and c<>cid then perform private.fail('FORBIDDEN');end if;
   end loop;
   segment:=(definition->>'segment_id')::uuid;
   if segment is not null then
    -- A concurrent delete and a new reference cannot both succeed.
    perform s.id from core.segments s join private.p05_configuration_scopes x on x.org_id=s.org_id and x.entity_id=s.id
    where s.org_id=org and s.id=segment and s.state='active' and (x.center_id is null or x.center_id=c)
    for share of s;
    if not found then perform private.fail('NOT_FOUND');end if;
   end if;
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
