CREATE OR REPLACE FUNCTION private.organization_contact_erasure(target_request uuid, target_org uuid, receipt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare job private.p07_privacy_jobs;remaining bigint;ready bigint;removed bigint;
begin
 perform private.p07_privacy_scope(target_org);
 select * into job from private.p07_privacy_jobs where request_id=target_request and org_id=target_org for update;
 if job.id is null or job.state<>'running' or job.lease_until is null or job.lease_until<=clock_timestamp() then
  perform private.fail('OPERATION_IN_PROGRESS');
 end if;
 perform 1 from core.privacy_requests r
 where r.id=target_request and r.org_id=target_org and r.kind='organization_delete'
  and r.state in ('requested','running','partial') and r.scope->>'org_id'=target_org::text
  and r.scope->'all_data'='true'::jsonb for update;
 if not found then perform private.fail('FORBIDDEN');end if;
 perform 1 from core.organizations where id=target_org and state='deletion_pending' for no key update;
 if not found then perform private.fail('FORBIDDEN');end if;
 perform 1 from private.organization_contact_erasure_scopes
 where db_role=session_user and org_id=target_org for share;
 if not found then return jsonb_build_object('state','unbound');end if;

 lock table core.retention_holds in share mode;
 if job.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 -- Linked, projected and merged identities can still serve other data or evidence.
 with independent as materialized (
  select c.id,c.person_id
  from core.person_contacts c
  join core.people p on p.org_id=c.org_id and p.id=c.person_id
  where c.org_id=target_org and c.kind in ('email','phone') and not c.account_projection_retired
   and p.state='active' and p.merged_into_id is null
   and not exists(select 1 from core.people alias where alias.org_id=target_org and alias.merged_into_id=p.id)
   and not exists(select 1 from core.account_links l where l.org_id=target_org and l.person_id=p.id)
   and not exists(select 1 from private.account_contact_projections ap where ap.contact_id=c.id)
 ), unheld as materialized (
  select c.id from independent c
  where not exists (
   select 1 from core.retention_holds h
   where h.org_id=target_org and (
    (h.subject_table in ('organizations','core.organizations') and h.subject_id=target_org)
    or (h.subject_table in ('person_contacts','core.person_contacts') and h.subject_id=c.id)
    or (h.subject_table in ('people','core.people') and h.subject_id=c.person_id)
    or (h.subject_table in ('centers','core.centers') and exists(
     select 1 from core.center_relationships rel
     where rel.org_id=target_org and rel.person_id=c.person_id and rel.center_id=h.subject_id
    ))
   )
  )
 ), batch as (
  select id from unheld order by id limit 100
 ), deleted as (
  delete from core.person_contacts c using batch b where c.org_id=target_org and c.id=b.id returning c.id
 )
 select (select count(*) from independent),(select count(*) from unheld),count(*)
 into remaining,ready,removed from deleted;
 if removed<>least(ready,100) then perform private.fail('OPERATION_IN_PROGRESS');end if;
 if job.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 if removed>0 then
  insert into private.organization_contact_erasures(operation_id,request_id,org_id,removed_rows)
  values(receipt,target_request,target_org,removed);
 end if;
 return jsonb_build_object('state',case when ready>removed then 'pending' when remaining>removed then 'held' else 'completed' end,
  'pass_rows',removed);
end$function$;
