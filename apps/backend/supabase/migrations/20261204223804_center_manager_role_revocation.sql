begin;

-- Follow-ups are inherited from the open lead. Both team revocations use this scope.
create function private.team_role_revoke_work(org uuid,center uuid,target uuid,retains_crm boolean) returns jsonb
language sql stable security invoker set search_path='' as $$
 with open_leads as materialized (
  select l.id,l.person_id,l.version from core.leads l
  where not $4 and l.org_id=$1 and l.center_id=$2 and l.assigned_person_id=$3 and l.state='open'
 )
 select jsonb_build_object(
  'open_leads',coalesce((
   select jsonb_agg(jsonb_build_object('lead_id',l.id,'person_id',l.person_id,'version',l.version,
    'followups',coalesce((
     select jsonb_agg(jsonb_build_object('activity_id',f.id,'version',f.version,'due_at',f.due_at)
      order by f.due_at,f.id)
     from core.crm_activities f
     where f.org_id=$1 and f.center_id=$2 and f.lead_id=l.id and f.kind='followup' and f.completed_at is null
    ),'[]'::jsonb)) order by l.id) from open_leads l
  ),'[]'::jsonb),
  'handover_required',exists(select 1 from open_leads),
  'recipients',coalesce((
   select jsonb_agg(jsonb_build_object('person_id',p.id,'display_name',p.display_name) order by p.id)
   from core.people p
   where exists(select 1 from open_leads) and p.org_id=$1 and p.id<>$3
    and p.state='active' and p.merged_into_id is null
    and private.p04_can_lead($1,$2,p.id,p.id)
    and exists(select 1 from core.role_assignments r
     where r.org_id=$1 and r.scope_center_id=$2 and r.person_id=p.id and r.role in ('center_manager','staff')
      and private.role_account_access_granted($1,r.id))
  ),'[]'::jsonb)
 )
$$;

