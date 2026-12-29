CREATE OR REPLACE FUNCTION private.team_role_revoke_work(org uuid, center uuid, target uuid, retains_crm boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
    and (private.is_center_owner($1,p.id,$2) or exists(select 1 from core.role_assignments r
     where r.org_id=$1 and r.scope_center_id=$2 and r.person_id=p.id and r.role in ('center_manager','staff')
      and private.role_account_access_granted($1,r.id)))
  ),'[]'::jsonb)
 )
$function$;
