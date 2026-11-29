begin;

create function private.import_selected_rows(selection jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare sorted jsonb; distinct_count integer;
begin
 if jsonb_typeof(selection) is distinct from 'array' or jsonb_array_length(selection) not between 1 and 5000
 or exists(select 1 from jsonb_array_elements(selection) v where jsonb_typeof(v)<>'number' or v::text !~ '^[1-9][0-9]{0,3}$') then
  perform private.fail('VALIDATION_FAILED');
 end if;
 select jsonb_agg(n order by n),count(distinct n) into sorted,distinct_count
 from (select value::integer n from jsonb_array_elements_text(selection)) rows;
 if distinct_count<>jsonb_array_length(selection) or (sorted->>-1)::integer>5000 then perform private.fail('VALIDATION_FAILED');end if;
 return sorted;
end $$;

revoke all on function private.import_selected_rows(jsonb) from public, anon, authenticated;
grant execute on function private.import_selected_rows(jsonb) to service_role;

create function pg_temp.change_rule(body text, target regprocedure, old_text text, new_text text)
returns text language plpgsql as $change$
begin
 if array_length(string_to_array(body,old_text),1) <> 2 then
  raise exception 'Unexpected definition of % at %', target,left(old_text,96);
 end if;
 return replace(body,old_text,new_text);
end $change$;

create function private.permission_target_check(org uuid,center uuid,target uuid,permission text) returns void
language plpgsql stable set search_path='' as $$
begin
  if not private.has_role(org,target,'staff',center) and not private.has_role(org,target,'instructor',center) and not (permission='sale.discount' and private.is_manager(org,target,center)) then perform private.fail('ACCOUNT_LINK_REQUIRED');end if;
  if permission='reservation.capacity_override' and not private.has_role(org,target,'staff',center) then perform private.fail('FORBIDDEN');end if;
  if (permission)<>all(private.settable_team_permissions()) then perform private.fail('FORBIDDEN');end if;
end $$;

revoke all on function private.permission_target_check(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function private.permission_target_check(uuid,uuid,uuid,text) to service_role;

do $migration$
declare target regprocedure := 'private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$ if mutable then
  payload_digest$before$,
$after$ if p_operation='import_apply_v1' and r?'selected_row_numbers' then
  r:=jsonb_set(r,'{selected_row_numbers}',private.import_selected_rows(r->'selected_row_numbers'));
 end if;
 if mutable then
  payload_digest$after$);
 sql := pg_temp.change_rule(sql,target,
$before$ if mutable then
  payload_digest$before$,
$after$ if p_operation='permission_set_v1' then
  for entry in select value from jsonb_array_elements(case when r?'grants' then r->'grants' else jsonb_build_array(r) end) loop
   perform private.permission_target_check(org,center,(r->>'person_id')::uuid,entry->>'permission');
  end loop;
 end if;
 if mutable then
  payload_digest$after$);
 sql := pg_temp.change_rule(sql,target,
$before$  target:=(r->>'person_id')::uuid;
  if not private.has_role(org,target,'staff',center) and not private.has_role(org,target,'instructor',center) and not (r->>'permission'='sale.discount' and private.is_manager(org,target,center)) then perform private.fail('ACCOUNT_LINK_REQUIRED');end if;
  if r->>'permission'='reservation.capacity_override' and not private.has_role(org,target,'staff',center) then perform private.fail('FORBIDDEN');end if;
  if (r->>'permission')<>all(private.settable_team_permissions()) then perform private.fail('FORBIDDEN');end if;
  update core.people set version=version+1 where org_id=org and id=target and version=(r->>'expected_version')::bigint returning version into version_n;
  if not found then perform private.fail('VERSION_CONFLICT');end if;
  insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled) values(record_id,org,center,target,r->>'permission',(r->>'enabled')::bool)
  on conflict(org_id,center_id,person_id,permission) do update set enabled=excluded.enabled,version=core.permission_overrides.version+1 returning id into record_id;subject:='permission_overrides';
$before$,
$after$  target:=(r->>'person_id')::uuid;
  terms:=case when r?'grants' then r->'grants' else jsonb_build_array(jsonb_build_object('permission',r->'permission','enabled',r->'enabled')) end;
  if (r?'grants' and (r?'permission' or r?'enabled')) or jsonb_typeof(terms)<>'array'
   or jsonb_array_length(terms)<1 or jsonb_array_length(terms)<>(select count(distinct x->>'permission') from jsonb_array_elements(terms) x)
   then perform private.fail('VALIDATION_FAILED');end if;
  update core.people set version=version+1 where org_id=org and id=target and version=(r->>'expected_version')::bigint returning version into version_n;
  if not found then perform private.fail('VERSION_CONFLICT');end if;
  for entry in select value from jsonb_array_elements(terms) order by value->>'permission' loop
   if jsonb_typeof(entry->'enabled') is distinct from 'boolean' then perform private.fail('VALIDATION_FAILED');end if;
   insert into core.permission_overrides(id,org_id,center_id,person_id,permission,enabled)
    values(case when r?'grants' then private.new_id(p_ids,idx) else record_id end,org,center,target,entry->>'permission',(entry->>'enabled')::bool)
    on conflict(org_id,center_id,person_id,permission) do update set enabled=excluded.enabled,version=core.permission_overrides.version+1 returning id into record_id;
   if r?'grants' then
    insert into core.audit_events(id,org_id,actor_account_id,actor_person_id,action,subject_table,subject_id,operation_id,diff)
    values(private.new_id(p_ids,idx+1),org,actor.id,person,p_operation,'permission_overrides',record_id,operation_id,entry);
    idx:=idx+2;
   end if;
  end loop;
  if r?'grants' then record_id:=target;subject:='people';audit_delta:=jsonb_build_object('grants',terms);
  else subject:='permission_overrides';end if;
$after$);
 sql := pg_temp.change_rule(sql,target,
$before$ if p_operation='negative_limit_set_v1' and not private.personal_negative_limits_enabled$before$,
$after$ if p_operation='attendance_mark_v1' and r?'entries' then
  if r?'result' or r?'reservation_id' or r->>'session_id' is null or jsonb_typeof(r->'entries') is distinct from 'array'
   or jsonb_array_length(r->'entries') not between 1 and 200
   or jsonb_array_length(r->'entries')<>(select count(distinct (x->>'reservation_id')::uuid) from jsonb_array_elements(r->'entries') x)
   then perform private.fail('VALIDATION_FAILED');end if;
  for entry in select value from jsonb_array_elements(r->'entries') loop
   if entry-ARRAY['reservation_id','expected_version','result','reason']<>'{}'::jsonb or entry->>'expected_version' is null
    or entry->>'result' is null or (entry->>'result'='blocked') is distinct from (entry?'reason') then perform private.fail('VALIDATION_FAILED');end if;
   if entry->>'result'='blocked' then perform private.assert_operation_center_manager(cm);end if;
   perform private.starter_request_guard(case when entry->>'result'='blocked' then 'attendance_block_v1' else p_operation end,(r-'entries')||entry,org);
  end loop;
 end if;
 if p_operation='negative_limit_set_v1' and not private.personal_negative_limits_enabled$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.p06_import(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$   if jsonb_typeof(r->'selected_row_numbers') is distinct from 'array' or jsonb_array_length(r->'selected_row_numbers') not between 1 and 5000 or exists(select 1 from jsonb_array_elements(r->'selected_row_numbers') v where jsonb_typeof(v)<>'number' or v::text !~ '^[1-9][0-9]{0,3}$' or (v::text)::int>5000) then perform private.fail('VALIDATION_FAILED');end if;
   if r->'selected_row_numbers' is distinct from (select jsonb_agg(n order by n) from (select distinct value::int n from jsonb_array_elements_text(r->'selected_row_numbers')) s) or $before$,
$after$   if not r?'selected_row_numbers' or $after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.lesson_view(uuid,uuid,boolean)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$'revision',coalesce$before$,
$after$'attendance_window',private.attendance_window(s),'missing_reservation_ids',coalesce((
  select jsonb_agg(v.id order by v.id) from core.reservations v left join core.attendance_entries a on a.org_id=v.org_id and a.reservation_id=v.id
  where v.org_id=org and v.session_id=s.id and v.state='active' and coalesce(a.result,'unmarked')='unmarked'),'[]'::jsonb),
 'revision',coalesce$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.lesson_dispatch(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$  if op in('attendance_mark_v1','attendance_block_v1') then$before$,
$after$  if op='attendance_mark_v1' and r?'entries' then
   if s.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
   for row_data in select value from jsonb_array_elements(r->'entries') order by (value->>'reservation_id')::uuid loop
    result:=private.lesson_dispatch(case when row_data->>'result'='blocked' then 'attendance_block_v1' else op end,
      (r-'entries')||row_data||jsonb_build_object('session_id',s.id),org,center,account,person,operation,ids[idx-19:cardinality(ids)],aux);
    effects:=effects||jsonb_build_array(jsonb_build_object('type','reservations','id',result->'primary_id'));
    idx:=idx+1;
   end loop;
   select q.version into ver from core.sessions q where q.org_id=org and q.id=s.id;
   return jsonb_build_object('primary_id',s.id,'subject','sessions','audit',jsonb_build_object('entries',r->'entries'),
    'data',jsonb_build_object('operation_id',operation,'primary_id',s.id,'version',ver,'replayed',false,'related',effects));
  end if;
  if op in('attendance_mark_v1','attendance_block_v1') then$after$);
 sql := pg_temp.change_rule(sql,target,
$before$(private.lesson_limits(org,v.center_id,v.person_id,s.discipline_id)->>'reserved_deficit')::bigint+(private.lesson_limits(org,v.center_id,v.person_id,s.discipline_id)->>'consumed_deficit')::bigint$before$,
$after$(limits.value->>'reserved_deficit')::bigint+(limits.value->>'consumed_deficit')::bigint$after$);
 sql := pg_temp.change_rule(sql,target,
$before$ where v.org_id=org and v.id in(select (x->>'reservation_id')::uuid from jsonb_array_elements(affected) x)),'{}'::jsonb)$before$,
$after$ cross join lateral (select private.lesson_limits(org,v.center_id,v.person_id,s.discipline_id) value offset 0) limits where v.org_id=org and v.id in(select (x->>'reservation_id')::uuid from jsonb_array_elements(affected) x)),'{}'::jsonb)$after$);
 execute sql;
end $migration$;

drop function pg_temp.change_rule(text,regprocedure,text,text);

notify pgrst, 'reload schema';

commit;
