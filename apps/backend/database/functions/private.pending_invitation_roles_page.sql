CREATE OR REPLACE FUNCTION private.pending_invitation_roles_page(data jsonb, p_org uuid, p_center uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
 items jsonb;
 read_at timestamptz:=clock_timestamp();
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;
 if not private.is_manager(p_org,p_actor,p_center) then perform private.fail('FORBIDDEN');end if;

 select coalesce(jsonb_agg(item||jsonb_build_object('pending_team_roles',coalesce((
  select jsonb_agg(jsonb_build_object('assignment_id',planned.assignment_id,'role',planned.role,'state','pending')
   order by planned.role)
  from core.invitations i
  join core.people p on p.org_id=i.org_id and p.id=i.person_id and p.state='active' and p.merged_into_id is null
  join private.pending_team_invitation_roles planned on planned.invitation_id=i.id
  where i.id=(item#>>'{entity,id}')::uuid and i.org_id=p_org and i.center_id=p_center
   and i.state='pending' and i.expires_at>read_at
   and not exists(select 1 from core.account_links l where l.org_id=i.org_id and l.person_id=i.person_id and l.state='active')
 ),'[]'::jsonb))||coalesce((select jsonb_build_object('instructor_classes',jsonb_build_object(
    'requested',jsonb_path_query_array(p.requested_classes,'$[*].class_id'),'applied',p.applied_classes,
    'skipped',case when i.state='accepted' then (select coalesce(jsonb_agg(x->'class_id'),'[]') from jsonb_array_elements(p.requested_classes) x
      where not ((x->>'class_id')::uuid=any(p.applied_classes))) end))
   from private.pending_team_invitation_roles p join core.invitations i on i.id=p.invitation_id
   where i.id=(item#>>'{entity,id}')::uuid and i.org_id=p_org and i.center_id=p_center and p.role='instructor'
    and p.requested_classes is not null and (i.state='accepted' or i.state='pending' and i.expires_at>read_at)),'{}') order by position),'[]'::jsonb)
 into items from jsonb_array_elements(data->'items') with ordinality a(item,position);
 return jsonb_set(data,'{items}',items);
end$function$;
