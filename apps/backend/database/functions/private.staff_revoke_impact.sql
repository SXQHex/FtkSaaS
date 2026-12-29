CREATE OR REPLACE FUNCTION private.staff_revoke_impact(org uuid, center uuid, target uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
     when 'person.read' then private.staff_read_grant($1,$3,$2,p.code)
     when 'schedule.read' then private.staff_read_grant($1,$3,$2,p.code)
     when 'crm.read' then private.staff_read_grant($1,$3,$2,p.code)
     when 'product.read' then private.staff_read_grant($1,$3,$2,p.code)
     else private.staff_grant($1,$3,$2,p.code)
    end
  ),'[]'::jsonb))
$function$;
