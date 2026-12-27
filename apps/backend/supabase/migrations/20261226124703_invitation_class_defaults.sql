begin;
-- Keep all edits to already deployed functions conditional on the reviewed source.
create function pg_temp.edit_invitation_class_defaults(fn regprocedure, prior text, replacement text)
returns void language plpgsql set search_path='' as $$
declare src text:=pg_get_functiondef(fn);
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %: %',fn,left(prior,70);end if;
 execute replace(src,prior,replacement);
end$$;

alter table private.pending_team_invitation_roles
 add column requested_classes jsonb,
 add column applied_classes uuid[],
 add constraint classes_only_for_instructors check(requested_classes is null or role='instructor');
grant update(applied_classes) on private.pending_team_invitation_roles to service_role;
alter table core.class_assignments add column requires_session_offer boolean not null default false;

-- Resolve the entire selection once, in a stable order. Recheck IDs and disciplines on acceptance.
create function private.invitation_classes(o uuid,c uuid,requested jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('class_id',id,'discipline_id',discipline_id) order by id),'[]')
 from (
  select cl.id,cl.discipline_id from core.classes cl
  join core.center_disciplines cd on cd.org_id=o and cd.center_id=c and cd.discipline_id=cl.discipline_id and cd.state='active'
  join core.disciplines d on d.org_id=o and d.id=cd.discipline_id and d.state='active'
  where cl.org_id=o and cl.center_id=c and cl.state='active' and cl.id in
   (select (v->>'class_id')::uuid from jsonb_array_elements(requested) v)
   and ((select private.current_plan_name(o)) is distinct from 'starter' or (select private.starter_scope(o)) is null or (select private.starter_scope(o)->>'discipline_id')=cl.discipline_id::text)
  order by cl.id for update of cl for share of cd,d
 ) eligible
$$;

create function private.invitation_class_features(o uuid)
returns void language plpgsql stable security invoker set search_path='' as $$
declare f text;
begin
 for f in select distinct unnest(features) from private.runtime_operations
  where name in ('role_assign_v1','class_assignment_set_v1','person_discipline_set_v1')
 loop perform private.require_feature(o,f);end loop;
end$$;

create function private.invitation_classes_apply(inv core.invitations,requested jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare valid jsonb;accepted uuid[];
begin
 begin
  perform private.invitation_class_features(inv.org_id);
  valid:=private.invitation_classes(inv.org_id,inv.center_id,requested);
 exception when sqlstate 'P0001' then
  if sqlerrm not in ('PLAN_FEATURE_UNAVAILABLE','PLAN_LIMIT_REACHED') then raise;end if;
  valid:='[]';
 end;
 select coalesce(array_agg((x->>'class_id')::uuid),'{}') into accepted
 from jsonb_array_elements(valid) x where requested @> jsonb_build_array(x);
 update private.pending_team_invitation_roles set applied_classes=accepted where invitation_id=inv.id and role='instructor';
 if cardinality(accepted)=0 then return;end if;
 insert into core.person_disciplines(id,org_id,center_id,person_id,discipline_id,kind,state)
 select (private.ops_uuid_bank(1))[1],inv.org_id,inv.center_id,inv.person_id,t.discipline_id,'instructor','active'
 from (select distinct cl.discipline_id from core.classes cl where cl.org_id=inv.org_id and cl.id=any(accepted)) t
 on conflict do nothing;
 with changed as (
  insert into core.class_assignments as a(id,org_id,center_id,class_id,person_id,duty,state,requires_session_offer)
  select (private.ops_uuid_bank(1))[1],inv.org_id,inv.center_id,k,inv.person_id,'instructor','active',true from unnest(accepted) k
  on conflict(org_id,class_id,person_id,duty) do update set state='active',version=a.version+1,requires_session_offer=true
   where a.state<>'active'
  returning class_id
 )
 update core.classes set version=version+1 where org_id=inv.org_id and id in(select class_id from changed);
end$$;


select pg_temp.edit_invitation_class_defaults('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
$before$elsif perm_code='invite.student' then$before$,
$after$elsif perm_code='invite.student' then
  if r?'instructor_class_ids' then
   if not private.is_manager(org,person,center) then perform private.fail('FORBIDDEN');end if;
   perform private.invitation_class_features(org);
  end if;$after$);

select pg_temp.edit_invitation_class_defaults('private.execute_people_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,text)',
$before$insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at)$before$,
$after$if r?'instructor_class_ids' then
   perform private.starter_request_guard('role_assign_v1',jsonb_build_object('center_id',center,'person_id',target,'role','instructor'),org);
   select private.invitation_classes(org,center,jsonb_agg(jsonb_build_object('class_id',v))) into terms
    from jsonb_array_elements(r->'instructor_class_ids') v;
   if jsonb_array_length(terms)<>jsonb_array_length(r->'instructor_class_ids') then perform private.fail('NOT_FOUND');end if;
   select ra.id into selected from core.role_assignments ra where ra.org_id=org and ra.scope_center_id=center
    and ra.person_id=target and ra.role='instructor' and ra.state='active' and ra.account_link_id is null;
   insert into private.pending_team_invitation_roles(invitation_id,role,assignment_id,assigned_by_account_id,requested_classes)
    values(record_id,'instructor',coalesce(selected,private.new_id(p_ids,16)),actor_account,terms);
  end if;
  insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at)$after$);

