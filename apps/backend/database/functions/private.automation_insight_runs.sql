CREATE OR REPLACE FUNCTION private.automation_insight_runs(org uuid, config_center uuid, actor uuid, automation uuid, lo timestamp with time zone, hi timestamp with time zone, stamp timestamp with time zone)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, state text, item jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select r.id,r.created_at,q.v->>'state',q.v
 from private.automation_job_runs r join private.p05_configuration_scopes x on x.org_id=r.org_id and x.entity_id=r.automation_id
 cross join lateral (select private.automation_run_view(r) v offset 0) q
 where r.org_id=org and x.center_id is not distinct from config_center and (automation is null or r.automation_id=automation)
  and private.center_accessible(org,r.center_id) and private.is_manager(org,actor,r.center_id) and r.created_at<=stamp
  and (lo is null or r.created_at>=lo) and (hi is null or r.created_at<hi) and (q.v->>'job_count')::int>0
$function$;
