begin;
-- XREQ-125: nullable state means a legacy or explicitly unselected invitation.
-- Revoking, replacing or expiring a pending invitation cannot carry its intent forward.
alter table core.invitations add column if not exists student_activation_state text
 check(student_activation_state in ('pending','activated','already_active','skipped'));
alter table core.invitations add column if not exists student_activation_error text
 check(student_activation_error in ('FORBIDDEN','NOT_FOUND','PLAN_LIMIT_REACHED','PLAN_FEATURE_UNAVAILABLE','BILLING_OPERATION_RESTRICTED','POLICY_NOT_CONFIGURED','SUBSCRIPTION_NOT_STARTED','SERVICE_UNAVAILABLE','OPERATION_IN_PROGRESS'));
alter table core.invitations add constraint invitation_student_activation_error_check
 check ((student_activation_state is not distinct from 'skipped' and student_activation_error is not null)
     or (student_activation_state is distinct from 'skipped' and student_activation_error is null));

-- Same native student writer used by student_activate_v1 and a verified invitation.
create function private.student_membership_activate(org uuid,center uuid,target uuid,record_id uuid,p_preferred_role text) returns void
language plpgsql security invoker set search_path='' as $$
#variable_conflict use_column
declare student_usage bigint;limit_n bigint;
begin
if not exists(select 1 from core.people where org_id=org and id=target and state='active') then perform private.fail('NOT_FOUND');end if;
  if not exists(select 1 from private.person_center_relationships where org_id=org and person_id=target and kind='student' and state='active') then
   limit_n:=private.plan_limit(org,'active_students');if limit_n is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
   select private.starter_student_count(org) into student_usage;
   if student_usage>=limit_n then perform private.fail_plan_limit('active_students',student_usage,limit_n);end if;
  end if;
  if exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and kind='student' and state='active') then perform private.fail('INVALID_STATE_TRANSITION');end if;
  insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at,preferred_role) values(record_id,org,center,target,'student','active',now(),p_preferred_role);
end$$;

