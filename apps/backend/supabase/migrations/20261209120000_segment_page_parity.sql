-- XREQ-089 items 10-12: segment list summary, relative/debt/reservation/kind
-- conditions and a read-only match preview for an unsaved definition.
begin;

-- One evaluator serves saved segments, unsaved previews and workers.
create function private.segment_definition_matches(org uuid,center uuid,person uuid,d jsonb) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare fields jsonb;c jsonb;l core.leads;last_at timestamptz;end_at timestamptz;credits bigint;kinds text[];members uuid[];current_end timestamptz;
begin
 if d is null then return false;end if;
 select * into l from core.leads where org_id=org and center_id=center and person_id=person order by created_at desc,id desc limit 1;
 select max(coalesce(s.actual_started_at,s.starts_at)) into last_at from core.attendance_entries a join core.reservations r on r.org_id=a.org_id and r.id=a.reservation_id join core.sessions s on s.org_id=r.org_id and s.id=r.session_id where r.org_id=org and r.center_id=center and r.person_id=person and a.result='attended' and r.state='completed';
 select min(s.valid_until) into end_at from core.sales s where s.org_id=org and s.center_id=center and s.person_id=person and s.state='active' and s.valid_until>clock_timestamp();
 select coalesce(sum(private.available_for(org,s.id,clock_timestamp())),0) into credits from core.sales s where s.org_id=org and s.person_id=person and s.center_id=center and s.state='active';
 -- The new conditions read every merged identity and only sales that are current now
 -- (started, entitlement account active, not frozen).
 members:=private.p07_person_members(org,person)||person;
 select coalesce(array_agg(distinct v.kind),'{}'),min(s.valid_until) into kinds,current_end from core.sales s join core.product_versions v on v.org_id=s.org_id and v.center_id=s.center_id and v.id=s.product_version_id
  where s.org_id=org and s.center_id=center and s.person_id=any(members) and private.sale_active_at(s,clock_timestamp());
 fields:=jsonb_build_object('last_attended_at',last_at,'entitlement_ends_at',end_at,'remaining_credits',credits,'lead_source',l.source,'lead_interest',l.interest,
  'active_student',exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=person and kind='student' and state='active'),'center_id',center,
  -- Whole days until the earliest current entitlement ends, counted up: 23 hours left is 1 day.
  'entitlement_days_left',case when current_end is not null then ceil(extract(epoch from current_end-clock_timestamp())/86400)::int end,
  'has_open_debt',exists(select 1 from private.debt_balance_facts f where f.org_id=org and f.center_id=center and f.person_id=any(members) and f.remaining_minor>0),
  'has_upcoming_reservation',exists(select 1 from core.reservations r join core.sessions s on s.org_id=r.org_id and s.id=r.session_id where r.org_id=org and r.center_id=center and r.person_id=any(members) and r.state='active' and s.state='planned' and s.starts_at>clock_timestamp()));
 for c in select value from jsonb_array_elements(coalesce(d->'all','[]')) loop if not private.segment_condition_holds(c,fields,kinds) then return false;end if;end loop;
 if jsonb_array_length(coalesce(d->'any','[]'))>0 and not exists(select 1 from jsonb_array_elements(d->'any') v(value) where private.segment_condition_holds(v.value,fields,kinds)) then return false;end if;
 return true;
end$$;

-- entitlement_kind asks whether the person holds an active entitlement of that kind.
create function private.segment_condition_holds(condition jsonb,fields jsonb,kinds text[]) returns boolean language sql immutable security invoker set search_path='' as $$
 select case when condition->>'field'='entitlement_kind' then case condition->>'operator'
   when 'eq' then condition->>'value'=any(kinds)
   when 'neq' then not(condition->>'value'=any(kinds))
   when 'in' then exists(select 1 from jsonb_array_elements_text(condition->'value') v where v=any(kinds))
   when 'is_null' then cardinality(kinds)=0 else false end
  else private.p05_segment_condition(condition,fields) end
$$;