create or replace function private.staff_revoke_impact(org uuid,center uuid,target uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select private.team_role_revoke_work($1,$2,$3,private.is_manager($1,$3,$2))
  ||jsonb_build_object('lost_permissions',coalesce((
   select jsonb_agg(p.code order by p.position)
   from unnest(private.settable_team_permissions()) with ordinality p(code,position)
   where not private.is_manager($1,$3,$2)
    and case p.code
     when 'invite.student' then private.current_plan_name($1)<>'starter'
      and private.has_role($1,$3,'staff',$2)
      and not exists(select 1 from core.permission_overrides o
       where o.org_id=$1 and o.center_id=$2 and o.person_id=$3 and o.permission=p.code and not o.enabled)
     when 'sale.discount' then private.staff_grant($1,$3,$2,'sale.write')
      and private.staff_grant($1,$3,$2,p.code)
     else private.staff_grant($1,$3,$2,p.code)
    end
  ),'[]'::jsonb))
$$;

create function private.center_manager_revoke_impact(a core.role_assignments) returns jsonb
language sql stable security invoker set search_path='' as $$
 with target as (
  select private.role_account_access_granted(a.org_id,a.id) as manages,
   private.is_org_reader(a.org_id,a.person_id) as org_reader,
   coalesce(private.staff_grant(a.org_id,a.person_id,a.scope_center_id,'crm.daily'),false)
    and exists(select 1 from core.role_assignments r
     where r.org_id=a.org_id and r.scope_center_id=a.scope_center_id and r.person_id=a.person_id and r.role='staff'
      and private.role_account_access_granted(a.org_id,r.id)) as retains_crm,
   exists(select 1 from core.permission_overrides o
    where o.org_id=a.org_id and o.center_id=a.scope_center_id and o.person_id=a.person_id
     and o.permission='sale.discount' and o.enabled) as discount_granted
 ), plan_permissions as (
  select distinct op.permission from private.runtime_operations op
  where exists(select 1 from core.saas_subscriptions s join core.saas_plan_versions v on v.id=s.plan_version_id
   where s.org_id=a.org_id and op.features<@v.features)
 ), center_permissions as (
  select unnest(private.settable_team_permissions()||array[
   'center.manage','policy.manage','schedule.manage','attendance.close','attendance.correct','attendance.block',
   'product.manage','entitlement.correct','finance.read','finance.refund','earnings.read','earnings.manage',
   'crm.manage','report.read','report.export','import.execute','event.manage','event.register','event.close',
   'event.attendance','document.manage','person.merge'
  ]) as code
 )
 select private.team_role_revoke_work(a.org_id,a.scope_center_id,a.person_id,retains_crm)
  ||jsonb_build_object('lost_permissions',coalesce((
   select jsonb_agg(p.code order by p.code) from center_permissions p
   where manages
    and (exists(select 1 from plan_permissions allowed where allowed.permission=p.code)
     or (p.code='sale.discount' and discount_granted and exists(select 1 from plan_permissions allowed where allowed.permission='sale.write')))
    and case p.code
     when 'invite.student' then not (private.current_plan_name(a.org_id)<>'starter'
      and private.has_role(a.org_id,a.person_id,'staff',a.scope_center_id)
      and not exists(select 1 from core.permission_overrides o where o.org_id=a.org_id
       and o.center_id=a.scope_center_id and o.person_id=a.person_id and o.permission=p.code and not o.enabled))
     when 'sale.discount' then not private.staff_grant(a.org_id,a.person_id,a.scope_center_id,'sale.write')
     when 'event.register' then not private.staff_grant(a.org_id,a.person_id,a.scope_center_id,'reservation.write')
     when 'crm.daily' then not retains_crm
     when 'finance.read' then not org_reader
     when 'earnings.read' then not org_reader
     when 'report.read' then not org_reader
     when 'report.export' then not org_reader
     when 'policy.manage' then not org_reader
     else not coalesce(private.staff_grant(a.org_id,a.person_id,a.scope_center_id,p.code),false)
    end
  ),'[]'::jsonb))
 from target
$$;

create function private.team_role_revoke_approval(a core.role_assignments,account uuid,impact jsonb) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('assignment_version',a.version,'impact',impact,
  'authority',private.p07_merge_authority(a.org_id,account))
$$;

create function private.team_role_revoke_payload(a core.role_assignments) returns jsonb
language sql immutable security invoker set search_path='' as $$
 select jsonb_build_object('kind',a.role||'_role_revoke','center_id',a.scope_center_id,'assignment_id',a.id)
$$;

create function private.team_role_revoke_preview(a core.role_assignments,account uuid,ids uuid[],aux jsonb,impact jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 pid uuid:=private.new_id(ids,2);
 token text:=aux->>'token';
 expires timestamptz:=clock_timestamp()+interval '15 minutes';
 op text:=case when a.role='center_manager' then 'center_manager_revoke_v1' else 'role_revoke_v1' end;
 result jsonb;
begin
 if token is null then perform private.fail('INTEGRITY_VIOLATION');end if;
 if (impact->>'handover_required')::boolean then perform private.require_feature(a.org_id,'F21');end if;
 result:=jsonb_build_object('id',pid,'token',token,'expires_at',expires,'assignment_id',a.id,
  'assignment_version',a.version,'sessions','[]'::jsonb,a.role||'_impact',impact);
 insert into core.previews(id,org_id,operation,actor_account_id,scope_hash,dependencies,result,state)
 values(pid,a.org_id,op,account,md5(jsonb_build_array(a.org_id,a.scope_center_id,account,a.id)::text),
  private.team_role_revoke_approval(a,account,impact),result-'token','current');
 insert into private.preview_payloads(preview_id,payload,expires_at,token_hash)
 values(pid,private.team_role_revoke_payload(a),expires,encode(extensions.digest(token,'sha256'),'hex'));
 return result;
end$$;

create function private.team_role_revoke_effect(r jsonb,a core.role_assignments,account uuid,impact jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 preview core.previews;
 payload private.preview_payloads;
 recipient uuid:=(r->>'handover_person_id')::uuid;
 op text:=case when a.role='center_manager' then 'center_manager_revoke_v1' else 'role_revoke_v1' end;
 needs_handover boolean:=(impact->>'handover_required')::boolean;
 moved jsonb;
begin
 -- CRM and role writes share the dispatcher organization lock.
 if needs_handover or r?'impact_approval' then
  select * into preview from core.previews p where p.org_id=a.org_id and p.id=(r#>>'{impact_approval,id}')::uuid for update;
  select * into payload from private.preview_payloads p where p.preview_id=preview.id;
  if preview.id is null or preview.operation<>op or preview.actor_account_id<>account
   or preview.state<>'current' or payload.expires_at<=clock_timestamp()
   or payload.token_hash is distinct from encode(extensions.digest(r#>>'{impact_approval,token}','sha256'),'hex')
   or payload.payload is distinct from private.team_role_revoke_payload(a)
   or preview.dependencies is distinct from private.team_role_revoke_approval(a,account,impact)
  then perform private.fail('PREVIEW_STALE');end if;
 end if;
 if needs_handover then
  perform private.require_feature(a.org_id,'F21');
  if recipient is null then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
  if not (impact->'recipients' @> jsonb_build_array(jsonb_build_object('person_id',recipient))) then
   perform private.fail('FORBIDDEN');
  end if;
  with updated as (
   update core.leads l set assigned_person_id=recipient,version=l.version+1
   from jsonb_array_elements(impact->'open_leads') as w(item)
   where l.org_id=a.org_id and l.center_id=a.scope_center_id and l.id=(w.item->>'lead_id')::uuid and l.state='open'
    and l.assigned_person_id=a.person_id and l.version=(w.item->>'version')::bigint
   returning l.id,l.version
  )
  select coalesce(jsonb_agg(jsonb_build_object('lead_id',id,'version',version) order by id),'[]'::jsonb)
  into moved from updated;
  if jsonb_array_length(moved)<>jsonb_array_length(impact->'open_leads') then perform private.fail('PREVIEW_STALE');end if;
 elsif recipient is not null then
  perform private.fail('VALIDATION_FAILED');
 end if;
 if preview.id is not null then update core.previews set state='applied',version=version+1 where id=preview.id;end if;
 if moved is null then return '{}'::jsonb;end if;
 return jsonb_build_object(a.role||'_handover',jsonb_build_object(
  'from_person_id',a.person_id,'to_person_id',recipient,'leads',moved));
end$$;

create or replace function private.staff_revoke_preview(r jsonb,org uuid,center uuid,account uuid,ids uuid[],aux jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
#variable_conflict use_column
declare a core.role_assignments;
begin
 select * into a from core.role_assignments q where q.org_id=org and q.scope_center_id=center
  and q.id=(r->>'assignment_id')::uuid and q.state='active' and q.role='staff' for update;
 if not found then perform private.fail('NOT_FOUND');end if;
 if a.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 return private.team_role_revoke_preview(a,account,ids,aux,private.staff_revoke_impact(org,center,a.person_id));
end$$;

create or replace function private.staff_revoke_effect(r jsonb,org uuid,center uuid,account uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
#variable_conflict use_column
declare a core.role_assignments;
begin
 select * into a from core.role_assignments q where q.org_id=org and q.scope_center_id=center
  and q.id=(r->>'assignment_id')::uuid and q.state='active' and q.role='staff' for update;
 if not found then
  if r->>'handover_person_id' is not null then perform private.fail('VALIDATION_FAILED');end if;
  return '{}'::jsonb;
 end if;
 if a.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 return private.team_role_revoke_effect(r,a,account,private.staff_revoke_impact(org,center,a.person_id));
end$$;

create function private.center_manager_revoke_preview(r jsonb,p_org uuid,p_center uuid,account uuid,ids uuid[],aux jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a core.role_assignments;
begin
 select * into a from core.role_assignments q where q.org_id=p_org and q.scope_center_id=p_center
  and q.id=(r->>'assignment_id')::uuid and q.state='active' and q.role='center_manager' for update;
 if not found then perform private.fail('NOT_FOUND');end if;
 if a.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 return private.team_role_revoke_preview(a,account,ids,aux,private.center_manager_revoke_impact(a));
end$$;

create function private.center_manager_revoke_effect(r jsonb,p_org uuid,p_center uuid,account uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare a core.role_assignments;
begin
 select * into a from core.role_assignments q where q.org_id=p_org and q.scope_center_id=p_center
  and q.person_id=(r->>'person_id')::uuid and q.state='active' and q.role='center_manager' for update;
 if not found or a.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 return private.team_role_revoke_effect(r,a,account,private.center_manager_revoke_impact(a));
end$$;

revoke all on function private.team_role_revoke_work(uuid,uuid,uuid,boolean),
 private.center_manager_revoke_impact(core.role_assignments),
 private.team_role_revoke_approval(core.role_assignments,uuid,jsonb),
 private.team_role_revoke_payload(core.role_assignments),
 private.team_role_revoke_preview(core.role_assignments,uuid,uuid[],jsonb,jsonb),
 private.team_role_revoke_effect(jsonb,core.role_assignments,uuid,jsonb),
 private.center_manager_revoke_preview(jsonb,uuid,uuid,uuid,uuid[],jsonb),
 private.center_manager_revoke_effect(jsonb,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.team_role_revoke_work(uuid,uuid,uuid,boolean),
 private.center_manager_revoke_impact(core.role_assignments),
 private.team_role_revoke_approval(core.role_assignments,uuid,jsonb),
 private.team_role_revoke_payload(core.role_assignments),
 private.team_role_revoke_preview(core.role_assignments,uuid,uuid[],jsonb,jsonb),
 private.team_role_revoke_effect(jsonb,core.role_assignments,uuid,jsonb),
 private.center_manager_revoke_preview(jsonb,uuid,uuid,uuid,uuid[],jsonb),
 private.center_manager_revoke_effect(jsonb,uuid,uuid,uuid) to service_role;

do $patch$
declare
 body text:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 anchor text:=$old$ select o.permission,o.billing_class into perm_code,billing from private.runtime_operations o where o.name=p_operation;$old$;
begin
 if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Manager revoke preview permission anchor drift';end if;
 execute replace(body,anchor,$new$ select o.permission,o.billing_class into perm_code,billing from private.runtime_operations o
 where o.name=case when p_operation='role_revoke_preview_v1' and r->>'role'='center_manager'
  then 'center_manager_revoke_v1' else p_operation end;$new$);

 body:=pg_get_functiondef('private.execute_people_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,text)'::regprocedure);
 anchor:=$old$ when 'role_revoke_preview_v1' then
  if exists(select 1 from core.role_assignments a$old$;
 if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Manager revoke preview anchor drift';end if;
 body:=replace(body,anchor,$new$ when 'role_revoke_preview_v1' then
  if r->>'role'='center_manager' then
   out:=private.center_manager_revoke_preview(r,org,center,actor_account,p_ids,p_aux);
  elsif exists(select 1 from core.role_assignments a$new$);
 anchor:=$old$   role_name:=case when p_operation='org_manager_revoke_v1' then 'org_manager' else 'center_manager' end;$old$;
 if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Manager revoke apply anchor drift';end if;
 execute replace(body,anchor,$new$   if p_operation='center_manager_revoke_v1' then
    audit_delta:=coalesce(audit_delta,'{}'::jsonb)||private.center_manager_revoke_effect(r,org,center,actor_account);
   end if;
$new$||anchor);
end$patch$;

commit;
