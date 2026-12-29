CREATE OR REPLACE FUNCTION private.lesson_plan(org uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select to_jsonb(p)||jsonb_build_object('limits',private.commercial_plan_limits(p.name))||
 case when p.name='starter' then jsonb_build_object('features',
  (select coalesce(jsonb_agg(f),'[]'::jsonb) from
   (select distinct f from unnest(p.features||array['F11','F13','F16','F21','F25']) f where f not in ('F05','F12','F17','F18','F20','F22','F23','F24','F27','F29')) q))
 else '{}'::jsonb end
 from core.saas_subscriptions s join core.saas_plan_versions p on p.id=s.plan_version_id
 where s.org_id=org order by s.created_at desc,s.id desc limit 1
$function$;