create function private.segment_definition_validate(d jsonb) returns void language plpgsql immutable security invoker set search_path='' as $$
declare c jsonb;f text;op text;v jsonb;
begin
 if jsonb_typeof(d) is distinct from 'object' or coalesce(jsonb_array_length(d->'all'),0)+coalesce(jsonb_array_length(d->'any'),0)=0 then perform private.fail('VALIDATION_FAILED');end if;
 for c in select value from jsonb_array_elements(coalesce(d->'all','[]')||coalesce(d->'any','[]')) loop
  f:=c->>'field';op:=c->>'operator';v:=c->'value';
  if op<>'is_null' and not(c?'value') then perform private.fail('VALIDATION_FAILED');end if;
  if f='entitlement_days_left' and op<>'is_null' and not(op in ('eq','neq','lt','lte','gt','gte') and jsonb_typeof(v)='number' and (v#>>'{}')::numeric between 1 and 365 and (v#>>'{}')::numeric=trunc((v#>>'{}')::numeric)) then perform private.fail('VALIDATION_FAILED');end if;
  if f in ('has_open_debt','has_upcoming_reservation') and not(op in ('eq','neq') and jsonb_typeof(v)='boolean') then perform private.fail('VALIDATION_FAILED');end if;
  if f='entitlement_kind' and op<>'is_null' and not((op in ('eq','neq') and v#>>'{}' in ('credits','timed') and jsonb_typeof(v)='string')
   or (op='in' and jsonb_typeof(v)='array' and jsonb_array_length(v) between 1 and 2 and not exists(select 1 from jsonb_array_elements(v) e where e.value#>>'{}' not in ('credits','timed') or jsonb_typeof(e.value)<>'string'))) then perform private.fail('VALIDATION_FAILED');end if;
 end loop;
end$$;

-- Live candidate population for a definition in one execution center.
create function private.segment_definition_people(org uuid,center uuid,actor uuid,d jsonb) returns table(id uuid,created_at timestamptz,display_name text,matches boolean) language sql stable security invoker set search_path='' as $$
 select p.id,p.created_at,p.display_name,private.segment_definition_matches(org,center,p.id,d)
 from core.people p where p.org_id=org and p.state='active' and private.center_accessible(org,center) and private.is_manager(org,actor,center) and (
  exists(select 1 from core.center_relationships r where r.org_id=org and r.center_id=center and r.kind='student' and private.p07_same_person(org,r.person_id,p.id))
  or exists(select 1 from core.leads l where l.org_id=org and l.center_id=center and private.p07_same_person(org,l.person_id,p.id)))
$$;

-- Row summary for the segment list. The match count is live, only for the
-- execution center the actor manages; otherwise it is null.
create function private.segment_list_summary(org uuid,seg uuid,ec uuid,actor uuid) returns jsonb language sql stable security invoker set search_path='' as $$
 with used as(select a.id,a.name,x.enabled,a.created_at from core.automations a join private.p05_configuration_scopes x on x.org_id=a.org_id and x.entity_id=a.id
  where a.org_id=org and a.segment_id=seg and not private.automation_is_deleted(a.id) and ((x.center_id is null and private.is_org_reader(org,actor)) or (x.center_id is not null and private.center_accessible(org,x.center_id) and private.is_manager(org,actor,x.center_id))))
 select jsonb_build_object('execution_center_id',ec,
  'matched_count',case when ec is not null and private.center_accessible(org,ec) and private.is_manager(org,actor,ec) and exists(select 1 from core.segments s where s.org_id=org and s.id=seg and s.state='active')
   then (select count(*) from private.segment_definition_people(org,ec,actor,(select s.definition from core.segments s where s.org_id=org and s.id=seg)) p where p.matches) end,
  'using_automations',(select count(*) from used),
  'automations',coalesce((select jsonb_agg(jsonb_build_object('automation_id',u.id,'name',u.name,'enabled',u.enabled) order by u.created_at,u.id) from (select * from used order by created_at,id limit 3) u),'[]'))
$$;

revoke all on function private.segment_definition_matches(uuid,uuid,uuid,jsonb),private.segment_condition_holds(jsonb,jsonb,text[]),private.segment_definition_validate(jsonb),
 private.segment_definition_people(uuid,uuid,uuid,jsonb),private.segment_list_summary(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.segment_definition_matches(uuid,uuid,uuid,jsonb),private.segment_condition_holds(jsonb,jsonb,text[]),private.segment_definition_validate(jsonb),
 private.segment_definition_people(uuid,uuid,uuid,jsonb),private.segment_list_summary(uuid,uuid,uuid,uuid) to service_role;


-- Saved segments and workers use the shared evaluator, so the new fields apply everywhere.
CREATE OR REPLACE FUNCTION private.p05_segment_matches(org uuid, center uuid, person uuid, segment uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare d jsonb;
begin
 if segment is null then return true;end if;
 select s.definition into d from core.segments s join private.p05_configuration_scopes x on x.entity_id=s.id where s.org_id=org and s.id=segment and s.state='active' and (x.center_id is null or x.center_id=center);
 if d is null then return false;end if;
 return private.segment_definition_matches(org,center,person,d);
end$function$;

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

CREATE OR REPLACE FUNCTION private.p05_management(r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare ec uuid;op text:=r->>'operation';k jsonb:=r#>'{selector,key}';items jsonb;lim int:=coalesce((r#>>'{page,limit}')::int,50);cur jsonb;at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();token text;h text:=md5(jsonb_build_object('actor',actor,'request',r-'request_id'-'page')::text);
begin
 if r#>>'{selector,operation}' is distinct from op or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' or lim<1 or lim>200 then perform private.fail('VALIDATION_FAILED');end if;
 perform private.p05_access(op,r||k,org,center,actor,account);
 if op='segment_save_v1' then
  -- List rows summarise one execution center: the scope center, or an explicit one for organization segments.
  ec:=coalesce((k->>'execution_center_id')::uuid,(k#>>'{scope,center_id}')::uuid);
  if k#>>'{scope,center_id}' is not null and ec<>(k#>>'{scope,center_id}')::uuid then perform private.fail('VALIDATION_FAILED');end if;
  if k->>'execution_center_id' is not null then
   if not private.center_accessible(org,ec) then perform private.fail('NOT_FOUND');end if;
   if not private.is_manager(org,actor,ec) then perform private.fail('FORBIDDEN');end if;
  end if;
 end if;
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
 select coalesce(jsonb_agg(jsonb_build_object('operation',op,'entity',jsonb_build_object('type',subject,'id',id),'exists',true,'state',state,'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type',subject,'id',id),'version',version)),'as_of',asof,'current',jsonb_build_object('operation',op,'values',vals||case when subject='segments' then jsonb_build_object('list_summary',private.segment_list_summary(org,id,ec,actor)) else '{}'::jsonb end),'_at',created_at) order by created_at,id),'[]'::jsonb) into items from page;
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
  if view_name is null or view_name not in ('matches','automations','preview') then perform private.fail('VALIDATION_FAILED');end if;
  if view_name='preview' then
   -- Unsaved definition: validated like a save, evaluated live, never stored.
   if k?'segment_id' or execution_center is null then perform private.fail('VALIDATION_FAILED');end if;
   perform private.segment_definition_validate(k->'definition');
   if (c is not null and c<>execution_center) or not private.center_accessible(org,execution_center) then perform private.fail('NOT_FOUND');end if;
   if not private.is_manager(org,actor,execution_center) then perform private.fail('FORBIDDEN');end if;
  else
  select s.* into seg from core.segments s join private.p05_configuration_scopes x on x.org_id=s.org_id and x.entity_id=s.id
   where s.org_id=org and s.id=(k->>'segment_id')::uuid and x.center_id is not distinct from c;
  if seg.id is null then perform private.fail('NOT_FOUND');end if;
  if view_name='matches' then
   if seg.state<>'active' or execution_center is null or (c is not null and c<>execution_center) or not private.center_accessible(org,execution_center) then perform private.fail('NOT_FOUND');end if;
   if not private.is_manager(org,actor,execution_center) then perform private.fail('FORBIDDEN');end if;
  end if;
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
 if view_name in ('matches','preview') then
  with audience as materialized(select * from private.segment_definition_people(org,execution_center,actor,case when view_name='preview' then k->'definition' else seg.definition end)),page as (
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
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',stamp)||case when view_name in ('matches','preview') then jsonb_build_object('segment_summary',summary) when view_name='jobs' then jsonb_build_object('automation_queue_summary',summary) when view_name='run_preview' then jsonb_build_object('automation_run_preview',preview) when view_name='templates' then jsonb_build_object('automation_templates',templates) else '{}'::jsonb end;
end$function$;

commit;
