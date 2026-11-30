begin;

-- Authenticated role membership uses a live, verified link in the same organization.
-- Offline instructor duties remain part of the operational relationship projection.
create view private.active_linked_role_assignments with (security_invoker=true) as
select a.org_id,a.person_id,a.role,a.scope_center_id
from core.role_assignments a
join core.account_links l on l.id=a.account_link_id and l.org_id=a.org_id and l.person_id=a.person_id
where a.state='active' and l.state='active' and l.verified_at is not null;

revoke all on private.active_linked_role_assignments from public,anon,authenticated;
grant select on private.active_linked_role_assignments to service_role;

create or replace function private.has_role(org uuid,person uuid,role_name text,center uuid default null)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(
  select 1 from private.active_linked_role_assignments a
  where a.org_id=org and a.person_id=person and a.role=role_name
   and (center is null or a.scope_center_id=center)
 )
$$;

-- Preserve SQL's unknown result if the plan is missing but the role and override exist.
create function private.staff_permission_effective(plan_name text,active_staff boolean,override_enabled boolean)
returns boolean language sql immutable security invoker set search_path='' as $$
 select plan_name<>'starter' and active_staff and coalesce(override_enabled,false)
$$;
revoke all on function private.staff_permission_effective(text,boolean,boolean) from public,anon,authenticated;
grant execute on function private.staff_permission_effective(text,boolean,boolean) to service_role;

create or replace function private.staff_grant(org uuid,person uuid,center uuid,perm text)
returns boolean language sql stable security invoker set search_path='' as $$
 select case when exists(
  select 1 from core.permission_overrides o
  where o.org_id=org and o.center_id=center and o.person_id=person and o.permission=perm and o.enabled
 ) then private.staff_permission_effective(
  private.current_plan_name(org),private.has_role(org,person,'staff',center),true
 ) else false end
$$;

create or replace function private.team_permission_overrides(
 org uuid,center uuid,target uuid,target_staff boolean,target_instructor boolean,target_manager boolean
) returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'permission',p.code,'override_exists',o.id is not null,'enabled',o.enabled,'override_version',o.version,
  'effective_staff_grant',coalesce(
   private.staff_permission_effective((select private.current_plan_name($1)),$4,o.enabled),
   false
  )
 ) order by p.position),'[]'::jsonb)
 from unnest(private.settable_team_permissions()) with ordinality p(code,position)
 left join core.permission_overrides o on o.org_id=$1 and o.center_id=$2 and o.person_id=$3 and o.permission=p.code
 where $4 or ($5 and p.code<>'reservation.capacity_override') or ($6 and p.code='sale.discount')
$$;

CREATE OR REPLACE FUNCTION private.team_permission_matrix(r jsonb, org uuid, center uuid, account uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
 lim integer:=coalesce((r#>>'{page,limit}')::integer,50);
 scope_hash text:=encode(extensions.digest(jsonb_build_object(
  'account',account,'actor',actor,'request',r-'page'-'request_id'
 )::text,'sha256'),'hex');
 read_at timestamptz:=statement_timestamp();
 asof timestamptz:=read_at;
 cur jsonb;
 last_at timestamptz;
 last_id uuid;
 items jsonb;
 next_cursor text;
begin
 if lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then
  perform private.fail('VALIDATION_FAILED');
 end if;
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   last_at:=(cur->>'at')::timestamptz;
   last_id:=(cur->>'id')::uuid;
   asof:=(cur->>'as_of')::timestamptz;
   if cur->>'scope' is distinct from scope_hash or last_at is null or last_id is null
     or asof is null or not isfinite(last_at) or not isfinite(asof) or last_at>asof or asof>read_at then
    perform private.fail('VALIDATION_FAILED');
   end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;

 -- Page eligible people before expanding their permission cells.
 with bounded as materialized(
  select p.id,p.created_at,p.version,array_agg(a.role order by a.role) roles
  from private.active_linked_role_assignments a
  join core.people p on p.org_id=a.org_id and p.id=a.person_id
  where a.org_id=org and a.scope_center_id=center
   and a.role in ('center_manager','staff','instructor')
   and p.state='active' and p.merged_into_id is null and p.created_at<=asof
   and (cur is null or (p.created_at,p.id)>(last_at,last_id))
  group by p.id,p.created_at,p.version
  order by p.created_at,p.id limit lim+1
 ), selected as materialized(
  select b.*,jsonb_build_object('type','people','id',b.id) entity
  from bounded b order by b.created_at,b.id limit lim
 )
 select coalesce((
  select jsonb_agg(jsonb_build_object(
   'operation','permission_set_v1','entity',s.entity,'exists',true,'state','active','as_of',read_at,
   'versions',jsonb_build_array(jsonb_build_object('entity',s.entity,'version',s.version)),
   'current',jsonb_build_object('operation','permission_set_v1','values',jsonb_build_object(
    'person_id',s.id,'display_name',private.directory_person_name(org,center,actor,s.id),'team_roles',s.roles,
    'permission_overrides',(
     select coalesce(jsonb_agg(c.cell||'{"writable":true}'::jsonb order by c.position),'[]'::jsonb)
     from jsonb_array_elements(private.team_permission_overrides(org,center,s.id,
      'staff'=any(s.roles),'instructor'=any(s.roles),'center_manager'=any(s.roles)
     )) with ordinality c(cell,position)
    )
   ))
  ) order by s.created_at,s.id) from selected s
 ),'[]'::jsonb),case when (select count(*) from bounded)>lim then (
  select encode(convert_to(jsonb_build_object('scope',scope_hash,'id',s.id,'at',s.created_at,'as_of',asof)::text,'utf8'),'hex')
  from selected s order by s.created_at desc,s.id desc limit 1
 ) end into items,next_cursor;
 return jsonb_build_object('items',items,'next_cursor',next_cursor,'as_of',read_at);
end$function$;

commit;
