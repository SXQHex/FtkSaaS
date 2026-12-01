begin;

-- The shared dispatcher owns authorization, the receipt, audit, outbox and
-- transaction boundary. Domain handlers receive the resolved scope.
create type private.operation_result as (
 data jsonb,
 primary_id uuid,
 entity_version bigint,
 subject_table text,
 audit_diff jsonb,
 audited_request jsonb,
 effective_center_id uuid,
 actor_person_id uuid
);
revoke all on type private.operation_result from public,anon,authenticated;
grant usage on type private.operation_result to service_role;

-- The dispatcher verifies the live preview. Finalize its approved sale and debt
-- with one amount, then record the initial rights and synchronize settlement.
create function private.complete_initial_sale(
 org uuid, center uuid, person uuid, target uuid, record_id uuid, operation_id uuid, p_ids uuid[],
 pv core.product_versions, preview core.previews, entry jsonb, deficits jsonb,
 start_at timestamptz, end_at timestamptz, token text
) returns void
language plpgsql security invoker set search_path='' as $sale$
#variable_conflict use_column
declare
 amount bigint;
 idx int:=20;
 row_record record;
begin
  perform private.purchase_use(record_id,org,center,target,entry);
  amount:=private.sale_discount_amount(org,center,person,pv.id,entry->>'net_minor');
  insert into core.sales(id,org_id,center_id,person_id,product_version_id,net_minor,currency,valid_from,valid_until,state,terms_hash,start_date,end_date,timezone,paid_days)
   values(record_id,org,center,target,pv.id,amount,pv.currency,start_at,end_at,'active',preview.scope_hash,(entry->>'start_date')::date,(entry->>'end_date')::date,token,(entry->>'end_date')::date-(entry->>'start_date')::date);
  insert into core.entitlement_accounts(id,org_id,sale_id,person_id,state,balance_version) values(private.new_id(p_ids,11),org,record_id,target,'active',1);
  if pv.kind='credits' then insert into core.entitlement_movements(id,org_id,sale_id,person_id,kind,quantity,operation_id) values(private.new_id(p_ids,12),org,record_id,target,'grant',pv.credits,operation_id);end if;
  if amount>0 then insert into core.debts(id,org_id,center_id,person_id,sale_id,amount_minor,currency,due_at,state) values(private.new_id(p_ids,13),org,center,target,record_id,amount,pv.currency,now(),'open');end if;
  -- Existing eligible deficits settle consumed past first, then future reserved; original snapshots/earnings are untouched.
  for row_record in select d.*,s.starts_at from core.credit_deficits d join core.sessions s on s.org_id=d.org_id and s.id=d.session_id
   where d.org_id=org and d.person_id=target and d.id in (select (x->>'deficit_id')::uuid from jsonb_array_elements(deficits) x where (x->>'settles')::bool)
   order by case when d.state='consumed' then 0 else 1 end,s.starts_at,d.id for update of d loop
   if pv.kind<>'credits' or private.credit_available(org,record_id)<row_record.quantity then exit;end if;
   insert into core.entitlement_allocations(id,org_id,sale_id,reservation_id,quantity,state) values(private.new_id(p_ids,idx),org,record_id,row_record.reservation_id,row_record.quantity,case when row_record.state='consumed' then 'consumed' else 'reserved' end);
   insert into core.entitlement_movements(id,org_id,sale_id,person_id,reservation_id,kind,quantity,operation_id) values(private.new_id(p_ids,idx+1),org,record_id,target,row_record.reservation_id,case when row_record.state='consumed' then 'consume' else 'reserve' end,row_record.quantity,operation_id);
   update core.credit_deficits set state='settled',settled_sale_id=record_id,version=version+1 where id=row_record.id;idx:=idx+2;
  end loop;
  update core.previews set state='applied' where id=preview.id;
  update core.sales set participation_block_policy_snapshot=(select p.value from private.policy_at(org,center,'participation_block_credit',clock_timestamp()) p) where org_id=org and id=record_id;
  perform private.settlement_sync(org,null,record_id,operation_id,p_ids);
end
$sale$;
revoke all on function private.complete_initial_sale(uuid,uuid,uuid,uuid,uuid,uuid,uuid[],core.product_versions,core.previews,jsonb,jsonb,timestamptz,timestamptz,text) from public,anon,authenticated;
grant execute on function private.complete_initial_sale(uuid,uuid,uuid,uuid,uuid,uuid,uuid[],core.product_versions,core.previews,jsonb,jsonb,timestamptz,timestamptz,text) to service_role;

