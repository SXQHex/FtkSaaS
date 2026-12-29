CREATE OR REPLACE FUNCTION private.calendar_session_summaries(p_org uuid, p_actor uuid, sids uuid[])
 RETURNS TABLE(session_id uuid, center_id uuid, summary jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with selected as materialized (
  select s.* from core.sessions s where s.org_id=p_org and s.id=any(sids)
 ), readers as materialized (
  select k.center_id,private.schedule_center_reader(p_org,p_actor,k.center_id) as reads_all
  from (select distinct s.center_id from selected s) k where private.center_accessible(p_org,k.center_id)
 ), plan as materialized (
  select private.current_plan_name(p_org) is distinct from 'starter' as unrestricted
 )
 select s.id,s.center_id,jsonb_build_object('state',s.state,'attendance_state',s.attendance_state,'version',s.version,
  'format',s.format,'class_id',s.class_id,'assignments',coalesce((
   select jsonb_agg(jsonb_build_object('person_id',a.person_id,'duty',a.duty) order by a.person_id,a.duty)
   from core.session_assignments a where a.org_id=p_org and a.center_id=s.center_id and a.session_id=s.id and a.state='active'
  ),'[]'::jsonb)) || case when duty.duty is null then '{}'::jsonb
    when private.member_summary_enabled(p_org,array['session_get_v1'],
     jsonb_build_object('org_id',p_org,'center_id',s.center_id,'session_id',s.id))
    then jsonb_build_object('actor_class_duty',jsonb_build_object('duty',duty.duty)) else '{}'::jsonb end
 from selected s join readers z on z.center_id=s.center_id cross join plan
 left join lateral (
  select ca.duty
  from core.class_assignments ca
  where ca.org_id=s.org_id and ca.center_id=s.center_id and ca.class_id=s.class_id
   and ca.person_id=p_actor and ca.state='active' and private.has_role(p_org,p_actor,ca.duty,s.center_id)
   and (s.assignment_mode='legacy' and not ca.requires_session_offer or exists (
    select 1 from core.session_assignments a
    where a.org_id=s.org_id and a.center_id=s.center_id and a.session_id=s.id and a.person_id=ca.person_id
     and a.duty=ca.duty and a.origin_class_assignment_id=ca.id and a.state='active'
   ))
  order by (ca.duty='instructor') desc,ca.duty limit 1
 ) duty on true
 where (z.reads_all or private.session_participant_reader(p_org,p_actor,s.id))
  and (plan.unrestricted or private.starter_session_allowed(p_org,s.id,false))
$function$;
