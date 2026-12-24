-- Decisions stay with managers: classes, weekly programs, capacity, cancellation,
-- event terms and publishing, discounts, capacity overrides and package duration.
-- Staff may be given the daily work on single sessions and event drafts.
begin;

insert into private.runtime_operations(name,permission,billing_class,features) values('event_duty_verify_v1','event.close','maintenance',array['F20','F29']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
insert into private.runtime_operations(name,permission,billing_class,features) values('publication_set_v1','center.manage','config',array['F25']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
insert into private.runtime_operations(name,permission,billing_class,features) values('event_actual_start_correct_v1','event.close','maintenance',array['F29']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
insert into private.runtime_operations(name,permission,billing_class,features) values('class_assignment_set_v1','center.manage','config',array['F10','F14']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
insert into private.runtime_operations(name,permission,billing_class,features) values('class_save_v1','center.manage','new',array['F10']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
insert into private.runtime_operations(name,permission,billing_class,features) values('event_cancel_apply_v1','event.close','maintenance',array['F29']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
insert into private.runtime_operations(name,permission,billing_class,features) values('event_cancel_preview_v1','event.close','maintenance',array['F29']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
insert into private.runtime_operations(name,permission,billing_class,features) values('event_publish_v1','event.close','config',array['F25','F29']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
insert into private.runtime_operations(name,permission,billing_class,features) values('program_apply_v1','center.manage','new',array['F08','F10']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
insert into private.runtime_operations(name,permission,billing_class,features) values('program_preview_v1','center.manage','new',array['F08','F10']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
insert into private.runtime_operations(name,permission,billing_class,features) values('session_cancel_apply_v1','center.manage','maintenance',array[]::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
insert into private.runtime_operations(name,permission,billing_class,features) values('session_cancel_preview_v1','center.manage','maintenance',array[]::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
insert into private.runtime_operations(name,permission,billing_class,features) values('session_capacity_set_v1','center.manage','maintenance',array['F08']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;

-- Event terms belong to the manager. A draft that staff opened, or a duty that
-- staff added, waits for the manager's terms and fees before it can be published.
alter table core.events add column if not exists terms_pending boolean not null default false;

create or replace function private.settable_team_permissions() returns text[]
language sql immutable security invoker set search_path='' as $$
 select array['person.manage','person.activate','invite.student','reservation.write','attendance.draft',
  'sale.write','finance.collect','sale.discount','request.write','request.resolve','crm.daily',
  'person.read','schedule.read','crm.read','product.read','schedule.manage','event.manage']
$$;

create or replace function private.staff_only_permissions() returns text[]
language sql immutable security invoker set search_path='' as $$
 select array['person.read','schedule.read','crm.read','product.read','schedule.manage','event.manage']
$$;

create or replace function private.staff_permission_reads() returns table(permission text,read_permission text,native_read boolean)
language sql immutable security invoker set search_path='' as $$
 values ('person.manage','person.read',true),('person.activate','person.read',false),('invite.student','person.read',false),
  ('reservation.write','person.read',true),('finance.collect','person.read',true),('sale.write','person.read',false),
  ('reservation.write','schedule.read',true),('attendance.draft','schedule.read',true),('request.write','schedule.read',false),
  ('request.resolve','schedule.read',false),
  ('schedule.manage','schedule.read',false),('event.manage','schedule.read',false),
  ('crm.daily','crm.read',true),
  ('sale.write','product.read',true)
$$;

-- A discount and a place above the capacity are decisions. A staff choice stored
-- before this rule no longer has an effect.
create function private.manager_decision_permissions() returns text[]
language sql immutable security invoker set search_path='' as $$
 select array['sale.discount','reservation.capacity_override']
$$;

create or replace function private.staff_grant(org uuid,person uuid,center uuid,perm text) returns boolean
language sql stable security invoker set search_path='' as $$
 select case when perm<>all(private.manager_decision_permissions()) and exists(
  select 1 from core.permission_overrides o
  where o.org_id=org and o.center_id=center and o.person_id=person and o.permission=perm and o.enabled
 ) then private.staff_permission_effective(
  private.current_plan_name(org),private.has_role(org,person,'staff',center),true
 ) else false end
$$;

-- Close the old staff choices, so that a later promotion does not bring them back.
update core.permission_overrides o set enabled=false,version=version+1
where o.permission=any(private.manager_decision_permissions()) and o.enabled and not exists(
 select 1 from core.role_assignments r where r.org_id=o.org_id and r.scope_center_id=o.center_id and r.person_id=o.person_id
  and r.role='center_manager' and r.state='active');

-- The discount is the one permission that a manager also needs as an explicit grant.
create or replace function private.team_permission_applies(perm text,target_staff boolean,target_instructor boolean,target_manager boolean) returns boolean
language sql immutable security invoker set search_path='' as $$
 select case when $1='sale.discount' then $4 else $2 or ($3 and $1<>all(private.staff_only_permissions())) end
$$;

create function private.center_grant(org uuid,actor uuid,center uuid,perm text) returns boolean
language sql stable security invoker set search_path='' as $$
 select coalesce(private.is_manager(org,actor,center),false) or coalesce(private.staff_grant(org,actor,center,perm),false)
$$;

-- The revoke preview lists a permission when one of the plan's operations uses
-- it. Lead and catalog reads have no operation of their own, so their area
-- write represents them.
do $patch$
declare body text:=pg_get_functiondef('private.center_manager_revoke_impact'::regproc);change record;
begin
 for change in select * from (values
  ($a$   where s.org_id=a.org_id and op.features<@v.features)
 ), center_permissions as ($a$,
   $b$   where s.org_id=a.org_id and op.features<@v.features)
 ), readable_permissions as (
  select permission from plan_permissions
  union select 'crm.read' from plan_permissions where permission='crm.daily'
  union select 'product.read' from plan_permissions where permission='product.manage'
 ), center_permissions as ($b$),
  ($a$exists(select 1 from plan_permissions allowed where allowed.permission=p.code)$a$,
   $b$exists(select 1 from readable_permissions allowed where allowed.permission=p.code)$b$),
  ($a$  select unnest(private.settable_team_permissions()||array[
$a$,
   $b$  select distinct unnest(private.settable_team_permissions()||array['reservation.capacity_override',
$b$),
  ($a$     when 'sale.discount' then not private.staff_grant(a.org_id,a.person_id,a.scope_center_id,'sale.write')$a$,
   $b$     when 'sale.discount' then true$b$),
  ($a$     when 'finance.read' then not org_reader
$a$,
   $b$     when 'crm.read' then not private.staff_read_grant(a.org_id,a.person_id,a.scope_center_id,p.code)
     when 'product.read' then not private.staff_read_grant(a.org_id,a.person_id,a.scope_center_id,p.code)
     when 'finance.read' then not org_reader
$b$)) v(anchor,replacement) loop
  if cardinality(string_to_array(body,change.anchor))<>2 then raise exception 'Manager revoke preview anchor drift: %',left(change.anchor,60);end if;
  body:=replace(body,change.anchor,change.replacement);
 end loop;
 execute body;
end$patch$;

-- Rooms, disciplines and duty holders are choices on both schedule and event forms.
create function private.program_editor(org uuid,actor uuid,center uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select private.center_grant(org,actor,center,'schedule.manage') or private.center_grant(org,actor,center,'event.manage')
$$;

create or replace function private.staff_event_readable(org uuid,actor uuid,center uuid,event_state text) returns boolean
language sql stable security invoker set search_path='' as $$
 select private.schedule_staff($1,$2,$3) and ($4<>'draft' or coalesce(private.staff_grant($1,$2,$3,'event.manage'),false))
$$;

-- Schedule editors choose from the center's instructors and assistants only.
create function private.duty_directory_reader(org uuid,actor uuid,center uuid,role_filter text) returns boolean
language sql stable security invoker set search_path='' as $$
 select $3 is not null and coalesce($4 in ('instructor','assistant'),false) and private.program_editor($1,$2,$3)
$$;

create function private.duties_without_pay(duties jsonb) returns jsonb
language sql immutable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(d-'agreement_id'-'offer_terms' order by n),'[]'::jsonb) from jsonb_array_elements(duties) with ordinality x(d,n)
$$;

-- Staff open a session inside the capacity that a manager set: the class's latest
-- program, the cancelled session being replaced, or the room when the class has none.
create function private.staff_session_capacity(op text,r jsonb,org uuid,center uuid) returns void
language plpgsql stable security invoker set search_path='' as $$
declare defined jsonb;wanted jsonb:=r->'capacity';
begin
 if op='replacement_session_create_v1' then
  select jsonb_build_object('nominal',s.nominal,'maximum',s.maximum,'categories',to_jsonb(s.category_capacities)) into defined
  from core.sessions s where s.org_id=org and s.center_id=center and s.id=(r->>'replaces_id')::uuid;
  if defined is null then perform private.fail('NOT_FOUND');end if;
 else
  select p.spec_snapshot->'capacity' into defined from core.program_versions p
  where p.org_id=org and p.center_id=center and p.class_id=(r->>'class_id')::uuid and p.state='active' and p.spec_snapshot#>'{capacity,nominal}' is not null
  order by p.created_at desc,p.id desc limit 1;
  if defined is null and not exists(select 1 from jsonb_array_elements(r->'resources') x where x->>'kind'='room') then
   perform private.fail('POLICY_NOT_CONFIGURED');
  end if;
 end if;
 if (wanted->>'nominal')::bigint>(defined->>'nominal')::bigint or (wanted->>'maximum')::bigint>(defined->>'maximum')::bigint
  or nullif(wanted->'categories','null'::jsonb) is distinct from nullif(defined->'categories','null'::jsonb) then
  perform private.fail('FORBIDDEN');
 end if;
end$$;

-- An apply command is checked against its stored preview request, so a preview
-- made while the actor was a manager cannot carry manager-only choices.
create function private.staff_program_guard(op text,r jsonb,org uuid,center uuid) returns void
language plpgsql stable security invoker set search_path='' as $$
declare source jsonb:=r;
begin
 if op='session_change_apply_v1' then
  select p.payload->'request' into source from private.preview_payloads p join core.previews v on v.id=p.preview_id
  where v.org_id=org and v.id=(r#>>'{preview,id}')::uuid;
 end if;
 -- Instructor pay.
 if jsonb_path_exists(source,'$.**.offer_terms') or jsonb_path_exists(source,'$.**.agreement_id ? (@ != null)') then
  perform private.fail('FORBIDDEN');
 end if;
 -- The weekly program and the capacity.
 if op in ('session_change_preview_v1','session_change_apply_v1') and (source->>'scope'<>'single' or source->'patch' ? 'capacity') then
  perform private.fail('FORBIDDEN');
 end if;
 -- Event terms and duty fees.
 if op='event_save_v1' and (source ? 'terms' or jsonb_path_exists(source,'$.assignments[*].fee_minor') or jsonb_path_exists(source,'$.assignments[*].currency')) then
  perform private.fail('FORBIDDEN');
 end if;
end$$;

-- A special offer that still waits for its answer is the manager's decision. Staff
-- cannot save a duty for the same instructor, because that would replace the offer.
create function private.staff_special_offer_guard(org uuid,session uuid,duties jsonb) returns void
language plpgsql stable security invoker set search_path='' as $$
begin
 if exists(select 1 from jsonb_array_elements(duties) d join private.instructor_offers o
   on o.org_id=org and o.person_id=(d->>'person_id')::uuid
  where d->>'duty'='instructor' and o.state='pending' and o.agreement_id is null
   and o.sessions @> jsonb_build_array(jsonb_build_object('session_id',session))) then perform private.fail('FORBIDDEN');end if;
end$$;

-- Staff never choose pay, so an instructor who already has a duty or an open offer
-- on the session keeps the agreement behind it. When the last offer for the
-- session carried a manager's special terms, only a manager can assign that
-- instructor again after the duty or the offer was removed.
create function private.staff_duty_terms(org uuid,session uuid,duties jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare item jsonb;result jsonb:='[]';held core.session_assignments;offered private.instructor_offers;
begin
 perform private.staff_special_offer_guard(org,session,duties);
 for item in select d from jsonb_array_elements(duties) with ordinality x(d,n) order by n loop
  if item->>'agreement_id' is null and item->>'duty'='instructor' then
   select * into held from core.session_assignments a where a.org_id=org and a.session_id=session and a.state='active'
    and a.duty='instructor' and a.person_id=(item->>'person_id')::uuid;
   if held.agreement_id is not null then
    item:=item||jsonb_build_object('agreement_id',held.agreement_id,'origin_class_assignment_id',held.origin_class_assignment_id);
   else
    select * into offered from private.instructor_offers o where o.org_id=org and o.person_id=(item->>'person_id')::uuid
     and o.sessions @> jsonb_build_array(jsonb_build_object('session_id',session)) order by o.created_at desc,o.id desc limit 1;
    if offered.id is not null then
     if offered.agreement_id is null or exists(select 1 from core.instructor_agreements a
      where a.org_id=org and a.id=offered.agreement_id and a.session_only) then perform private.fail('FORBIDDEN');end if;
     if offered.state='pending' then item:=item||jsonb_build_object('agreement_id',offered.agreement_id);end if;
    end if;
   end if;
  end if;
  result:=result||jsonb_build_array(item);
 end loop;
 return result;
end$$;

-- Managers send the terms and every duty fee. Staff edit drafts only: the stored
-- terms and fees stay, and what is still missing marks the draft as pending.
create function private.event_save_plan(org uuid,center uuid,r jsonb,manager boolean) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare stored core.events;terms jsonb;duties jsonb;pending boolean;
begin
 if manager then
  if coalesce(r->'terms','null'::jsonb)='null'::jsonb
   or exists(select 1 from jsonb_array_elements(r->'assignments') d where d->>'fee_minor' is null or d->>'currency' is null) then
   perform private.fail('VALIDATION_FAILED');
  end if;
  return jsonb_build_object('terms',r->'terms','duties',r->'assignments','pending',false);
 end if;
 select * into stored from core.events e where e.org_id=org and e.center_id=center and e.id=(r->>'event_id')::uuid;
 if stored.id is not null and stored.state<>'draft' then perform private.fail('FORBIDDEN');end if;
 terms:=coalesce(stored.terms,jsonb_build_object('fee_minor','0',
  'currency',coalesce((select p.currency from core.product_versions p where p.org_id=org order by p.effective_at desc,p.id desc limit 1),'TRY'),
  'full_payment_required',false,'allowed_product_version_ids','[]'::jsonb,
  'cancellation',jsonb_build_object('cutoff_minutes',null,'before_cutoff','release','after_cutoff','release','no_show','release'),
  'refund',jsonb_build_object('method','none')));
 select coalesce(jsonb_agg(d||jsonb_build_object('fee_minor',coalesce(a.fee_minor,0)::text,'currency',coalesce(a.currency,terms->>'currency')) order by n),'[]'::jsonb),
  coalesce(stored.terms_pending,true) or coalesce(bool_or(a.id is null),false) into duties,pending
 from jsonb_array_elements(r->'assignments') with ordinality x(d,n)
 left join core.event_assignments a on a.org_id=org and a.event_id=stored.id and a.person_id=(d->>'person_id')::uuid and a.duty=d->>'duty';
 return jsonb_build_object('terms',terms,'duties',duties,'pending',pending);
end$$;

revoke all on function private.center_grant(uuid,uuid,uuid,text),private.program_editor(uuid,uuid,uuid),
 private.duty_directory_reader(uuid,uuid,uuid,text),private.duties_without_pay(jsonb),
 private.staff_program_guard(text,jsonb,uuid,uuid),private.staff_session_capacity(text,jsonb,uuid,uuid),
 private.staff_duty_terms(uuid,uuid,jsonb), private.staff_special_offer_guard(uuid,uuid,jsonb), private.event_save_plan(uuid,uuid,jsonb,boolean),private.manager_decision_permissions() from public,anon,authenticated;
grant execute on function private.center_grant(uuid,uuid,uuid,text),private.program_editor(uuid,uuid,uuid),
 private.duty_directory_reader(uuid,uuid,uuid,text),private.duties_without_pay(jsonb),
 private.staff_program_guard(text,jsonb,uuid,uuid),private.staff_session_capacity(text,jsonb,uuid,uuid),
 private.staff_duty_terms(uuid,uuid,jsonb), private.staff_special_offer_guard(uuid,uuid,jsonb), private.event_save_plan(uuid,uuid,jsonb,boolean),private.manager_decision_permissions() to service_role;

do $patch$
declare change record;target regprocedure;body text;
begin
 for change in select * from (values
  ('execute_operation',
   $a$perm_code in ('center.manage','schedule.manage','product.manage','entitlement.correct','finance.refund','event.manage','event.close','attendance.correct','attendance.block') then perform$a$,
   $b$perm_code in ('center.manage','product.manage','entitlement.correct','finance.refund','event.close','attendance.correct','attendance.block') then perform$b$),
  ('execute_operation',
   $a$ elsif perm_code in ('person.manage','person.activate','sale.write','finance.collect') then
$a$,
   $b$ elsif perm_code in ('schedule.manage','event.manage') then
  if not private.center_grant(org,person,center,perm_code) then perform private.fail('FORBIDDEN');end if;
  if not cm then perform private.staff_program_guard(p_operation,r,org,center);end if;
 elsif perm_code in ('person.manage','person.activate','sale.write','finance.collect') then
$b$),
  ('execute_operation',$a$terms jsonb;do_consume bool;$a$,$b$terms jsonb;event_plan jsonb;do_consume bool;$b$),
  ('execute_operation',
   $a$ when 'event_save_v1' then
$a$,
   $b$ when 'event_save_v1' then
  event_plan:=private.event_save_plan(org,center,r,cm);r:=r||jsonb_build_object('terms',event_plan->'terms');
$b$),
  ('execute_operation',
   $a$jsonb_array_elements(r->'assignments') loop$a$,
   $b$jsonb_array_elements(event_plan->'duties') loop$b$),
  ('execute_operation',$a$maximum,state,terms,published,attendance_state,attendance_revision)$a$,$b$maximum,state,terms,terms_pending,published,attendance_state,attendance_revision)$b$),
  ('execute_operation',$a$'draft',r->'terms',false,'open',0);$a$,$b$'draft',r->'terms',(event_plan->>'pending')::boolean,false,'open',0);$b$),
  ('execute_operation',$a$terms=r->'terms',version=version+1$a$,$b$terms=r->'terms',terms_pending=(event_plan->>'pending')::boolean,version=version+1$b$),
  ('execute_operation',
   $a$  if not exists(select 1 from core.event_assignments where org_id=org and event_id=e.id and duty in ('instructor','assistant')) then perform private.fail('POLICY_NOT_CONFIGURED');end if;$a$,
   $b$  if e.terms_pending or not exists(select 1 from core.event_assignments where org_id=org and event_id=e.id and duty in ('instructor','assistant')) then perform private.fail('POLICY_NOT_CONFIGURED');end if;$b$),
  ('event_view',$a$'attendance_state',e.attendance_state,'version',e.version,$a$,$b$'attendance_state',e.attendance_state,'version',e.version)||case when e.terms_pending then '{"terms_pending":true}'::jsonb else '{}'::jsonb end||jsonb_build_object($b$),
  ('audit_row_state',$a$'price_minor',e.terms->>'fee_minor'$a$,$b$'price_minor',case when not e.terms_pending then e.terms->>'fee_minor' end$b$),
  ('center_permissions',
   $a$c.enabled and (a.staff or (a.manager and c.permission='sale.discount'))$a$,
   $b$c.enabled and case when c.permission='sale.discount' then a.manager else a.staff end$b$),
  ('permission_target_check',
   $a$  if (permission)<>all(private.settable_team_permissions()) then$a$,
   $b$  if (permission)<>all(private.settable_team_permissions()) or (permission='sale.discount' and not private.is_manager(org,target,center)) then$b$),
  ('permission_management_page',
   $a$ target_manager:=private.is_manager(org,target,center);
$a$,
   $b$ target_manager:=private.is_manager(org,target,center);
 if permission_code='sale.discount' and not target_manager and (target_staff or target_instructor) then perform private.fail('FORBIDDEN');end if;
$b$),
  ('sale_discount_availability',
   $a$ if not exists(select 1 from core.permission_overrides p$a$,
   $b$ if not private.is_manager(org,actor,center) or not exists(select 1 from core.permission_overrides p$b$),
  -- The manager decides how long a package lasts; staff choose its first day.
  ('sale_impact',
   $a$ if p.id is null or c.id is null then perform private.fail('NOT_FOUND');end if;$a$,
   $b$ if p.id is null or c.id is null then perform private.fail('NOT_FOUND');end if;
 if not private.is_manager(org,actor,center) then
  if p.suggested_validity_days is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  if (r->>'end_date')::date<>(r->>'start_date')::date+p.suggested_validity_days::int then perform private.fail('FORBIDDEN');end if;
 end if;$b$),
  ('management_center_command_authorize',
   $a$ perform private.assert_operation_center_manager(cm);$a$,
   $b$ if permission<>'schedule.manage' or not private.center_grant(org,person,center,permission) then
  perform private.assert_operation_center_manager(cm);
 end if;$b$),
  ('studio_management_page',
   $a$center is null or not private.is_manager(org,person,center)$a$,
   $b$center is null or not private.center_grant(org,person,center,'schedule.manage')$b$),
  ('studio_management_page',
   $a$ return jsonb_build_object('items',items,'next_cursor',token,'as_of',asof);$a$,
   $b$ if not private.is_manager(org,person,center) then
  select coalesce(jsonb_agg(case when x#>'{current,values,schedule,assignments}' is null then x
    else jsonb_set(x,'{current,values,schedule,assignments}',private.duties_without_pay(x#>'{current,values,schedule,assignments}')) end order by n),'[]'::jsonb)
  into items from jsonb_array_elements(items) with ordinality t(x,n);
 end if;
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',asof);$b$),
  ('instructor_attention_page',
   $a$center is null or not private.is_manager(org,person,center)$a$,
   $b$center is null or not private.center_grant(org,person,center,'schedule.manage')$b$),
  ('instructor_attention_page',
   $a$private.schedule_session_view(org,id,true)$a$,
   $b$private.schedule_session_view(org,id,private.is_manager(org,person,center))$b$),
  ('schedule_page',
   $a$(center is null or not private.is_manager(org,actor,center))$a$,
   $b$(center is null or not private.center_grant(org,actor,center,'schedule.manage'))$b$),
  ('schedule_page',
   $a$private.is_manager(org,actor,k.center_id) as enabled$a$,
   $b$private.center_grant(org,actor,k.center_id,'schedule.manage') as enabled$b$),
  ('session_management_attention',
   $a$private.is_manager(org,actor,s.center_id)$a$,
   $b$private.center_grant(org,actor,s.center_id,'schedule.manage')$b$),
  ('calendar_management_labels',
   $a$private.is_manager(p_org,p_actor,p_center)$a$,
   $b$private.program_editor(p_org,p_actor,p_center)$b$),
  ('capacity_rooms_page',
   $a$not private.is_manager(org,actor,center)$a$,
   $b$not private.program_editor(org,actor,center)$b$),
  ('event_management_labels',
   $a$p_event#>>'{venue,kind}'='internal' and center_manager$a$,
   $b$p_event#>>'{venue,kind}'='internal' and p_center is not null and private.program_editor(p_org,p_actor,p_center)$b$),
  ('event_projection',
   $a$where r.org_id=org and r.event_id=event and (manager or org_reader or$a$,
   $b$where r.org_id=org and r.event_id=event and (manager or org_reader or private.staff_grant(org,actor,r.center_id,'event.manage') or$b$),
  ('event_registration_payment',
   $a$private.is_org_reader(org,actor) or private.event_assignee(org,actor,event)$a$,
   $b$private.is_org_reader(org,actor) or private.staff_grant(org,actor,center,'event.manage') or private.event_assignee(org,actor,event)$b$),
  -- Checked after the receipt, so a retry of a finished command still replays.
  ('execute_schedule_operation',
   $a$  if r->>'format'='private' then perform private.require_feature(org,'F09');end if;$a$,
   $b$  if not private.is_manager(org,person,center) then perform private.staff_session_capacity(p_operation,r,org,center);end if;
  if r->>'format'='private' then perform private.require_feature(org,'F09');end if;$b$),
  ('execute_schedule_operation',
   $a$ when 'session_cancel_preview_v1','session_cancel_apply_v1','replacement_session_create_v1' then
$a$,
   $b$ when 'session_cancel_preview_v1','session_cancel_apply_v1','replacement_session_create_v1' then
  if p_operation='replacement_session_create_v1' and not private.is_manager(org,person,center) then perform private.staff_session_capacity(p_operation,r,org,center);end if;
$b$),
  ('execute_schedule_operation',
   $a$else schedule_plan:=private.schedule_build_change(org,center,r);end if;$a$,
   $b$elsif r#>'{patch,assignments}' is not null and not private.is_manager(org,person,center) then
   schedule_plan:=private.schedule_build_change(org,center,jsonb_set(r,'{patch,assignments}',private.staff_duty_terms(org,(r->>'session_id')::uuid,r#>'{patch,assignments}')));
  else schedule_plan:=private.schedule_build_change(org,center,r);end if;$b$),
  -- Checked again on apply, because the manager can send the offer after the preview.
  ('execute_schedule_operation',
   $a$schedule_rows:=schedule_plan->'rows';schedule_blockers:='[]';
$a$,
   $b$schedule_rows:=schedule_plan->'rows';schedule_blockers:='[]';
  if not private.is_manager(org,person,center) then
   perform private.staff_special_offer_guard(org,(x->>'id')::uuid,x->'assignments') from jsonb_array_elements(schedule_rows) x;
  end if;
$b$),
  ('execute_schedule_operation',
   $a$  before_rows:=private.schedule_before(org,schedule_rows);
  if p_operation='program_apply_v1' then$a$,
   $b$  if not private.is_manager(org,person,center) then
   perform private.staff_special_offer_guard(org,(x->>'id')::uuid,x->'assignments') from jsonb_array_elements(schedule_rows) x;
  end if;
  before_rows:=private.schedule_before(org,schedule_rows);
  if p_operation='program_apply_v1' then$b$),
  ('execute_schedule_operation',
   $a$   proposal:=proposal||jsonb_build_object('assignments',entry,'_touch',true);
   if ses$a$,
   $b$   if not private.is_manager(org,person,center) then entry:=private.staff_duty_terms(org,ses.id,entry);end if;
   proposal:=proposal||jsonb_build_object('assignments',entry,'_touch',true);
   if ses$b$),
  ('execute_schedule_operation',
   $a$  if schedule_requirement is not null then$a$,
   $b$  if not private.is_manager(org,person,center) then
   out:=jsonb_set(out,'{sessions}',coalesce((select jsonb_agg(jsonb_set(x,'{assignments}',private.duties_without_pay(x->'assignments')) order by n)
    from jsonb_array_elements(out->'sessions') with ordinality t(x,n)),'[]'::jsonb));
  end if;
  if schedule_requirement is not null then$b$),
  ('role_directory_read',
   $a$ if not org_reader and not exists($a$,
   $b$ if not org_reader and not private.duty_directory_reader(org,person,center,r->>'role') and not exists($b$),
  ('role_directory_read',
   $a$    and private.is_manager(org,person,a.scope_center_id)))
$a$,
   $b$    and (private.is_manager(org,person,a.scope_center_id) or private.duty_directory_reader(org,person,a.scope_center_id,a.role))))
$b$),
  ('role_directory_read',
   $a$ result:=jsonb_build_object('items',items,'next_cursor',next_cursor);
$a$,
   $b$ if not org_reader and not coalesce(private.is_manager(org,person,center),false) and private.duty_directory_reader(org,person,center,r->>'role') then
  select coalesce(jsonb_agg(v-'account_access_granted' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality a(v,n);
 end if;
 result:=jsonb_build_object('items',items,'next_cursor',next_cursor);
$b$),
  ('execute_configuration_operation',
   $a$not org_reader and not private.is_manager(org,person,(r->>'center_id')::uuid)$a$,
   $b$not org_reader and not private.program_editor(org,person,(r->>'center_id')::uuid)$b$),
  ('execute_configuration_operation',
   $a$and c.state='active' and private.center_accessible(org,c.id) and private.is_manager(org,person,c.id)) then$a$,
   $b$and c.state='active' and private.center_accessible(org,c.id) and private.program_editor(org,person,c.id)) then$b$),
  ('execute_configuration_operation',
   $a$c.state='active' and private.center_accessible(org,c.id) and private.is_manager(org,person,c.id)))) and$a$,
   $b$c.state='active' and private.center_accessible(org,c.id) and private.program_editor(org,person,c.id)))) and$b$)
 ) v(name,anchor,replacement) loop
  select p.oid::regprocedure into strict target from pg_proc p where p.pronamespace='private'::regnamespace and p.proname=change.name;
  body:=pg_get_functiondef(target);
  if cardinality(string_to_array(body,change.anchor))<>2 then raise exception 'Staff program anchor drift: % (%)',change.name,left(change.anchor,60);end if;
  execute replace(body,change.anchor,change.replacement);
 end loop;
end$patch$;

notify pgrst,'reload schema';
commit;