-- People, center relationships, team assignments and account links.
create function private.execute_people_operation(
 p_operation text, r jsonb, org uuid, center uuid,
 person uuid, actor_account uuid, record_id uuid, operation_id uuid,
 p_ids uuid[], p_aux jsonb, cm boolean, org_reader boolean,
 initial_invitation_id uuid, verified_email text
) returns private.operation_result
language plpgsql security invoker set search_path='' as $domain$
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
  end if;
  end if;
  subject:='role_assignments';

 when 'role_revoke_preview_v1' then
  if exists(select 1 from core.role_assignments a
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
   role_name:=case when p_operation='org_manager_revoke_v1' then 'org_manager' else 'center_manager' end;
   update core.role_assignments set state='inactive',version=version+1 where org_id=org and person_id=(r->>'person_id')::uuid and role=role_name and scope_center_id is not distinct from (case when role_name='org_manager' then null else center end) and state='active' and version=(r->>'expected_version')::bigint returning id,version into record_id,version_n;
  end if;
  if not found then perform private.fail('VERSION_CONFLICT');end if;subject:='role_assignments';

 when 'person_create_v1' then
  insert into core.people(id,org_id,display_name,state) values(record_id,org,r->>'display_name','active');
  insert into private.person_origins(org_id,person_id,center_id) values(org,record_id,center);
  for entry in select * from jsonb_array_elements(r->'contacts') loop
   insert into core.person_contacts(id,org_id,person_id,kind,value) values(private.new_id(p_ids,idx),org,record_id,entry->>'kind',entry->>'value');idx:=idx+1;
  end loop;subject:='people';

 when 'student_activate_v1' then
  target:=(r->>'person_id')::uuid;
  if not exists(select 1 from core.people where org_id=org and id=target and state='active') then perform private.fail('NOT_FOUND');end if;
  if not exists(select 1 from private.person_center_relationships where org_id=org and person_id=target and kind='student' and state='active') then
   limit_n:=private.plan_limit(org,'active_students');if limit_n is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
   if private.starter_student_count(org)>=limit_n then perform private.fail('PLAN_LIMIT_REACHED');end if;
  end if;
  if exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and kind='student' and state='active') then perform private.fail('INVALID_STATE_TRANSITION');end if;
  insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at) values(record_id,org,center,target,'student','active',now());subject:='center_relationships';

 when 'account_access_send_v1' then
  target:=(r->>'person_id')::uuid;
  if not exists(select 1 from core.people where org_id=org and id=target) then perform private.fail('NOT_FOUND');end if;
  if exists(select 1 from core.account_links where org_id=org and person_id=target and state='active') then perform private.fail('ACCOUNT_ALREADY_LINKED');end if;
  select value into token from core.person_contacts where org_id=org and person_id=target and kind='email' order by created_at,id limit 1;
  if token is null then perform private.fail('VALIDATION_FAILED');end if;
  update core.invitations set state='revoked',version=version+1 where org_id=org and person_id=target and state='pending';
  insert into core.invitations(id,org_id,center_id,person_id,email,token_hash,inviter_account_id,expires_at,state)
   values(record_id,org,center,target,token,p_aux->>'token_hash',actor_account,now()+interval '7 days','pending');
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
  if not exists(select 1 from core.people where org_id=org and id=target and state='active') or not private.person_operational_access(org,person,center,target) then perform private.fail('NOT_FOUND');end if;
  update core.people set display_name=coalesce(r#>>'{patch,display_name}',display_name),version=version+1 where org_id=org and id=target and version=(r->>'expected_version')::bigint returning version into version_n;
  if not found then perform private.fail('VERSION_CONFLICT');end if;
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
$domain$;
revoke all on function private.execute_people_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,text) from public,anon,authenticated;
grant execute on function private.execute_people_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,text) to service_role;

