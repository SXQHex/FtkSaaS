CREATE OR REPLACE FUNCTION private.crm_pipeline_summary(r jsonb, p_org uuid, p_center uuid, p_actor uuid, stamp timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with visible as materialized (
  select id,org_id,center_id,state,pipeline_stage_key stage_key
  from private.crm_visible_leads(r-'stage_key',p_org,p_center,p_actor,stamp)
 ), stage_counts as (
  select stage_key,count(*) count from visible group by stage_key
 ), stage_keys as (
  select s->>'key' stage_key from jsonb_array_elements(private.crm_pipeline_catalog(p_org,p_center)->'stages') s
  union select stage_key from stage_counts
 ), stages as (
  select k.stage_key,coalesce(n.count,0) count
  from stage_keys k left join stage_counts n on n.stage_key is not distinct from k.stage_key
 ), trials as (
  select count(distinct l.id) filter(where l.state='open' and o.state='active' and o.expires_at>stamp) offered,
   count(distinct l.id) filter(where v.state in ('active','completed')) registered,
   count(distinct l.id) filter(where v.state='completed' and a.result='attended') attended
  from visible l join core.trial_offers o on o.org_id=l.org_id and o.center_id=l.center_id and o.lead_id=l.id and o.created_at<=stamp
  left join core.reservations v on v.org_id=o.org_id and v.center_id=o.center_id and v.trial_offer_id=o.id and v.created_at<=stamp
  left join core.attendance_entries a on a.org_id=v.org_id and a.center_id=v.center_id and a.reservation_id=v.id
 )
 select jsonb_build_object('stages',coalesce((select jsonb_agg(to_jsonb(s) order by s.stage_key nulls last) from stages s),'[]'),
  'trials',(select to_jsonb(t) from trials t))
$function$;