-- The calling acceptance already locks the organization exclusively and the
-- invitation row for update. Expected domain blocks do not roll back the link;
-- unexpected failures still fail the containing transaction.
create function private.invitation_student_activate(inv core.invitations,relationship_id uuid,operation_key jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare grantor uuid;reason text;state text;
begin
 if inv.state<>'pending' or inv.student_activation_state is distinct from 'pending' or inv.expires_at<=now() then perform private.fail('INTEGRITY_VIOLATION');end if;
 begin
  select private.person_for(inv.org_id,a.id) into grantor from core.accounts a where a.id=inv.inviter_account_id and a.state='active';
  if grantor is null or (private.is_manager(inv.org_id,grantor,inv.center_id) or private.staff_grant(inv.org_id,grantor,inv.center_id,'person.activate')) is not true then perform private.fail('FORBIDDEN');end if;
  if exists(select 1 from private.person_center_relationships r where r.org_id=inv.org_id and r.center_id=inv.center_id and r.person_id=inv.person_id and r.kind='student' and r.state='active') then
   state:='already_active';
  else
   perform private.organization_operation_mode('student_activate_v1',
    jsonb_build_object('org_id',inv.org_id,'center_id',inv.center_id,'person_id',inv.person_id,'operation_key',operation_key),
    inv.org_id,grantor,(select o.owner_person_id from core.organizations o where o.id=inv.org_id),false,'person.activate','new');
   perform private.student_membership_activate(inv.org_id,inv.center_id,inv.person_id,relationship_id,null);
   state:='activated';
  end if;
 exception when sqlstate 'P0001' then
  if sqlerrm not in ('FORBIDDEN','NOT_FOUND','PLAN_LIMIT_REACHED','PLAN_FEATURE_UNAVAILABLE','BILLING_OPERATION_RESTRICTED','POLICY_NOT_CONFIGURED','SUBSCRIPTION_NOT_STARTED','SERVICE_UNAVAILABLE','OPERATION_IN_PROGRESS') then raise;end if;
  state:='skipped';reason:=sqlerrm;
 end;
 return jsonb_build_object('state',state,'reason',reason,'relationship_id',case when state='activated' then relationship_id end);
end$$;

-- Enrich only rows already authorized by the existing invitation read; no new
-- enumeration or access to delivery facts/credentials is granted.
create function private.invitation_student_activation_page(result jsonb,p_org uuid,p_center uuid,p_actor uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare items jsonb;
begin
 if (private.is_manager(p_org,p_actor,p_center) or private.staff_grant(p_org,p_actor,p_center,'person.activate')) is not true then return result;end if;
 select coalesce(jsonb_agg(case when i.student_activation_state is not null then
  jsonb_set(x.item,'{current,values,student_activation}',jsonb_build_object(
   'state',case when i.student_activation_state='pending' and (i.state<>'pending' or i.expires_at<=statement_timestamp()) then 'not_applied' else i.student_activation_state end,
   'reason',i.student_activation_error),true)
  else x.item end order by x.n),'[]'::jsonb) into items
 from jsonb_array_elements(result#>'{data,items}') with ordinality x(item,n)
 left join core.invitations i on i.org_id=p_org and i.center_id=p_center and i.id=(x.item#>>'{entity,id}')::uuid and x.item#>>'{entity,type}'='invitations';
 return jsonb_set(result,'{data,items}',items);
end$$;

revoke all on function private.student_membership_activate(uuid,uuid,uuid,uuid,text),private.invitation_student_activate(core.invitations,uuid,jsonb),private.invitation_student_activation_page(jsonb,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.student_membership_activate(uuid,uuid,uuid,uuid,text),private.invitation_student_activate(core.invitations,uuid,jsonb),private.invitation_student_activation_page(jsonb,uuid,uuid,uuid) to service_role;

CREATE OR REPLACE FUNCTION private.execute_people_operation(p_operation text, r jsonb, org uuid, center uuid, person uuid, actor_account uuid, record_id uuid, operation_id uuid, p_ids uuid[], p_aux jsonb, cm boolean, org_reader boolean, initial_invitation_id uuid, verified_email text)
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
 target uuid;
 linked uuid;
 inv core.invitations;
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
  perform private.student_membership_activate(org,center,(r->>'person_id')::uuid,record_id,r->>'preferred_role');subject:='center_relationships';

 when 'account_access_send_v1' then
  target:=(r->>'person_id')::uuid;
  if not exists(select 1 from core.people where org_id=org and id=target) then perform private.fail('NOT_FOUND');end if;
  if r->'activate_student_on_accept'='true'::jsonb and (private.is_manager(org,person,center) or private.staff_grant(org,person,center,'person.activate')) is not true then perform private.fail('FORBIDDEN');end if;
  if exists(select 1 from core.account_links where org_id=org and person_id=target and state='active') then perform private.fail('ACCOUNT_ALREADY_LINKED');end if;
  select value into token from core.person_contacts where org_id=org and person_id=target and kind='email' order by created_at,id limit 1;
  if token is null then perform private.fail('VALIDATION_FAILED');end if;
  update core.invitations set state='revoked',version=version+1 where org_id=org and person_id=target and state='pending';
  insert into core.invitations(id,org_id,center_id,person_id,email,token_hash,inviter_account_id,expires_at,state,student_activation_state)
   values(record_id,org,center,target,token,p_aux->>'token_hash',actor_account,now()+interval '7 days','pending',case when r->'activate_student_on_accept'='true'::jsonb then 'pending' end);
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
  if inv.student_activation_state='pending' then
   terms:=private.invitation_student_activate(inv,private.new_id(p_ids,17),r->'operation_key');
   audit_delta:=coalesce(audit_delta,'{}'::jsonb)||jsonb_build_object('student_activation',terms,'invitation_id',inv.id);
   update core.invitations set student_activation_state=terms->>'state',student_activation_error=terms->>'reason' where id=inv.id;
   if terms->>'state'='activated' then
    out:=jsonb_build_object('operation_id',operation_id,'primary_id',record_id,'version',version_n,'replayed',false,'related',jsonb_build_array(jsonb_build_object('type','center_relationships','id',terms->>'relationship_id')));
   end if;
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

CREATE OR REPLACE FUNCTION private.p07_revoke_management(r jsonb, org uuid, center uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare op text:=r->>'operation';k jsonb:=r#>'{selector,key}';lim int:=coalesce((r#>>'{page,limit}')::int,50);cur jsonb;last_at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();read_at timestamptz:=asof;account uuid;
 h text;result jsonb;items jsonb;summary jsonb;token text;last_item jsonb;
begin
 if op='account_link_remove_v1' and k->>'view'='people' then
  select l.account_id into account from core.account_links l where l.org_id=org and l.person_id=actor and l.state='active' and l.verified_at is not null;
  return private.account_person_directory(r,org,center,actor,account);
 end if;
 if k->>'directory' is distinct from 'center' then
  result:=private.p07_revoke_management_person(r,org,center,actor);
  if op='account_access_revoke_v1' then return private.invitation_student_activation_page(result,org,center,actor);end if;
  return result;
 end if;
 if center is null or r#>>'{selector,operation}' is distinct from op or op not in ('account_access_revoke_v1','account_link_remove_v1') or r->'entity' is not null and r->'entity'<>'null'::jsonb then perform private.fail('VALIDATION_FAILED');end if;
 if lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 perform private.assert_center(org,center);
 if op='account_link_remove_v1' and not private.is_manager(org,actor,center) then perform private.fail('FORBIDDEN');end if;
 if op='account_access_revoke_v1' and not (private.is_manager(org,actor,center) or private.staff_grant(org,actor,center,'invite.student') or private.has_role(org,actor,'instructor',center) or private.staff_grant(org,actor,center,'person.manage')) then
  -- Default native student invitation staff grant has no explicit override row.
  if not private.has_role(org,actor,'staff',center) then perform private.fail('FORBIDDEN');end if;
 end if;
 if private.access_mode(org)='bootstrap' then perform private.fail('SUBSCRIPTION_NOT_STARTED');end if;
 if private.access_mode(org)='closed' then perform private.fail('SERVICE_UNAVAILABLE');end if;
 select l.account_id into account from core.account_links l where l.org_id=org and l.person_id=actor and l.state='active' and l.verified_at is not null;
 h:=encode(extensions.digest(jsonb_build_object('account',account,'request',r-'request_id'-'page')::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if cur->>'scope' is distinct from h or last_at is null or last_id is null or asof is null or not isfinite(last_at) or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 with link_roots as materialized (
  select x.id from private.account_directory_center_roots(org,center) x where op='account_link_remove_v1'
 ), eligible as materialized(
  select i.id,i.created_at,case when i.state='pending' and i.expires_at<=read_at then 'expired' else i.state end state,private.directory_person_name(org,center,actor,i.person_id) display_name
   from core.invitations i join core.people p on p.org_id=i.org_id and p.id=private.p07_person_root(org,i.person_id)
   where op='account_access_revoke_v1' and i.org_id=org and i.center_id=center and i.created_at<=asof and private.can_invite(org,actor,center,i.person_id)
    and (k->>'query' is null or strpos(lower(private.directory_person_name(org,center,actor,i.person_id)),lower(k->>'query'))>0)
  union all
  select l.id,l.created_at,l.state,private.directory_person_name(org,center,actor,l.person_id) display_name from core.account_links l join core.people p on p.org_id=l.org_id and p.id=private.p07_person_root(org,l.person_id)
   where op='account_link_remove_v1' and l.org_id=org and l.created_at<=asof
    and exists(select 1 from link_roots x where x.id=p.id)
    and (k->>'query' is null or strpos(lower(private.directory_person_name(org,center,actor,l.person_id)),lower(k->>'query'))>0)
 ), counts as(select state,count(*) n from eligible group by state),matched as materialized(select * from eligible where k->>'status' is null or k->>'status'='all' or state=k->>'status' or (op='account_access_revoke_v1' and ((k->>'status'='open' and state='pending') or (k->>'status'='closed' and state in ('expired','accepted','revoked'))))),
 bounded as materialized(select * from matched where cur is null or (created_at,id)>(last_at,last_id) order by created_at,id limit lim+1),
 page as(select * from bounded order by created_at,id limit lim)
 select coalesce((select jsonb_agg(private.access_directory_item(op,org,center,actor,account,p.id,read_at)||jsonb_build_object('_at',p.created_at) order by p.created_at,p.id) from page p),'[]'::jsonb),
  jsonb_build_object('total',(select count(*) from eligible),'filtered',(select count(*) from matched),'by_state',coalesce((select jsonb_agg(jsonb_build_object('state',state,'count',n) order by state) from counts),'[]'::jsonb)),
  case when (select count(*) from bounded)>lim then 'more' end into items,summary,token;
 if token is not null then last_item:=items->-1;token:=encode(convert_to(jsonb_build_object('scope',h,'at',last_item->'_at','id',last_item#>'{entity,id}','as_of',asof)::text,'utf8'),'hex');end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality a(x,n);
 result:=jsonb_build_object('items',items,'next_cursor',token,'as_of',read_at,'access_summary',summary);
 result:=jsonb_build_object('data',result,'subject','people');
 if op='account_access_revoke_v1' then return private.invitation_student_activation_page(result,org,center,actor);end if;
 return result;
end$function$;

commit;