-- Class and session planning, reservations, attendance and waitlists.
create function private.execute_schedule_operation(
 p_operation text, r jsonb, org uuid, center uuid,
 person uuid, actor_account uuid, record_id uuid, operation_id uuid,
 p_ids uuid[], p_aux jsonb, cm boolean, org_reader boolean,
 trace uuid, cancel_session_id uuid, p_actor_auth_id uuid, p_session_id uuid
) returns private.operation_result
language plpgsql security invoker set search_path='' as $domain$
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
  if center is null then perform private.fail('FORBIDDEN');end if;
  if (r->>'capacity')::bigint<0 then perform private.fail('VALIDATION_FAILED');end if;
  if r->>'room_id' is null then
   if r ? 'expected_version' then perform private.fail('VERSION_CONFLICT');end if;
   insert into core.rooms(id,org_id,center_id,name,state,capacity,description,location) values(record_id,org,center,r->>'name',coalesce(r->>'state','active'),(r->>'capacity')::bigint,coalesce(r->>'description',''),coalesce(r->>'location',''));
  else
   record_id:=(r->>'room_id')::uuid;
   select * into row_record from core.rooms where org_id=org and center_id=center and id=record_id for update;
   if not found then perform private.fail('NOT_FOUND');end if;
   if row_record.state<>'active' and not r?'state' then perform private.fail('VALIDATION_FAILED');end if;
   if r->>'state'='inactive' and (private.room_deactivation_effects(org,center,record_id)->>'count')::bigint>0 then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
   if exists(select 1 from core.resource_bookings b join core.sessions s on s.org_id=b.org_id and s.id=b.session_id where b.org_id=org and b.center_id=center and b.resource_id=record_id and b.resource_kind='room' and b.state='active' and s.state='planned' and (s.nominal>(r->>'capacity')::bigint or private.capacity_holds(org,s.id)>(r->>'capacity')::bigint)) then perform private.fail('CAPACITY_FULL');end if;
   perform private.event_room_capacity_guard(org,center,record_id,(r->>'capacity')::bigint);
   audit_delta:=jsonb_build_object('before',jsonb_build_object('name',row_record.name,'capacity',row_record.capacity,'state',row_record.state,'description',row_record.description,'location',row_record.location));
   update core.rooms set name=r->>'name',capacity=(r->>'capacity')::bigint,state=coalesce(r->>'state',state),description=coalesce(r->>'description',description),location=coalesce(r->>'location',location),version=version+1 where org_id=org and center_id=center and id=record_id and version=(r->>'expected_version')::bigint returning version into version_n;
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
  terms:=private.availability_lifecycle(p_operation,r,org,center,person);record_id:=(terms->>'primary_id')::uuid;version_n:=(terms->>'version')::bigint;subject:=terms->>'subject';audit_delta:=terms->'audit';
 else
  perform private.assert_resource(org,center,r#>>'{resource,kind}',(r#>>'{resource,id}')::uuid);
  if (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz or length(btrim(r->>'reason'))=0 then perform private.fail('VALIDATION_FAILED');end if;
  -- This command appends an exception and versions the selected center configuration aggregate.
  update core.centers set version=version+1 where org_id=org and id=center and version=(r->>'expected_version')::bigint returning version into version_n;
  if not found then perform private.fail('VERSION_CONFLICT');end if;
  insert into core.availability_exceptions(id,org_id,center_id,resource_kind,resource_id,starts_at,ends_at,reason)
   values(record_id,org,center,r#>>'{resource,kind}',(r#>>'{resource,id}')::uuid,(r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz,r->>'reason');subject:='availability_exceptions';
 end if;

 when 'program_preview_v1','session_change_preview_v1' then
  if exists(select 1 from jsonb_array_elements(coalesce(r#>'{schedule,assignments}',r#>'{patch,assignments}','[]'::jsonb)) a where a->>'agreement_id' is not null) then perform private.require_feature(org,'F20');end if;
  if p_operation='session_change_preview_v1' and r#>'{patch,assignments}' is not null then perform private.require_feature(org,'F13');end if;
  if p_operation='program_preview_v1' then schedule_plan:=private.schedule_build_program(org,center,r,p_ids);
  else schedule_plan:=private.schedule_build_change(org,center,r);end if;
  schedule_class:=(schedule_plan->>'class_id')::uuid;schedule_rows:=schedule_plan->'rows';schedule_blockers:='[]';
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
  if schedule_requirement is not null then out:=out||jsonb_build_object('configuration_requirement',schedule_requirement);end if;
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
   idx:=private.session_change_participant_notices(org,center,person,operation_id,before_rows,p_ids,idx);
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
   if desired_state='inactive' and duty_row.id is null and not exists(select 1 from jsonb_array_elements(proposal->'assignments') a where (a->>'person_id')::uuid=(r->>'person_id')::uuid and a->>'duty'=r->>'duty') then perform private.fail('NOT_FOUND');end if;
   select coalesce(jsonb_agg(a order by a->>'person_id',a->>'duty'),'[]'::jsonb) into entry from jsonb_array_elements(proposal->'assignments') a where not ((a->>'person_id')::uuid=(r->>'person_id')::uuid and a->>'duty'=r->>'duty');
   if desired_state='active' then entry:=entry||jsonb_build_array(jsonb_build_object('person_id',r->'person_id','duty',r->'duty','agreement_id',r->'agreement_id'));end if;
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
  out:=private.p01_wait_command(p_operation,r,org,center,p_actor_auth_id,p_session_id,operation_id,p_ids);
  record_id:=(out->>'primary_id')::uuid;subject:=case when p_operation like 'seat_offer_%' then 'seat_offers' else 'waitlist_entries' end;

 when 'session_cancel_preview_v1','session_cancel_apply_v1','replacement_session_create_v1' then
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
$domain$;
revoke all on function private.execute_schedule_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.execute_schedule_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,uuid,uuid,uuid) to service_role;

-- Product catalog, purchase, remaining rights and collection commands.
create function private.execute_sale_operation(
 p_operation text, r jsonb, org uuid, center uuid,
 person uuid, actor_account uuid, record_id uuid, operation_id uuid,
 p_ids uuid[], p_aux jsonb, p_actor_auth_id uuid, p_session_id uuid
) returns private.operation_result
language plpgsql security invoker set search_path='' as $domain$
#variable_conflict use_column
declare
 idx int:=20;
 version_n bigint:=1;
 subject text:='organizations';
 out jsonb;
 entry jsonb;
 selected uuid;
 audit_delta jsonb;
 terms jsonb;
begin
 case p_operation
 when 'product_state_set_v1' then
  terms:=private.product_lifecycle(r,org,center);record_id:=(terms->>'id')::uuid;version_n:=(terms->>'version')::bigint;subject:='products';audit_delta:=terms->'audit';

 when 'product_publish_v1' then
  if r->>'expected_version' is not null and not exists(select 1 from core.products p where p.org_id=org and p.center_id=center and p.id=(r->>'product_id')::uuid and p.version=(r->>'expected_version')::bigint) then perform private.fail('VERSION_CONFLICT');end if;

  if coalesce((r#>>'{terms,freeze,enabled}')::bool,false) or coalesce((r#>>'{terms,freeze,extends_validity}')::bool,false) then perform private.require_feature(org,'F17');end if;
  if exists(select 1 from jsonb_array_elements(r#>'{terms,scopes}') x where x->>'center_id' is not null and x->>'center_id'<>center::text) then perform private.require_feature(org,'F18');end if;
  terms:=r->'terms';
  if terms->>'kind'='credits' and coalesce((terms->>'credits')::int,0)<=0 then perform private.fail('VALIDATION_FAILED');end if;
  if terms->>'kind'='timed' then perform private.require_feature(org,'F16');if terms->>'credits' is not null then perform private.fail('VALIDATION_FAILED');end if;end if;
  if jsonb_array_length(terms->'scopes')=0 then perform private.fail('VALIDATION_FAILED');end if;
  selected:=coalesce((r->>'product_id')::uuid,private.new_id(p_ids,11));
  if r->>'product_id' is null then insert into core.products(id,org_id,center_id,name,state) values(selected,org,center,terms->>'name','active');
  elsif not exists(select 1 from core.products where org_id=org and center_id=center and id=selected) then perform private.fail('NOT_FOUND');end if;
  insert into core.product_versions(id,org_id,center_id,product_id,published_name,kind,booking_mode,credits,price_minor,currency,refund_method,freeze_terms,quota,effective_at,refund_terms)
   values(record_id,org,center,selected,terms->>'name',terms->>'kind',terms->>'booking_mode',(terms->>'credits')::int,(terms->>'price_minor')::bigint,terms->>'currency',terms#>>'{refund,method}',terms->'freeze',nullif(terms->'quota','null'),now(),terms->'refund');
  for entry in select * from jsonb_array_elements(terms->'scopes') loop
   if entry->>'center_id' is not null and not exists(select 1 from core.centers where org_id=org and id=(entry->>'center_id')::uuid) then perform private.fail('NOT_FOUND');end if;
   if entry->>'discipline_id' is not null and not exists(select 1 from core.disciplines where org_id=org and id=(entry->>'discipline_id')::uuid) then perform private.fail('NOT_FOUND');end if;
   insert into core.product_scopes(id,org_id,product_version_id,scope_kind,center_id,discipline_id,class_id,event_id,usage_targets)
    values(private.new_id(p_ids,idx),org,record_id,entry->>'scope_kind',(entry->>'center_id')::uuid,(entry->>'discipline_id')::uuid,(entry->>'class_id')::uuid,(entry->>'event_id')::uuid,array(select jsonb_array_elements_text(entry->'usage_targets')));
   idx:=idx+1;
  end loop;
  if r->>'product_id' is not null then update core.products set name=terms->>'name',version=version+1 where org_id=org and id=selected;end if;
  subject:='product_versions';

 when 'collection_record_v1' then
  perform private.record_collection(r,org,center,record_id,operation_id,p_ids,idx);
  subject:='cash_movements';

 when 'entitlements_get_v1' then
  out:=private.purchased_rights(r,org,person,center);

 when 'products_list_v1' then out:=private.catalog_page(r,org,person,center);

 when 'credit_adjust_v1','entitlement_extend_v1' then
  terms:=private.p02_rights(p_operation,r,org,center,actor_account,person,operation_id,p_ids,p_aux);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';audit_delta:=terms->'audit';

 when 'freeze_preview_v1','freeze_apply_v1','freeze_end_preview_v1','freeze_end_apply_v1','freeze_cancel_preview_v1','freeze_cancel_apply_v1' then
  terms:=private.p02_freeze(p_operation,r,org,center,actor_account,person,operation_id,p_ids,p_aux);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';audit_delta:=terms->'audit';
  if terms#>>'{audit,request,reason}' is not null then r:=r||jsonb_build_object('reason',terms#>>'{audit,request,reason}');end if;

 when 'sale_terminate_preview_v1','sale_terminate_apply_v1','sale_change_preview_v1','sale_change_apply_v1','sale_renew_preview_v1','sale_renew_apply_v1' then
  terms:=private.p02_sale(p_operation,r,org,center,actor_account,person,operation_id,p_ids,p_aux,p_actor_auth_id,p_session_id);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';audit_delta:=terms->'audit';
  if terms#>>'{audit,request,reason}' is not null then r:=r||jsonb_build_object('reason',terms#>>'{audit,request,reason}');end if;

 when 'finance_get_v1','collection_correct_preview_v1','collection_correct_apply_v1','sale_refund_preview_v1','sale_refund_apply_v1','instructor_payment_record_v1','instructor_payment_correct_v1' then
  terms:=private.p03_finance(p_operation,r,org,center,actor_account,person,operation_id,p_ids,p_aux);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';version_n:=coalesce((terms->>'version')::bigint,1);audit_delta:=terms->'audit';
  if terms->>'reason' is not null then r:=r||jsonb_build_object('reason',terms->>'reason');end if;
 else perform private.fail('NOT_FOUND');
 end case;
 return row(out,record_id,version_n,subject,audit_delta,r,center,person)::private.operation_result;
end
$domain$;
revoke all on function private.execute_sale_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,uuid,uuid) from public,anon,authenticated;
grant execute on function private.execute_sale_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,uuid,uuid) to service_role;

-- Discipline, policy and scoped settings commands.
create function private.execute_configuration_operation(
 p_operation text, r jsonb, org uuid, center uuid,
 person uuid, actor_account uuid, record_id uuid, operation_id uuid,
 p_ids uuid[], p_aux jsonb, cm boolean, org_reader boolean,
 p_session_id uuid
) returns private.operation_result
language plpgsql security invoker set search_path='' as $domain$
#variable_conflict use_column
declare
 version_n bigint:=1;
 subject text:='organizations';
 out jsonb;
 entry jsonb;
 limit_n bigint;
 selected uuid;
 token text;
 scope_hash text;
 audit_delta jsonb;
 start_at timestamptz;
 terms jsonb;
begin
 case p_operation
 when 'discipline_save_v1' then
  if r->>'discipline_id' is null then insert into core.disciplines(id,org_id,name,state) values(record_id,org,r->>'name',r->>'state');
  else
   record_id:=(r->>'discipline_id')::uuid;
   update core.disciplines set name=r->>'name',state=r->>'state',version=version+1 where org_id=org and id=record_id and version=(r->>'expected_version')::bigint returning version into version_n;
   if not found then perform private.fail('VERSION_CONFLICT');end if;
  end if;subject:='disciplines';

 when 'center_discipline_set_v1' then
  if not exists(select 1 from core.disciplines where org_id=org and id=(r->>'discipline_id')::uuid and state='active') then perform private.fail('NOT_FOUND');end if;
  select id into selected from core.center_disciplines where org_id=org and center_id=center and discipline_id=(r->>'discipline_id')::uuid;
  if found then
   update core.center_disciplines set state=r->>'state',version=version+1 where id=selected and version=(r->>'expected_version')::bigint returning version into version_n;
   if not found then perform private.fail('VERSION_CONFLICT');end if;record_id:=selected;
  else
   if r ? 'expected_version' then perform private.fail('VERSION_CONFLICT');end if;
   insert into core.center_disciplines(id,org_id,center_id,discipline_id,state) values(record_id,org,center,(r->>'discipline_id')::uuid,r->>'state');
  end if;subject:='center_disciplines';

 when 'disciplines_list_v1' then
  if r->>'center_id' is not null then
   perform private.assert_center(org,(r->>'center_id')::uuid);
   if not org_reader and not private.is_manager(org,person,(r->>'center_id')::uuid) then perform private.fail('FORBIDDEN');end if;
  end if;

  if not org_reader and not exists(select 1 from core.centers c where c.org_id=org and c.state='active' and private.center_accessible(org,c.id) and private.is_manager(org,person,c.id)) then perform private.fail('FORBIDDEN');end if;
  if r#>>'{page,sort}' is not null and r#>>'{page,sort}'<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
  scope_hash:=encode(extensions.digest((r-'request_id'-'page')::text,'sha256'),'hex');entry:=null;
  if r#>>'{page,cursor}' is not null then
   begin entry:=convert_from(decode(r#>>'{page,cursor}','hex'),'UTF8')::jsonb;
    if jsonb_typeof(entry)<>'object' or entry->>'scope' is distinct from scope_hash or entry->>'at' is null or entry->>'id' is null then perform private.fail('VALIDATION_FAILED');end if;
    start_at:=(entry->>'at')::timestamptz;selected:=(entry->>'id')::uuid;
   exception when others then perform private.fail('VALIDATION_FAILED');end;
  end if;
  limit_n:=coalesce((r#>>'{page,limit}')::int,50);
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'state',x.state,'version',x.version,'_at',x.created_at) order by x.created_at,x.id),'[]'::jsonb) into out from
   (select d.* from core.disciplines d where d.org_id=org and (r->>'center_id' is null or exists(select 1 from core.center_disciplines local_d where local_d.org_id=org and local_d.discipline_id=d.id and local_d.center_id=(r->>'center_id')::uuid)) and (org_reader or (d.state='active' and exists(select 1 from core.center_disciplines cd join core.centers c on c.org_id=cd.org_id and c.id=cd.center_id where cd.org_id=org and cd.discipline_id=d.id and cd.state='active' and c.state='active' and private.center_accessible(org,c.id) and private.is_manager(org,person,c.id)))) and (entry is null or (d.created_at,d.id)>(start_at,selected)) order by d.created_at,d.id limit limit_n+1) x;
  token:=null;
  if jsonb_array_length(out)>limit_n then
   out:=out-(jsonb_array_length(out)-1);entry:=out->(jsonb_array_length(out)-1);
   token:=encode(convert_to(jsonb_build_object('scope',scope_hash,'at',entry->>'_at','id',entry->>'id')::text,'UTF8'),'hex');
  end if;
  select coalesce(jsonb_agg(v-'_at' order by n),'[]'::jsonb) into out from jsonb_array_elements(out) with ordinality a(v,n);
  out:=jsonb_build_object('items',out,'next_cursor',token);

 when 'policy_publish_v1' then
  if r->>'key'='sale_discount_percent_upper' and center is not null then perform private.fail('VALIDATION_FAILED');end if;

  terms:=private.lesson_dispatch(p_operation,r,org,center,actor_account,person,operation_id,p_ids,p_aux);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';audit_delta:=terms->'audit';
  if terms#>>'{audit,request,reason}' is not null then r:=r||jsonb_build_object('reason',terms#>>'{audit,request,reason}');end if;

 when 'policies_get_v1' then
  if not org_reader and not cm then perform private.fail('FORBIDDEN');end if;
  select coalesce(jsonb_agg(jsonb_build_object('key',x.key,'scope',case when x.scope_center_id is null then jsonb_build_object('kind','organization') else jsonb_build_object('kind','center','center_id',x.scope_center_id) end,'value',case when x.key in ('request_window','reservation_window') and x.value->>'opens_minutes_before'=x.value->>'closes_minutes_before'
     then x.value||jsonb_build_object('closed',true) else x.value end,
    'effective_at',x.effective_at,'mandatory',x.mandatory,'version',x.version) ||
    case when x.key='waitlist_offer_minutes' then jsonb_build_object('offer_duration_usable',coalesce((x.value->>'value')::numeric between 1 and 2147483647,false))
     else '{}'::jsonb end order by x.key),'[]'::jsonb) into out
   from (select p.* from (select distinct p.key from core.policy_versions p where p.org_id=org and (jsonb_array_length(r->'keys')=0 or p.key in(select jsonb_array_elements_text(r->'keys')))) k cross join lateral private.policy_at(org,center,k.key,clock_timestamp()) p where p.id is not null) x;

 when 'settings_catalog_get_v1','settings_get_v1','settings_update_v1','settings_reset_preview_v1','settings_reset_apply_v1','settings_history_get_v1' then
  out:=private.frontend_settings_execute(p_operation,r,actor_account,person,operation_id,p_ids,coalesce(p_aux,'{}')||jsonb_build_object('catalog_session_id',p_session_id));record_id:=actor_account;subject:='accounts';
 else perform private.fail('NOT_FOUND');
 end case;
 if p_operation in ('discipline_save_v1','center_discipline_set_v1') then
  perform private.discipline_presentation_write(p_operation,r,org,center,record_id);
  if r?'presentation' then audit_delta:=coalesce(audit_delta,'{}'::jsonb)||jsonb_build_object('presentation',r->'presentation');end if;
 elsif p_operation='disciplines_list_v1' and coalesce((r->>'include_presentation')::boolean,false) then
  out:=jsonb_set(out,'{items}',coalesce((select jsonb_agg(x||jsonb_build_object('presentation',private.discipline_presentation_view(org,(x->>'id')::uuid,(r->>'center_id')::uuid)) order by n)
   from jsonb_array_elements(out->'items') with ordinality e(x,n)),'[]'::jsonb));
 end if;
 return row(out,record_id,version_n,subject,audit_delta,r,center,person)::private.operation_result;
end
$domain$;
revoke all on function private.execute_configuration_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid) from public,anon,authenticated;
grant execute on function private.execute_configuration_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid) to service_role;

-- Edit only the reviewed predecessor, leaving the existing function OID, ACL and
-- untouched operation bodies in place. The splice table is in reverse source order.
do $patch$
declare
 dispatcher regprocedure:='private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure;
 original_body text:=(select prosrc from pg_proc where oid=dispatcher);
 definition text:=pg_get_functiondef(dispatcher);
 revised_body text:=original_body;
 edit record;
begin
 if encode(sha256(convert_to(original_body,'UTF8')),'hex')<>'06c0fca213e5420d14c1f1d33e76630e35127ad7736d5fdf36f6c11a3ac3abb3' then
  raise exception 'Unexpected operation dispatcher definition';
 end if;
 for edit in select * from (values
  -- if p_operation in ('discipline_save_v1','center_discipline_set_v1') then
  (170917,1635,''),
  -- elsif p_operation='sale_apply_v1' then perform private.settlement_sync(org,null,record_id,operation_id,p_
  (168297,118,$new$
 end if;$new$),
  -- if p_operation='sale_apply_v1' then
  (167748,242,''),
  -- when 'settings_template_resolve_v1' then out:=private.work_template_resolve(r,org,actor.id,person);
  (162288,99,$new$when 'settings_template_resolve_v1' then null; -- The authorization phase resolves the actual template scope.$new$),
  -- when 'settings_catalog_get_v1','settings_get_v1','settings_update_v1','settings_reset_preview_v1','settin
  (161568,365,''),
  -- when 'account_access_revoke_v1','account_link_remove_v1' then
  (157461,232,''),
  -- when 'products_list_v1' then out:=private.catalog_page(r,org,person,center);
  (152120,3569,$new$
 when 'leads_list_v1','lead_save_v1','crm_activity_save_v1','trial_offer_create_v1','trial_registration_confirm_v1','lead_convert_v1','crm_followup_list_v1','publication_set_v1','public_application_review_v1' then
  terms:=private.p04_command(p_operation,r,org,center,person,actor.id,operation_id,p_ids);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';version_n:=coalesce((terms->>'version')::bigint,1);
  if p_operation='lead_save_v1' and r?'pipeline' then
   audit_delta:=audit_delta||jsonb_build_object('pipeline_after',(select pipeline from core.leads where org_id=org and id=record_id));
  end if;
$new$),
  -- when 'disciplines_list_v1' then
  (119289,31491,$new$
 when 'instructor_agreement_publish_v1','instructor_agreements_list_v1','negcredit_valuation_set_v1','management_state_get_v1' then
  if p_operation='management_state_get_v1' and r->>'operation' in ('waitlist_join_v1','waitlist_leave_v1','seat_offer_accept_v1','seat_offer_reject_v1') then
   out:=private.p01_wait_page(r,org,person,center);terms:=jsonb_build_object('data',out,'subject','waitlist_entries');
  elsif p_operation='management_state_get_v1' and r->>'operation' like 'lesson_request_%' then
   out:=private.p01_requests_page(r||(r#>'{selector,key}'),org,person,center);terms:=jsonb_build_object('data',out,'subject','lesson_requests');
  elsif p_operation='management_state_get_v1' and private.is_crm_management_operation(r->>'operation') then
   terms:=private.p04_management(r,org,center,person);
  elsif p_operation='management_state_get_v1' and r->>'operation' in ('document_publication_preview_v1','document_upload_prepare_v1','document_version_publish_v1','file_upload_complete_v1','notification_mark_read_v1','notification_preferences_set_v1','segment_save_v1','automation_save_v1','document_accept_v1') then
   terms:=private.p05_management(r,org,center,person,actor.id);
  elsif p_operation='management_state_get_v1' and r->>'operation' in ('report_export_start_v1','import_upload_prepare_v1','import_preview_v1','import_apply_v1') then
   terms:=private.p06_management(r,org,center,person,actor.id);
  elsif p_operation='management_state_get_v1' and r->>'operation' in ('account_access_revoke_v1','account_link_remove_v1') then
   terms:=private.p07_revoke_management(r,org,center,person);
  elsif p_operation='management_state_get_v1' and r->>'operation'='account_profile_update_v1' then
   terms:=private.p07_profile_management(r,actor.id);
  elsif p_operation='management_state_get_v1' and r->>'operation' in ('person_merge_preview_v1','person_merge_approve_v1') then
   terms:=private.p07_merge_management(r,org,center,person,actor.id);
  elsif p_operation='management_state_get_v1' and r->>'operation' in ('subscription_period_change_request_v1','subscription_upgrade_quote_v1','subscription_downgrade_request_v1','subscription_change_cancel_v1','subscription_renewal_set_v1','saas_grace_extend_v1') then
   terms:=private.p07_subscription_management(r,org,person,platform);
  elsif p_operation='management_state_get_v1' and r->>'operation'='availability_save_v1' then
   terms:=private.starter_availability_management(r,org,center,actor.id);
  else
   terms:=private.earnings_management(p_operation,r,org,center,actor.id,person,operation_id,p_ids);
  end if;
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';$new$),
  -- when 'permission_set_v1' then
  (109635,1809,''),
  -- perform private.purchase_use(record_id,org,center,target,entry);
  (69886,5742,$new$  perform private.complete_initial_sale(org,center,person,target,record_id,operation_id,p_ids,
   pv,preview,entry,terms->'sale'->'deficits',start_at,end_at,token);
  subject:='sales';$new$),
  -- when 'product_state_set_v1' then
  (62097,3143,$new$
 when 'product_state_set_v1','product_publish_v1','collection_record_v1','entitlements_get_v1',
      'products_list_v1','credit_adjust_v1','entitlement_extend_v1','freeze_preview_v1',
      'freeze_apply_v1','freeze_end_preview_v1','freeze_end_apply_v1','freeze_cancel_preview_v1',
      'freeze_cancel_apply_v1','sale_terminate_preview_v1','sale_terminate_apply_v1','sale_change_preview_v1',
      'sale_change_apply_v1','sale_renew_preview_v1','sale_renew_apply_v1','finance_get_v1',
      'collection_correct_preview_v1','collection_correct_apply_v1','sale_refund_preview_v1','sale_refund_apply_v1',
      'instructor_payment_record_v1','instructor_payment_correct_v1' then
  select d.data,d.primary_id,d.entity_version,d.subject_table,d.audit_diff,d.audited_request,d.effective_center_id,d.actor_person_id
  into out,record_id,version_n,subject,audit_delta,r,center,person
  from private.execute_sale_operation(p_operation,r,org,center,person,actor.id,record_id,operation_id,
   p_ids,p_aux,p_actor_auth_id,p_session_id) d;$new$),
  -- when 'center_manager_assign_v1','manager_self_assign_center_v1','org_manager_assign_v1','role_assign_v1'
  (49549,9983,$new$
 when 'discipline_save_v1','center_discipline_set_v1','disciplines_list_v1','policy_publish_v1',
      'policies_get_v1','settings_catalog_get_v1','settings_get_v1','settings_update_v1',
      'settings_reset_preview_v1','settings_reset_apply_v1','settings_history_get_v1' then
  select d.data,d.primary_id,d.entity_version,d.subject_table,d.audit_diff,d.audited_request,d.effective_center_id,d.actor_person_id
  into out,record_id,version_n,subject,audit_delta,r,center,person
  from private.execute_configuration_operation(p_operation,r,org,center,person,actor.id,record_id,operation_id,
   p_ids,p_aux,cm,org_reader,p_session_id) d;$new$),
  -- when 'person_get_v1' then
  (41108,1951,$new$
 when 'person_get_v1','people_list_v1','center_manager_assign_v1','manager_self_assign_center_v1',
      'org_manager_assign_v1','role_assign_v1','role_revoke_preview_v1','center_manager_revoke_v1',
      'org_manager_revoke_v1','role_revoke_v1','person_create_v1','student_activate_v1',
      'account_access_send_v1','account_access_accept_v1','permission_set_v1','person_discipline_set_v1',
      'student_deactivate_v1','person_update_v1','roles_list_v1','account_access_revoke_v1',
      'account_link_remove_v1' then
  select d.data,d.primary_id,d.entity_version,d.subject_table,d.audit_diff,d.audited_request,d.effective_center_id,d.actor_person_id
  into out,record_id,version_n,subject,audit_delta,r,center,person
  from private.execute_people_operation(p_operation,r,org,center,person,actor.id,record_id,operation_id,
   p_ids,p_aux,cm,org_reader,inv.id,usr.email) d;
 when 'session_get_v1','calendar_get_v1','reservation_list_v1','class_save_v1',
      'session_create_v1','reservation_create_v1','reservation_capacity_override_v1','reservation_cancel_v1',
      'room_save_v1','availability_save_v1','availability_exception_save_v1','program_preview_v1',
      'session_change_preview_v1','program_apply_v1','session_change_apply_v1','session_capacity_set_v1',
      'session_assignment_set_v1','class_assignment_set_v1','negative_limits_get_v1','negative_limit_set_v1',
      'reservation_impact_preview_v1','reservation_impact_apply_v1','attendance_get_v1','attendance_mark_v1',
      'attendance_block_v1','attendance_close_v1','attendance_correct_preview_v1','attendance_correct_apply_v1',
      'attendance_start_v1','lesson_request_create_v1','lesson_request_withdraw_v1','lesson_request_reject_v1',
      'lesson_request_offer_alternative_v1','lesson_request_accept_alternative_v1','lesson_request_approve_v1','waitlist_join_v1',
      'waitlist_leave_v1','seat_offer_accept_v1','seat_offer_reject_v1','session_cancel_preview_v1',
      'session_cancel_apply_v1','replacement_session_create_v1' then
  select d.data,d.primary_id,d.entity_version,d.subject_table,d.audit_diff,d.audited_request,d.effective_center_id,d.actor_person_id
  into out,record_id,version_n,subject,audit_delta,r,center,person
  from private.execute_schedule_operation(p_operation,r,org,center,person,actor.id,record_id,operation_id,
   p_ids,p_aux,cm,org_reader,trace,cancel_session_id,p_actor_auth_id,p_session_id) d;$new$),
  -- not exists(select 1 from core.permission_overrides where org_id=org and center_id=center and person_id=pe
  (23363,253,$new$private.staff_grant(org,person,center,'reservation.write') is not true$new$),
  -- if not cm and not ((private.current_plan_name(org)<>'starter' and private.has_role(org,person,'staff',cen
  (20639,397,$new$  if not cm and not private.staff_grant(org,person,center,perm_code) then perform private.fail('FORBIDDEN');end if;
$new$),
  -- perform private.work_template_resolve(r,org,actor.id,person)
  (18747,60,$new$out:=private.work_template_resolve(r,org,actor.id,person)$new$),
  -- schedule_plan jsonb;schedule_rows jsonb;schedule_blockers jsonb;schedule_error_detail text;schedule_requi
  (1551,262,'')
 ) as edits(start_at,span,replacement) order by start_at desc
 loop
  revised_body:=overlay(revised_body placing edit.replacement from edit.start_at for edit.span);
 end loop;
 execute overlay(definition placing revised_body from strpos(definition,original_body) for length(original_body));
end
$patch$;

commit;