select pg_temp.edit_invitation_class_defaults('private.apply_team_invitation_roles(core.invitations,uuid)',
$before$ end loop;$before$,
$after$  if planned.role='instructor' and planned.requested_classes is not null then
   perform private.invitation_classes_apply(inv,planned.requested_classes);
  end if;
 end loop;$after$);

select pg_temp.edit_invitation_class_defaults('private.pending_invitation_roles_page(jsonb,uuid,uuid,uuid)',
$before$ ),'[]'::jsonb)) order by position)$before$,
$after$ ),'[]'::jsonb))||coalesce((select jsonb_build_object('instructor_classes',jsonb_build_object(
    'requested',jsonb_path_query_array(p.requested_classes,'$[*].class_id'),'applied',p.applied_classes,
    'skipped',case when i.state='accepted' then (select coalesce(jsonb_agg(x->'class_id'),'[]') from jsonb_array_elements(p.requested_classes) x
      where not ((x->>'class_id')::uuid=any(p.applied_classes))) end))
   from private.pending_team_invitation_roles p join core.invitations i on i.id=p.invitation_id
   where i.id=(item#>>'{entity,id}')::uuid and i.org_id=p_org and i.center_id=p_center and p.role='instructor'
    and p.requested_classes is not null and (i.state='accepted' or i.state='pending' and i.expires_at>read_at)),'{}') order by position)$after$);

select pg_temp.edit_invitation_class_defaults('private.session_assignee(uuid,uuid,uuid)',
$before$a.class_id=s.class_id$before$,
$after$a.class_id=s.class_id and not a.requires_session_offer$after$);

select pg_temp.edit_invitation_class_defaults('private.lesson_duty(uuid,uuid,uuid,boolean)',
$before$s.assignment_mode='legacy'$before$,
$after$s.assignment_mode='legacy' and not a.requires_session_offer$after$);

select pg_temp.edit_invitation_class_defaults('private.schedule_page(text,jsonb,uuid,uuid,uuid)',
$before$s.assignment_mode='legacy'$before$,
$after$s.assignment_mode='legacy' and not a.requires_session_offer$after$);

select pg_temp.edit_invitation_class_defaults('private.calendar_person_matches(uuid,uuid,uuid,text,uuid)',
$before$s.assignment_mode='legacy'$before$,
$after$s.assignment_mode='legacy' and not a.requires_session_offer$after$);

select pg_temp.edit_invitation_class_defaults('private.session_needs_instructor(uuid,uuid)',
$before$a.class_id=s.class_id$before$,
$after$a.class_id=s.class_id and not a.requires_session_offer$after$);

select pg_temp.edit_invitation_class_defaults('private.schedule_validate(uuid,uuid,jsonb)',
$before$ss.assignment_mode='legacy'$before$,
$after$ss.assignment_mode='legacy' and not a.requires_session_offer$after$);

select pg_temp.edit_invitation_class_defaults('private.calendar_session_summaries(uuid,uuid,uuid[])',
$before$s.assignment_mode='legacy' or exists$before$,
$after$s.assignment_mode='legacy' and not ca.requires_session_offer or exists$after$);

CREATE OR REPLACE FUNCTION private.legacy_schedule_defaults(org uuid, class uuid, explicit_duties jsonb, inherit boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
 if exists(select 1 from jsonb_array_elements(explicit_duties) d group by d->>'person_id',d->>'duty' having count(*)>1) then perform private.fail('VALIDATION_FAILED');end if;
 select coalesce(jsonb_agg(d order by d->>'person_id',d->>'duty'),'[]'::jsonb) into result from (
  select e d from jsonb_array_elements(explicit_duties) e
  union all
  select jsonb_build_object('person_id',a.person_id,'duty',a.duty,'origin_class_assignment_id',a.id) from core.class_assignments a
  where inherit and not a.requires_session_offer and a.org_id=org and a.class_id=class and a.state='active'
  and not exists(select 1 from jsonb_array_elements(explicit_duties) e where (e->>'person_id')::uuid=a.person_id and e->>'duty'=a.duty)
 ) x;
 return result;
end$function$;

select pg_temp.edit_invitation_class_defaults('private.lesson_start(uuid,uuid,jsonb)',
$before$private.schedule_defaults($before$,
$after$private.legacy_schedule_defaults($after$);

select pg_temp.edit_invitation_class_defaults('private.lesson_finance_snapshot(uuid,uuid,jsonb)',
$before$private.schedule_defaults($before$,
$after$private.legacy_schedule_defaults($after$);

select pg_temp.edit_invitation_class_defaults('private.schedule_snapshot(uuid,uuid)',
$before$private.schedule_defaults($before$,
$after$private.legacy_schedule_defaults($after$);

revoke all on function private.invitation_classes(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.invitation_classes(uuid,uuid,jsonb) to service_role;

revoke all on function private.invitation_class_features(uuid) from public,anon,authenticated;
grant execute on function private.invitation_class_features(uuid) to service_role;

revoke all on function private.invitation_classes_apply(core.invitations,jsonb) from public,anon,authenticated;
grant execute on function private.invitation_classes_apply(core.invitations,jsonb) to service_role;

revoke all on function private.legacy_schedule_defaults(uuid,uuid,jsonb,boolean) from public,anon,authenticated;
grant execute on function private.legacy_schedule_defaults(uuid,uuid,jsonb,boolean) to service_role;

notify pgrst, 'reload schema';
commit;
