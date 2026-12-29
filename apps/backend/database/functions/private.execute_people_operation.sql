CREATE OR REPLACE FUNCTION private.execute_people_operation(p_operation text, r jsonb, org uuid, center uuid, person uuid, actor_account uuid, record_id uuid, operation_id uuid, p_ids uuid[], p_aux jsonb, cm boolean, org_reader boolean, initial_invitation_id uuid, verified_email text)
 RETURNS private.operation_result
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
 student_usage bigint;
 idx int:=20;
 version_n bigint:=1;
 subject text:='organizations';
 out jsonb;
 entry jsonb;
 target uuid;
 linked uuid;
 inv core.invitations;
 limit_n bigint;
 selected uuid;
 token text;
 audit_delta jsonb;
 cancel_at timestamptz;
 terms jsonb;
 role_name text;
begin
 case p_operation
 when 'person_get_v1' then
  out:=private.person_detail_read(r,org,center,person,cm,org_reader);

 when 'people_list_v1' then
  out:=private.people_list_read(r,org,center,person,cm,org_reader);

 when 'center_manager_assign_v1','manager_self_assign_center_v1','org_manager_assign_v1','role_assign_v1' then
  if p_operation='role_assign_v1' and r->>'role'='staff' then perform private.require_feature(org,'F05');end if;
  if p_operation='manager_self_assign_center_v1' then center:=(r->>'target_center_id')::uuid;target:=person;role_name:='center_manager';perform private.assert_center(org,center);
  elsif p_operation='center_manager_assign_v1' then target:=(r->>'person_id')::uuid;role_name:='center_manager';
  elsif p_operation='org_manager_assign_v1' then target:=(r->>'person_id')::uuid;role_name:='org_manager';center:=null;
  else target:=(r->>'person_id')::uuid;role_name:=r->>'role';center:=coalesce((r#>>'{scope,center_id}')::uuid,center);
   if role_name not in ('staff','instructor','assistant','student') then perform private.fail('FORBIDDEN');end if;
  end if;
  select id into linked from core.account_links where org_id=org and person_id=target and state='active' and verified_at is not null;
  if role_name='center_manager' and center is null then perform private.fail('VALIDATION_FAILED');end if;
  if linked is null then
   if p_operation not in ('role_assign_v1','center_manager_assign_v1') or center is null
    or role_name not in ('center_manager','staff','instructor') then perform private.fail('ACCOUNT_LINK_REQUIRED');end if;
   select i.* into inv from core.invitations i join core.people p on p.org_id=i.org_id and p.id=i.person_id
    where i.org_id=org and i.center_id=center and i.person_id=target and i.state='pending'
     and i.expires_at>clock_timestamp() and p.state='active'
    order by i.created_at desc,i.id desc limit 1;
   if not found then perform private.fail('ACCOUNT_LINK_REQUIRED');end if;
   if role_name='instructor' then
    select a.id,a.version into selected,version_n from core.role_assignments a
     where a.org_id=org and a.scope_center_id=center and a.person_id=target
      and a.role='instructor' and a.state='active' and a.account_link_id is null;
    record_id:=coalesce(selected,record_id);version_n:=coalesce(version_n,1);
   end if;
   insert into private.pending_team_invitation_roles(invitation_id,role,assignment_id,assigned_by_account_id)
    values(inv.id,role_name,record_id,actor_account) on conflict do nothing;
   if not found then perform private.fail('INVALID_STATE_TRANSITION');end if;
  else
  if role_name='instructor' and exists(select 1 from core.role_assignments a where a.org_id=org and a.scope_center_id=center and a.person_id=target and a.role='instructor' and a.state='active' and a.account_link_id is null) then
   update core.role_assignments a set account_link_id=linked,version=a.version+1 where a.org_id=org and a.scope_center_id=center and a.person_id=target and a.role='instructor' and a.state='active' and a.account_link_id is null returning a.id,a.version into record_id,version_n;
  else
   insert into core.role_assignments(id,org_id,person_id,role,scope_center_id,state,account_link_id) values(record_id,org,target,role_name,center,'active',linked);
   if role_name='staff' then
    perform private.apply_default_staff_permissions(org,center,target,record_id,p_ids,idx);
    audit_delta:=private.new_staff_permissions(org,center,target);
   end if;
  end if;
  end if;
  subject:='role_assignments';

 when 'role_revoke_preview_v1' then
  if r->>'role'='center_manager' then
   out:=private.center_manager_revoke_preview(r,org,center,actor_account,p_ids,p_aux);
  elsif exists(select 1 from core.role_assignments a
   where a.org_id=org and a.scope_center_id=center and a.id=(r->>'assignment_id')::uuid and a.state='active' and a.role='staff') then
   out:=private.staff_revoke_preview(r,org,center,actor_account,p_ids,p_aux);
  else
  out:=private.instructor_revoke_preview(r,org,center,actor_account,p_ids,p_aux);
  end if;

 when 'center_manager_revoke_v1','org_manager_revoke_v1','role_revoke_v1' then
  if p_operation='role_revoke_v1' then
   audit_delta:=coalesce(audit_delta,'{}'::jsonb)||private.instructor_revoke_effect(r,org,center,actor_account,p_ids);
   audit_delta:=coalesce(audit_delta,'{}'::jsonb)||private.staff_revoke_effect(r,org,center,actor_account);
   update core.role_assignments set state='inactive',version=version+1 where org_id=org and id=(r->>'assignment_id')::uuid and scope_center_id=center and role in ('staff','instructor','assistant','student') and version=(r->>'expected_version')::bigint and state='active' returning id,version into record_id,version_n;
  else
   if p_operation='center_manager_revoke_v1' then
    audit_delta:=coalesce(audit_delta,'{}'::jsonb)||private.center_manager_revoke_effect(r,org,center,actor_account);
   end if;
   role_name:=case when p_operation='org_manager_revoke_v1' then 'org_manager' else 'center_manager' end;
   update core.role_assignments set state='inactive',version=version+1 where org_id=org and person_id=(r->>'person_id')::uuid and role=role_name and scope_center_id is not distinct from (case when role_name='org_manager' then null else center end) and state='active' and version=(r->>'expected_version')::bigint returning id,version into record_id,version_n;
  end if;
  if not found then perform private.fail('VERSION_CONFLICT');end if;subject:='role_assignments';

 when 'person_create_v1' then
  if (r->>'birth_date')::date>current_date then perform private.fail('VALIDATION_FAILED');end if;
  insert into core.people(id,org_id,display_name,state,gender,birth_date)
   values(record_id,org,r->>'display_name','active',r->>'gender',(r->>'birth_date')::date);
  insert into private.person_origins(org_id,person_id,center_id) values(org,record_id,center);
  for entry in select * from jsonb_array_elements(r->'contacts') loop
   insert into core.person_contacts(id,org_id,person_id,kind,value) values(private.new_id(p_ids,idx),org,record_id,entry->>'kind',entry->>'value');idx:=idx+1;
  end loop;subject:='people';

 when 'student_activate_v1' then
  target:=(r->>'person_id')::uuid;
  if not exists(select 1 from core.people where org_id=org and id=target and state='active') then perform private.fail('NOT_FOUND');end if;
  if not exists(select 1 from private.person_center_relationships where org_id=org and person_id=target and kind='student' and state='active') then
   limit_n:=private.plan_limit(org,'active_students');if limit_n is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
   select private.starter_student_count(org) into student_usage;
   if student_usage>=limit_n then perform private.fail_plan_limit('active_students',student_usage,limit_n);end if;
  end if;
  if exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and kind='student' and state='active') then perform private.fail('INVALID_STATE_TRANSITION');end if;
  insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at,preferred_role) values(record_id,org,center,target,'student','active',now(),r->>'preferred_role');subject:='center_relationships';

 when 'account_access_send_v1' then
  target:=(r->>'person_id')::uuid;
  if not exists(select 1 from core.people where org_id=org and id=target) then perform private.fail('NOT_FOUND');end if;
  if exists(select 1 from core.account_links where org_id=org and person_id=target and state='active') then perform private.fail('ACCOUNT_ALREADY_LINKED');end if;
  select value into token from core.person_contacts where org_id=org and person_id=target and kind='email' order by created_at,id limit 1;
  if token is null then perform private.fail('VALIDATION_FAILED');end if;
  update core.invitations set state='revoked',version=version+1 where org_id=org and person_id=target and state='pending';
  insert into core.invitations(id,org_id,center_id,person_id,email,token_hash,inviter_account_id,expires_at,state)
   values(record_id,org,center,target,token,p_aux->>'token_hash',actor_account,now()+interval '7 days','pending');
  if r?'instructor_class_ids' then
   perform private.starter_request_guard('role_assign_v1',jsonb_build_object('center_id',center,'person_id',target,'role','instructor'),org);
   select private.invitation_classes(org,center,jsonb_agg(jsonb_build_object('class_id',v))) into terms
    from jsonb_array_elements(r->'instructor_class_ids') v;
   if jsonb_array_length(terms)<>jsonb_array_length(r->'instructor_class_ids') then perform private.fail('NOT_FOUND');end if;
   select ra.id into selected from core.role_assignments ra where ra.org_id=org and ra.scope_center_id=center
    and ra.person_id=target and ra.role='instructor' and ra.state='active' and ra.account_link_id is null;
   insert into private.pending_team_invitation_roles(invitation_id,role,assignment_id,assigned_by_account_id,requested_classes)
    values(record_id,'instructor',coalesce(selected,private.new_id(p_ids,16)),actor_account,terms);
  end if;
  insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at)
   values(private.new_id(p_ids,15),org,'account_invitation',record_id::text,'pending',0,now());
  insert into private.invitation_deliveries(invitation_id,job_id,recipient,sealed_token)
   values(record_id,private.new_id(p_ids,15),token,p_aux->>'sealed_token');
  out:=jsonb_build_object('job_id',private.new_id(p_ids,15),'state','pending');subject:='invitations';

 when 'account_access_accept_v1' then
  select * into inv from core.invitations where id=initial_invitation_id for update;
  if inv.state<>'pending' or inv.expires_at<=now() or lower(inv.email)<>lower(verified_email) then perform private.fail('INVITATION_UNAVAILABLE');end if;
  selected:=private.person_for(org,inv.inviter_account_id);
  if not private.can_invite(org,selected,inv.center_id,inv.person_id) then perform private.fail('INVITATION_UNAVAILABLE');end if;
  if exists(select 1 from core.account_links where org_id=org and (account_id=actor_account or person_id=inv.person_id) and state='active') then perform private.fail('ACCOUNT_LINK_CONFLICT');end if;
  insert into core.account_links(id,org_id,account_id,person_id,state,verified_at) values(record_id,org,actor_account,inv.person_id,'active',now());
  perform private.apply_team_invitation_roles(inv,record_id);
  select p.assignment_id into selected from private.pending_team_invitation_roles p where p.invitation_id=inv.id and p.role='staff';
  if found then
   perform private.apply_default_staff_permissions(org,inv.center_id,inv.person_id,selected,p_ids,idx);
   audit_delta:=private.new_staff_permissions(org,inv.center_id,inv.person_id);
  end if;
  update core.invitations set state='accepted',version=version+1 where id=inv.id;person:=inv.person_id;subject:='account_links';

 when 'permission_set_v1' then
  target:=(r->>'person_id')::uuid;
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
    values(private.new_id(p_ids,idx+1),org,actor_account,person,p_operation,'permission_overrides',record_id,operation_id,entry);
    idx:=idx+2;
   end if;
  end loop;
  if r?'grants' then record_id:=target;subject:='people';audit_delta:=jsonb_build_object('grants',terms);
  else subject:='permission_overrides';end if;
  terms:=private.apply_linked_staff_permissions(org,center,target,terms,p_ids,idx);
  if terms<>'[]'::jsonb then audit_delta:=coalesce(audit_delta,'{}'::jsonb)||jsonb_build_object('linked_grants',terms);end if;

 when 'person_discipline_set_v1' then
  target:=(r->>'person_id')::uuid;
  if not exists(select 1 from core.people where org_id=org and id=target and state='active') then perform private.fail('NOT_FOUND');end if;
  if not exists(select 1 from core.center_disciplines cd join core.disciplines d on d.org_id=cd.org_id and d.id=cd.discipline_id where cd.org_id=org and cd.center_id=center and cd.discipline_id=(r->>'discipline_id')::uuid and (r->>'state'='inactive' or (cd.state='active' and d.state='active'))) then perform private.fail('NOT_FOUND');end if;
  if r->>'state'='active' and not exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and kind=r->>'kind' and state='active') then perform private.fail('VALIDATION_FAILED');end if;
  select id into selected from core.person_disciplines where org_id=org and center_id=center and person_id=target and discipline_id=(r->>'discipline_id')::uuid and kind=r->>'kind' order by created_at desc,id desc limit 1 for update;
  if found then
   update core.person_disciplines set state=r->>'state',version=version+1 where id=selected and version=(r->>'expected_version')::bigint returning version into version_n;
   if not found then perform private.fail('VERSION_CONFLICT');end if;record_id:=selected;
  else
   if r ? 'expected_version' then perform private.fail('VERSION_CONFLICT');end if;
   insert into core.person_disciplines(id,org_id,center_id,person_id,discipline_id,kind,state) values(record_id,org,center,target,(r->>'discipline_id')::uuid,r->>'kind',r->>'state');
  end if;subject:='person_disciplines';

 when 'student_deactivate_v1' then
  target:=(r->>'person_id')::uuid;
  if not exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and kind='student' and state='active') then perform private.fail('NOT_FOUND');end if;
  cancel_at:=clock_timestamp();
  update core.seat_offers set state='expired',version=version+1 where org_id=org and center_id=center and person_id=target and state='active' and expires_at<=cancel_at;
  update core.waitlist_entries w set state='closed',version=version+1 where w.org_id=org and w.center_id=center and w.person_id=target and w.state='offered'
   and exists(select 1 from core.seat_offers so where so.org_id=org and so.entry_id=w.id and so.person_id=target and so.state='expired')
   and not exists(select 1 from core.seat_offers so where so.org_id=org and so.entry_id=w.id and so.state='active');
  if exists(select 1 from core.lesson_requests where org_id=org and center_id=center and person_id=target and state in ('pending','alternative_offered'))
   or exists(select 1 from core.reservations where org_id=org and center_id=center and person_id=target and state='active')
   or exists(select 1 from core.waitlist_entries where org_id=org and center_id=center and person_id=target and state in ('waiting','offered'))
   or exists(select 1 from core.seat_offers where org_id=org and center_id=center and person_id=target and state='active')
   or exists(select 1 from core.event_registrations where org_id=org and center_id=center and person_id=target and state='active')
   or exists(select 1 from core.event_payment_preparations where org_id=org and center_id=center and person_id=target and state='prepared') then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
  update core.center_relationships set state='inactive',ended_at=clock_timestamp(),version=version+1 where org_id=org and center_id=center and person_id=target and kind='student' and state='active' returning id,version into record_id,version_n;
  subject:='center_relationships';

 when 'person_update_v1' then
  target:=(r->>'person_id')::uuid;
  if not exists(select 1 from core.people where org_id=org and id=target and state='active') or not (private.person_operational_access(org,person,center,target)
   or private.member_detail_patch(r,org,center,person)) then perform private.fail('NOT_FOUND');end if;
  if r->'patch'?'gender' and exists(select from private.studio_person_details p where p.org_id=org and p.id=target and p.gender_source='account'
    and p.gender is distinct from r#>>'{patch,gender}') then perform private.fail('FORBIDDEN');end if;
  if (r#>>'{patch,birth_date}')::date>current_date then perform private.fail('VALIDATION_FAILED');end if;
  update core.people set gender=case when r->'patch'?'gender' and not exists(select from private.studio_person_details v where v.org_id=org and v.id=target and v.gender_source='account') then r#>>'{patch,gender}' else gender end,
   birth_date=case when r->'patch'?'birth_date' then (r#>>'{patch,birth_date}')::date else birth_date end,
   display_name=coalesce(r#>>'{patch,display_name}',display_name),version=version+1 where org_id=org and id=target and version=(r->>'expected_version')::bigint returning version into version_n;
  if not found then perform private.fail('VERSION_CONFLICT');end if;
  if r->'patch'?'preferred_role' then
   update core.center_relationships set preferred_role=r#>>'{patch,preferred_role}',version=version+1
    where org_id=org and center_id=center and person_id=target and kind='student' and state='active';
   if not found then perform private.fail('NOT_FOUND');end if;
  end if;
  if r->'patch' ? 'contacts' then
   delete from core.person_contacts c where c.org_id=org and private.p07_same_person(org,c.person_id,target) and not c.account_projection_retired and not exists(select 1 from jsonb_array_elements(r#>'{patch,contacts}') x where x->>'kind'=c.kind and x->>'value'=c.value);
   for entry in select distinct value from jsonb_array_elements(r#>'{patch,contacts}') loop
    if not exists(select 1 from core.person_contacts c where c.org_id=org and private.p07_same_person(org,c.person_id,target) and not c.account_projection_retired and c.kind=entry->>'kind' and c.value=entry->>'value') then
     insert into core.person_contacts(id,org_id,person_id,kind,value) values(private.new_id(p_ids,idx),org,target,entry->>'kind',entry->>'value');idx:=idx+1;
    end if;
   end loop;
  end if;
  record_id:=target;subject:='people';

 when 'roles_list_v1' then
  out:=private.role_directory_read(r,org,center,person,actor_account,org_reader);

 when 'account_access_revoke_v1','account_link_remove_v1' then
  terms:=private.p07_revoke(p_operation,r,org,center,person);record_id:=(terms->>'primary_id')::uuid;version_n:=(terms->>'version')::bigint;subject:=terms->>'subject';
 else perform private.fail('NOT_FOUND');
 end case;
 return row(out,record_id,version_n,subject,audit_delta,r,center,person)::private.operation_result;
end
$function$;
