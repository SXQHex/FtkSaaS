CREATE OR REPLACE FUNCTION private.execute_schedule_operation(p_operation text, r jsonb, org uuid, center uuid, person uuid, actor_account uuid, record_id uuid, operation_id uuid, p_ids uuid[], p_aux jsonb, cm boolean, org_reader boolean, trace uuid, cancel_session_id uuid, p_actor_auth_id uuid, p_session_id uuid)
 RETURNS private.operation_result
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
 idx int:=20;
 version_n bigint:=1;
 subject text:='organizations';
 out jsonb;
 entry jsonb;
 row_record record;
 ses core.sessions;
 selected uuid;
 preview core.previews;
 preview_data private.preview_payloads;
 dependencies jsonb;
 token text;
 scope_hash text;
 audit_delta jsonb;
 schedule_plan jsonb;
 schedule_rows jsonb;
 schedule_blockers jsonb;
 schedule_error_detail text;
 schedule_requirement jsonb;
 schedule_class uuid;
 desired_state text;
 assignment_row core.class_assignments;
 duty_row core.session_assignments;
 proposal jsonb;
 before_rows jsonb;
 terms jsonb;
begin
 case p_operation
 when 'session_get_v1','calendar_get_v1','reservation_list_v1' then
  if not exists(select 1 from core.centers c where c.org_id=org and (center is null or c.id=center) and private.schedule_scope(org,person,c.id)) then perform private.fail('FORBIDDEN');end if;
  if p_operation='session_get_v1' then
   select * into ses from core.sessions s where s.org_id=org and s.id=(r->>'session_id')::uuid and (center is null or s.center_id=center);
   if not found or not private.session_readable(org,person,ses.id) then perform private.fail('NOT_FOUND');end if;
   out:=private.schedule_session_view(org,ses.id,org_reader or private.is_manager(org,person,ses.center_id));
   if r->'include_center_id'='true'::jsonb then
    out:=out||jsonb_build_object('center_id',ses.center_id);
   end if;
   if r->'include_series'='true'::jsonb then
    out:=out||jsonb_build_object('series',private.session_series(ses));
   end if;
   if coalesce((r->>'include_work_calendar_exception')::boolean,false) then if not (org_reader or private.is_manager(org,person,ses.center_id)) then perform private.fail('FORBIDDEN');end if;out:=out||jsonb_build_object('work_calendar_exception',ses.work_calendar_exception);end if;
   out:=out||private.session_management_attention(org,ses.id,person);
   out:=out||jsonb_build_object('shared_participants',private.session_shared_participants(org,ses.id,person));
  else
   if r->>'session_id' is not null and not exists(select 1 from core.sessions s where s.org_id=org and s.id=(r->>'session_id')::uuid and (center is null or s.center_id=center) and private.session_readable(org,person,s.id)) then perform private.fail('NOT_FOUND');end if;
   out:=private.schedule_page(p_operation,case when p_operation='calendar_get_v1' then r||jsonb_build_object('_calendar_preferences',private.calendar_preference_context(r,org,actor_account,person)) else r end,org,person,center);
  end if;

 when 'class_save_v1' then
  perform private.class_waitlist_change(r,org,center);
  if coalesce((r->>'external_open')::bool,false) then perform private.require_feature(org,'F11');end if;
  if not exists(select 1 from core.center_disciplines where org_id=org and center_id=center and discipline_id=(r->>'discipline_id')::uuid and state='active') then perform private.fail('NOT_FOUND');end if;
  if r->>'class_id' is null then insert into core.classes(id,org_id,center_id,name,discipline_id,external_open,state,waitlist_enabled) values(record_id,org,center,r->>'name',(r->>'discipline_id')::uuid,(r->>'external_open')::bool,'active',coalesce((r->>'waitlist_enabled')::boolean,false));
  else record_id:=(r->>'class_id')::uuid;update core.classes set name=r->>'name',external_open=(r->>'external_open')::bool,waitlist_enabled=coalesce((r->>'waitlist_enabled')::boolean,waitlist_enabled),version=version+1 where org_id=org and center_id=center and id=record_id and discipline_id=(r->>'discipline_id')::uuid and version=(r->>'expected_version')::bigint returning version into version_n;if not found then perform private.fail('VERSION_CONFLICT');end if;
  end if;subject:='classes';

 when 'session_create_v1' then
  if not r?'capacity' then
   r:=r||jsonb_build_object('capacity',private.studio_capacity(org,center,(r->>'discipline_id')::uuid,r->>'format',r->'resources'));
  end if;
  if not private.is_manager(org,person,center) then perform private.staff_session_capacity(p_operation,r,org,center);end if;
  if r->>'format'='private' then perform private.require_feature(org,'F09');end if;
  if exists(select 1 from jsonb_array_elements(r->'assignments') a where a->>'agreement_id' is not null) then perform private.require_feature(org,'F20');end if;
  schedule_rows:=jsonb_build_array(jsonb_build_object('id',record_id,'class_id',r->'class_id','center_id',center,'discipline_id',r->'discipline_id','format',r->'format',
   'starts_at',r#>'{interval,starts_at}','ends_at',r#>'{interval,ends_at}','nominal',r#>'{capacity,nominal}','maximum',r#>'{capacity,maximum}','category_capacities',r#>'{capacity,categories}','resources',r->'resources',
   'assignments',private.schedule_defaults(org,(r->>'class_id')::uuid,r->'assignments',coalesce((r->>'inherit_class_assignments')::bool,true)),
   'assignment_mode',case when coalesce((r->>'inherit_class_assignments')::bool,true) then 'inherit' else 'explicit' end,'_touch',true));
  schedule_rows:=private.schedule_validate(org,center,private.schedule_work_calendar_rows(org,center,person,schedule_rows,r));
  idx:=private.schedule_write(org,schedule_rows,p_ids,idx);subject:='sessions';

 when 'reservation_create_v1','reservation_capacity_override_v1' then
  audit_delta:=private.create_session_reservation(p_operation,r,org,center,person,cm,record_id,operation_id,p_ids,idx);
  subject:='reservations';

 when 'reservation_cancel_v1' then
  record_id:=(r->>'reservation_id')::uuid;
  version_n:=private.cancel_session_reservation(org,center,cancel_session_id,r,operation_id,p_ids,idx);
  subject:='reservations';

 when 'room_save_v1' then
  if not r?'capacity' then
   if r->>'room_id' is not null then perform private.fail('VALIDATION_FAILED');end if;
   r:=r||'{"capacity":10}'::jsonb;
  end if;
  if center is null then perform private.fail('FORBIDDEN');end if;
  if (r->>'capacity')::bigint<0 then perform private.fail('VALIDATION_FAILED');end if;
  if r->>'room_id' is null then
   if r ? 'expected_version' then perform private.fail('VERSION_CONFLICT');end if;
   insert into core.rooms(id,org_id,center_id,name,state,capacity,description,location,usage_preference) values(record_id,org,center,r->>'name',coalesce(r->>'state','active'),(r->>'capacity')::bigint,coalesce(r->>'description',''),coalesce(r->>'location',''),coalesce(r->>'usage_preference','both'));
  else
   record_id:=(r->>'room_id')::uuid;
   select * into row_record from core.rooms where org_id=org and center_id=center and id=record_id for update;
   if not found then perform private.fail('NOT_FOUND');end if;
   if row_record.state<>'active' and not r?'state' then perform private.fail('VALIDATION_FAILED');end if;
   if r->>'state'='inactive' and (private.room_deactivation_effects(org,center,record_id)->>'count')::bigint>0 then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
   if exists(select 1 from core.resource_bookings b join core.sessions s on s.org_id=b.org_id and s.id=b.session_id where b.org_id=org and b.center_id=center and b.resource_id=record_id and b.resource_kind='room' and b.state='active' and s.state='planned' and (s.nominal>(r->>'capacity')::bigint or private.capacity_holds(org,s.id)>(r->>'capacity')::bigint)) then perform private.fail('CAPACITY_FULL');end if;
   perform private.event_room_capacity_guard(org,center,record_id,(r->>'capacity')::bigint);
   audit_delta:=jsonb_build_object('before',jsonb_build_object('name',row_record.name,'capacity',row_record.capacity,'state',row_record.state,'description',row_record.description,'location',row_record.location));
   update core.rooms set usage_preference=coalesce(r->>'usage_preference',usage_preference),name=r->>'name',capacity=(r->>'capacity')::bigint,state=coalesce(r->>'state',state),description=coalesce(r->>'description',description),location=coalesce(r->>'location',location),version=version+1 where org_id=org and center_id=center and id=record_id and version=(r->>'expected_version')::bigint returning version into version_n;
   if not found then perform private.fail('VERSION_CONFLICT');end if;
  end if;
  audit_delta:=coalesce(audit_delta,'{}'::jsonb)||jsonb_build_object('after',jsonb_build_object('name',r->>'name','capacity',r->'capacity','state',(select state from core.rooms where id=record_id),'description',(select description from core.rooms where id=record_id),'location',(select location from core.rooms where id=record_id)));subject:='rooms';

 when 'availability_save_v1' then
 if r->>'action'='retire' then
  terms:=private.availability_lifecycle(p_operation,r,org,center,person);record_id:=(terms->>'primary_id')::uuid;version_n:=(terms->>'version')::bigint;subject:=terms->>'subject';audit_delta:=terms->'audit';
 else
  perform private.assert_resource(org,center,r#>>'{resource,kind}',(r#>>'{resource,id}')::uuid);
  if (r#>>'{rule,local_start}')!~'^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$' or (r#>>'{rule,local_end}')!~'^(([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]|24:00:00)$'
   or r#>>'{rule,local_start}'>=r#>>'{rule,local_end}' or (r#>>'{rule,valid_until}')::date<=(r#>>'{rule,valid_from}')::date then perform private.fail('VALIDATION_FAILED');end if;
  if r->>'rule_id' is null then
   if r ? 'expected_version' then perform private.fail('VERSION_CONFLICT');end if;
   insert into core.availability_rules(id,org_id,center_id,resource_kind,resource_id,weekdays,local_start,local_end,valid_from,valid_until)
   values(record_id,org,center,r#>>'{resource,kind}',(r#>>'{resource,id}')::uuid,array(select jsonb_array_elements_text(r#>'{rule,weekdays}')::bigint),r#>>'{rule,local_start}',r#>>'{rule,local_end}',(r#>>'{rule,valid_from}')::date,(r#>>'{rule,valid_until}')::date);
  else
   record_id:=(r->>'rule_id')::uuid;
   select * into row_record from core.availability_rules where org_id=org and center_id=center and id=record_id and resource_kind=r#>>'{resource,kind}' and resource_id=(r#>>'{resource,id}')::uuid for update;
   if not found then perform private.fail('NOT_FOUND');end if;
   if row_record.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
   if row_record.state<>'active' then perform private.fail('INVALID_STATE_TRANSITION');end if;
   audit_delta:=jsonb_build_object('before',to_jsonb(row_record),'after',r->'rule');
   update core.availability_rules set weekdays=array(select jsonb_array_elements_text(r#>'{rule,weekdays}')::bigint),local_start=r#>>'{rule,local_start}',local_end=r#>>'{rule,local_end}',valid_from=(r#>>'{rule,valid_from}')::date,valid_until=(r#>>'{rule,valid_until}')::date,version=version+1 where id=record_id returning version into version_n;
  end if;subject:='availability_rules';
 end if;

 when 'availability_exception_save_v1' then
  if r->>'action'='cancel' then
   terms:=private.availability_lifecycle(p_operation,r,org,center,person);record_id:=(terms->>'primary_id')::uuid;
   version_n:=(terms->>'version')::bigint;subject:=terms->>'subject';audit_delta:=terms->'audit';
  else
   terms:=private.studio_exception(org,center,person,r,record_id,operation_id);
   record_id:=(terms->>'primary_id')::uuid;version_n:=(terms->>'version')::bigint;
   subject:='availability_exceptions';audit_delta:=terms-'primary_id'-'version';
  end if;
 when 'program_preview_v1','session_change_preview_v1' then
  if exists(select 1 from jsonb_array_elements(coalesce(r#>'{schedule,assignments}',r#>'{patch,assignments}','[]'::jsonb)) a where a->>'agreement_id' is not null) then perform private.require_feature(org,'F20');end if;
  if p_operation='session_change_preview_v1' and r#>'{patch,assignments}' is not null then perform private.require_feature(org,'F13');end if;
  if p_operation='program_preview_v1' then schedule_plan:=private.schedule_build_program(org,center,r,p_ids);
  elsif r#>'{patch,assignments}' is not null and not private.is_manager(org,person,center) then
   schedule_plan:=private.schedule_build_change(org,center,jsonb_set(r,'{patch,assignments}',private.staff_duty_terms(org,(r->>'session_id')::uuid,r#>'{patch,assignments}')));
  else schedule_plan:=private.schedule_build_change(org,center,r);end if;
  schedule_class:=(schedule_plan->>'class_id')::uuid;schedule_rows:=schedule_plan->'rows';schedule_blockers:='[]';
  if not private.is_manager(org,person,center) then
   perform private.staff_special_offer_guard(org,(x->>'id')::uuid,x->'assignments') from jsonb_array_elements(schedule_rows) x;
  end if;
  begin schedule_rows:=private.schedule_validate(org,center,private.schedule_work_calendar_rows(org,center,person,schedule_rows,r));schedule_plan:=jsonb_set(schedule_plan,'{rows}',schedule_rows);
  exception when sqlstate 'P0001' then
   schedule_blockers:=jsonb_build_array(jsonb_build_object('code',SQLERRM,'retryable',false,'trace_id',trace));
   if SQLERRM='POLICY_NOT_CONFIGURED' then
    get stacked diagnostics schedule_error_detail=PG_EXCEPTION_DETAIL;
    schedule_requirement:=private.schedule_configuration_requirement(schedule_error_detail);
   end if;
  end;
  dependencies:=private.schedule_dependencies(org,center,actor_account,schedule_class,schedule_rows);
  scope_hash:=md5(jsonb_build_object('actor',actor_account,'org',org,'center',center,'operation',p_operation,'request',r-'request_id')::text);
  token:=p_aux->>'token';if token is null then perform private.fail('INTEGRITY_VIOLATION');end if;
  select coalesce(jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','sessions','id',n->'id'),'action',case when p_operation='program_preview_v1' then 'create' else 'adjust' end,'quantity',1) order by n->>'starts_at',n->>'id'),'[]'::jsonb) into entry from jsonb_array_elements(schedule_rows) n;
  out:=jsonb_build_object('id',record_id,'token',token,'scope_hash',scope_hash,'dependencies',dependencies,'effects',entry,'blockers',schedule_blockers,'expires_at',clock_timestamp()+interval '15 minutes',
   'sessions',private.schedule_preview_rows(schedule_rows),'class_assignments',private.schedule_class_views(org,schedule_class));
  if not private.is_manager(org,person,center) then
   out:=jsonb_set(out,'{sessions}',coalesce((select jsonb_agg(jsonb_set(x,'{assignments}',private.duties_without_pay(x->'assignments')) order by n)
    from jsonb_array_elements(out->'sessions') with ordinality t(x,n)),'[]'::jsonb));
  end if;
  if schedule_requirement is not null then out:=out||jsonb_build_object('configuration_requirement',schedule_requirement);end if;
  if p_operation='session_change_preview_v1' then out:=out||jsonb_build_object('notify_member_count',
   case when r->'notify_members' is distinct from 'false'::jsonb then private.session_change_notify_count(org,center,person,schedule_rows) else 0 end);end if;
  if schedule_class is not null then out:=out||jsonb_build_object('class_version',(select version from core.classes where org_id=org and id=schedule_class));end if;
  insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state)
   values(record_id,org,actor_account,replace(p_operation,'_preview_','_apply_'),scope_hash,dependencies,out-'token','current');
  insert into private.preview_payloads(preview_id,payload,expires_at,token_hash)
   values(record_id,jsonb_build_object('center_id',center,'plan',schedule_plan,'request',r),(out->>'expires_at')::timestamptz,encode(extensions.digest(token,'sha256'),'hex'));

 when 'program_apply_v1','session_change_apply_v1' then
  select * into preview from core.previews where org_id=org and id=(r#>>'{preview,id}')::uuid for update;
  select * into preview_data from private.preview_payloads where preview_id=preview.id;
  if preview.id is null or preview.operation<>p_operation or preview.actor_account_id<>actor_account or preview.state<>'current' or preview_data.expires_at<=clock_timestamp()
   or preview_data.token_hash is distinct from encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex') or (preview_data.payload->>'center_id')::uuid is distinct from center then perform private.fail('PREVIEW_STALE');end if;
  schedule_plan:=preview_data.payload->'plan';schedule_rows:=schedule_plan->'rows';schedule_class:=(schedule_plan->>'class_id')::uuid;
  if private.schedule_dependencies(org,center,actor_account,schedule_class,schedule_rows)<>preview.dependencies then perform private.fail('PREVIEW_STALE');end if;
  if jsonb_array_length(preview.result->'blockers')>0 then perform private.fail(preview.result#>>'{blockers,0,code}');end if;
  schedule_rows:=private.schedule_validate(org,center,private.schedule_work_calendar_rows(org,center,person,schedule_rows,preview_data.payload->'request'));
  if not private.is_manager(org,person,center) then
   perform private.staff_special_offer_guard(org,(x->>'id')::uuid,x->'assignments') from jsonb_array_elements(schedule_rows) x;
  end if;
  before_rows:=private.schedule_before(org,schedule_rows);
  if p_operation='program_apply_v1' then
   record_id:=(schedule_plan->>'program_id')::uuid;
   insert into core.program_versions(id,org_id,center_id,class_id,weekdays,local_start,duration_minutes,starts_on,ends_on,state,timezone,spec_snapshot)
    values(record_id,org,center,schedule_class,array(select jsonb_array_elements_text(schedule_plan#>'{spec,weekdays}')::bigint),schedule_plan#>>'{spec,local_start}',(schedule_plan#>>'{spec,duration_minutes}')::bigint,
    (schedule_plan#>>'{spec,starts_on}')::date,(schedule_plan#>>'{spec,ends_on}')::date,'active',schedule_plan->>'timezone',schedule_plan->'spec');subject:='program_versions';
  else record_id:=((schedule_rows->0)->>'id')::uuid;subject:='sessions';end if;
  idx:=private.schedule_write(org,schedule_rows,p_ids,idx);
  if p_operation='session_change_apply_v1' then
   select version into version_n from core.sessions where org_id=org and id=record_id;
   if (preview_data.payload#>'{request,notify_members}') is distinct from 'false'::jsonb then
    idx:=private.session_change_participant_notices(org,center,person,operation_id,before_rows,p_ids,idx);
   end if;
  end if;
  audit_delta:=jsonb_build_object('before',before_rows,'after',schedule_rows,'request',preview_data.payload->'request');
  update core.previews set state='applied',version=version+1 where id=preview.id;
  select coalesce(jsonb_agg(jsonb_build_object('type','sessions','id',n->'id') order by n->>'id'),'[]'::jsonb) into entry from jsonb_array_elements(schedule_rows) n;
  out:=jsonb_build_object('operation_id',operation_id,'primary_id',record_id,'version',version_n,'replayed',false,'related',entry);

 when 'session_capacity_set_v1','session_assignment_set_v1' then
  select * into ses from core.sessions where org_id=org and center_id=center and id=(r->>'session_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;
  if ses.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  proposal:=private.schedule_snapshot(org,ses.id);before_rows:=jsonb_build_array(proposal);
  if p_operation='session_capacity_set_v1' then
   if length(btrim(r->>'reason'))=0 then perform private.fail('VALIDATION_FAILED');end if;
   proposal:=proposal||jsonb_build_object('nominal',r#>'{capacity,nominal}','maximum',r#>'{capacity,maximum}','category_capacities',r#>'{capacity,categories}','_capacity_touch',true);
  else
   desired_state:=coalesce(r->>'state','active');
   select * into duty_row from core.session_assignments a where a.org_id=org and a.session_id=ses.id and a.person_id=(r->>'person_id')::uuid and a.duty=r->>'duty' order by created_at desc,id desc limit 1;
   if desired_state='inactive' and r?'offer_terms' then perform private.fail('VALIDATION_FAILED');end if;
   update private.instructor_offers z set state='superseded',version=z.version+1
     where desired_state='inactive' and r->>'duty'='instructor' and z.org_id=org and z.center_id=center and z.state='pending' and z.person_id=(r->>'person_id')::uuid
      and z.sessions @> jsonb_build_array(jsonb_build_object('session_id',ses.id));
   if desired_state='inactive' and not found and duty_row.id is null and not exists(select 1 from jsonb_array_elements(proposal->'assignments') a where (a->>'person_id')::uuid=(r->>'person_id')::uuid and a->>'duty'=r->>'duty') then perform private.fail('NOT_FOUND');end if;
   select coalesce(jsonb_agg(a order by a->>'person_id',a->>'duty'),'[]'::jsonb) into entry from jsonb_array_elements(proposal->'assignments') a where not ((a->>'person_id')::uuid=(r->>'person_id')::uuid and a->>'duty'=r->>'duty');
   if desired_state='active' then entry:=entry||jsonb_build_array(jsonb_build_object('person_id',r->'person_id','duty',r->'duty','agreement_id',r->'agreement_id')||
    case when r?'offer_terms' then jsonb_build_object('offer_terms',r->'offer_terms') else '{}'::jsonb end);end if;
   if not private.is_manager(org,person,center) then entry:=private.staff_duty_terms(org,ses.id,entry);end if;
   proposal:=proposal||jsonb_build_object('assignments',entry,'_touch',true);
   if ses.assignment_mode='legacy' then proposal:=jsonb_set(proposal,'{assignment_mode}','"inherit"');end if;
  end if;
  schedule_rows:=private.schedule_validate(org,center,private.schedule_work_calendar_rows(org,center,person,jsonb_build_array(proposal),r));idx:=private.schedule_write(org,schedule_rows,p_ids,idx);
  if p_operation='session_assignment_set_v1' and desired_state='inactive' then
   if duty_row.id is null then
    -- A legacy class-only duty has no physical row to retain as an explicit tombstone.
    insert into core.session_assignments(id,org_id,center_id,session_id,person_id,duty,state,origin_class_assignment_id)
     values(private.new_id(p_ids,idx),org,center,ses.id,(r->>'person_id')::uuid,r->>'duty','inactive',null);idx:=idx+1;
   else
    update core.session_assignments set origin_class_assignment_id=null where org_id=org and session_id=ses.id and person_id=(r->>'person_id')::uuid and duty=r->>'duty' and state='inactive';
   end if;
  end if;
  record_id:=ses.id;select version into version_n from core.sessions where org_id=org and id=record_id;subject:='sessions';
  audit_delta:=jsonb_build_object('before',before_rows,'after',schedule_rows);

 when 'class_assignment_set_v1' then
  schedule_class:=(r->>'class_id')::uuid;
  if not exists(select 1 from core.classes c where c.org_id=org and c.center_id=center and c.id=schedule_class and c.state='active') then perform private.fail('NOT_FOUND');end if;
  perform private.assert_resource(org,center,'person',(r->>'person_id')::uuid);
  desired_state:=coalesce(r->>'state','active');
  select * into assignment_row from core.class_assignments a where a.org_id=org and a.class_id=schedule_class and a.person_id=(r->>'person_id')::uuid and a.duty=r->>'duty' for update;
  if found then
   if assignment_row.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
   record_id:=assignment_row.id;
   update core.class_assignments set state=desired_state,version=version+1 where org_id=org and id=record_id returning version into version_n;
  else
   if r ? 'expected_version' then perform private.fail('VERSION_CONFLICT');end if;
   if desired_state='inactive' then perform private.fail('NOT_FOUND');end if;
   insert into core.class_assignments(id,org_id,center_id,class_id,person_id,duty,state) values(record_id,org,center,schedule_class,(r->>'person_id')::uuid,r->>'duty','active');
  end if;
  schedule_rows:='[]';
  for ses in select * from core.sessions s where s.org_id=org and s.center_id=center and s.class_id=schedule_class and s.state='planned' and s.attendance_state='open' and s.actual_started_at is null and s.starts_at>clock_timestamp() and s.assignment_mode<>'explicit' order by s.id for update loop
   select * into duty_row from core.session_assignments a where a.org_id=org and a.session_id=ses.id and a.person_id=(r->>'person_id')::uuid and a.duty=r->>'duty' order by a.created_at desc,a.id desc limit 1;
   if duty_row.id is not null and duty_row.origin_class_assignment_id is null then continue;end if;
   proposal:=private.schedule_snapshot(org,ses.id);
   select coalesce(jsonb_agg(a order by a->>'person_id',a->>'duty'),'[]'::jsonb) into entry from jsonb_array_elements(proposal->'assignments') a where not ((a->>'person_id')::uuid=(r->>'person_id')::uuid and a->>'duty'=r->>'duty');
   if desired_state='active' then entry:=entry||jsonb_build_array(jsonb_build_object('person_id',r->'person_id','duty',r->'duty','origin_class_assignment_id',record_id));end if;
   proposal:=proposal||jsonb_build_object('assignments',entry,'assignment_mode','inherit','_touch',true);
   schedule_rows:=schedule_rows||jsonb_build_array(proposal);
  end loop;
  before_rows:=private.schedule_before(org,schedule_rows);schedule_rows:=private.schedule_validate(org,center,private.schedule_work_calendar_rows(org,center,person,schedule_rows,r));
  idx:=private.schedule_write(org,schedule_rows,p_ids,idx);
  update core.classes set version=version+1 where org_id=org and id=schedule_class;
  subject:='class_assignments';audit_delta:=jsonb_build_object('before',to_jsonb(assignment_row),'after',r,'sessions_before',before_rows,'sessions_after',schedule_rows);
  select coalesce(jsonb_agg(jsonb_build_object('type','sessions','id',n->'id') order by n->>'id'),'[]'::jsonb) into entry from jsonb_array_elements(schedule_rows) n;
  out:=jsonb_build_object('operation_id',operation_id,'primary_id',record_id,'version',version_n,'replayed',false,'related',entry);

 when 'negative_limits_get_v1','negative_limit_set_v1','reservation_impact_preview_v1','reservation_impact_apply_v1',
 'attendance_get_v1','attendance_mark_v1','attendance_block_v1','attendance_close_v1','attendance_correct_preview_v1','attendance_correct_apply_v1' then
  terms:=private.lesson_dispatch(p_operation,r,org,center,actor_account,person,operation_id,p_ids,p_aux);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';audit_delta:=terms->'audit';
  if terms#>>'{audit,request,reason}' is not null then r:=r||jsonb_build_object('reason',terms#>>'{audit,request,reason}');end if;

 when 'attendance_start_v1' then
  version_n:=private.lesson_start(org,center,r);record_id:=(r->>'session_id')::uuid;subject:='sessions';
  out:=jsonb_build_object('operation_id',operation_id,'primary_id',record_id,'version',version_n,'replayed',false,'related','[]'::jsonb);

 when 'lesson_request_create_v1','lesson_request_withdraw_v1','lesson_request_reject_v1','lesson_request_offer_alternative_v1','lesson_request_accept_alternative_v1','lesson_request_approve_v1' then
  out:=private.p01_request_command(p_operation,r,org,center,person,p_actor_auth_id,p_session_id,operation_id,p_ids);
  record_id:=(out->>'primary_id')::uuid;subject:='lesson_requests';

 when 'waitlist_join_v1','waitlist_leave_v1','seat_offer_accept_v1','seat_offer_reject_v1' then
  out:=private.p01_wait_command(p_operation,r,org,center,p_actor_auth_id,p_session_id,operation_id,p_ids,person,cm);
  record_id:=(out->>'primary_id')::uuid;subject:=case when p_operation like 'seat_offer_%' then 'seat_offers' else 'waitlist_entries' end;

 when 'series_membership_preview_v1','series_membership_apply_v1' then
  terms:=private.series_membership_dispatch(p_operation,r,org,center,actor_account,operation_id,p_ids,p_aux);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';version_n:=(terms->>'version')::bigint;audit_delta:=terms->'audit';
  if terms->>'reason' is not null then r:=r||jsonb_build_object('reason',terms->>'reason');end if;
 when 'session_cancel_preview_v1','session_cancel_apply_v1','replacement_session_create_v1' then
  if p_operation='replacement_session_create_v1' and not private.is_manager(org,person,center) then perform private.staff_session_capacity(p_operation,r,org,center);end if;
  terms:=private.p02_session_dispatch(p_operation,r,org,center,actor_account,person,operation_id,p_ids,p_aux);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';version_n:=(terms->>'version')::bigint;audit_delta:=terms->'audit';
  if terms->>'reason' is not null then r:=r||jsonb_build_object('reason',terms->>'reason');end if;
 else perform private.fail('NOT_FOUND');
 end case;
 if p_operation in ('session_get_v1','calendar_get_v1') and coalesce((r->>'include_room_labels')::bool,false) then
  if p_operation='session_get_v1' then
   terms:=private.assigned_session_room_labels(org,person,(out->>'id')::uuid);
   if terms is not null then out:=out||jsonb_build_object('room_labels',terms);end if;
  else
   select coalesce(jsonb_agg(x||case when labels is not null then jsonb_build_object('room_labels',labels) else '{}'::jsonb end order by n),'[]')
    into terms from jsonb_array_elements(out->'items') with ordinality t(x,n)
    cross join lateral (select case when x->>'type'='session' then private.assigned_session_room_labels(org,person,(x->>'id')::uuid) end labels) q;
   out:=jsonb_set(out,'{items}',terms);
  end if;
 end if;
 return row(out,record_id,version_n,subject,audit_delta,r,center,person)::private.operation_result;
end
$function$;
