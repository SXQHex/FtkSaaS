-- Admin-only, read-only diagnostics. Returns technical IDs only; no names, contacts or payloads.
-- Unfinished deletion requests, oldest first. The 30-day operational target belongs to
-- docs/contracts/02-FtkSaaS-teknik-sozlesme.md; a legal hold may justify a later completion.
select r.id request_id,r.kind,r.state,r.requested_at,r.requested_at+interval '30 days' due_at,
 r.requested_at+interval '30 days'<clock_timestamp() overdue,
 exists(select 1 from private.p07_privacy_worker_scopes s where s.db_role='ftk_ops_p07_privacy' and s.org_id is not distinct from r.org_id) worker_bound,
 case when r.org_id is null then null else private.organization_erasure_fence_ready(r.id,r.org_id) end register_started,
 j.state job_state,m.updated_at last_progress_at,
 (select array_agg(e.stage||':'||e.state order by e.stage,e.id) from private.erasure_deadline_emails e where e.request_id=r.id) warnings
from core.privacy_requests r left join private.p07_privacy_jobs j on j.request_id=r.id
left join private.p07_privacy_manifests m on m.request_id=r.id
where r.kind in ('organization_delete','account_delete') and r.completed_at is null and r.state<>'cancelled'
order by r.requested_at,r.id;
-- Organizations missing an ordinary lane. New organizations are bound at creation.
select o.id org_id,array_agg(l.lane order by l.lane) missing_lanes
from core.organizations o cross join (values('p01'),('p05'),('p06'),('p07')) l(lane)
where o.state in ('active','closed') and not exists(
 select 1 from (
  select 'p01' lane,db_role,org_id from private.p01_worker_scopes union all
  select 'p05',db_role,org_id from private.p05_worker_scopes union all
  select 'p06',db_role,org_id from private.p06_worker_scopes union all
  select 'p07',db_role,org_id from private.p07_worker_scopes
 ) s where s.lane=l.lane and s.org_id=o.id and s.db_role='ftk_ops_'||l.lane
) group by o.id order by o.id;
