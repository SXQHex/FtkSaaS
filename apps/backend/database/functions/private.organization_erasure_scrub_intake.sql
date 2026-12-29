CREATE OR REPLACE FUNCTION private.organization_erasure_scrub_intake(target_request uuid, target_org uuid, stage_receipt uuid)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 p core.privacy_requests;j private.p07_privacy_jobs;
 audit_row core.audit_events;preview_row private.p07_lifecycle_previews;
 expected_payload jsonb;
begin
 select * into j from private.p07_privacy_jobs where request_id=target_request and org_id=target_org for update;
 select * into p from core.privacy_requests where id=target_request and org_id=target_org for share;
 if j.id is null or j.state<>'running' or j.lease_until is null or j.lease_until<=clock_timestamp()
  or p.id is null or p.kind<>'organization_delete' or p.state not in ('requested','running','partial')
  or p.scope is distinct from jsonb_build_object('kind','organization','org_id',target_org,'account_id',null,'all_data',true)
  or pg_catalog.current_setting('transaction_isolation')<>'read committed'
  or not exists(select 1 from private.organization_live_database_erasure_scopes s
   where s.request_id=target_request and s.org_id=target_org and s.db_role=session_user
    and s.instance_id=(pg_catalog.pg_control_system()).system_identifier::text)
  or private.p07_owns_privacy_stage(j,stage_receipt) is not true
 then perform private.fail('FORBIDDEN');end if;

 begin
  select a.* into strict audit_row from core.audit_events a
  join core.operation_receipts r on r.id=a.operation_id and r.org_id=a.org_id
  join private.p07_lifecycle_events e on e.operation_id=r.id and e.action=r.operation and e.account_id=r.actor_account_id
  where a.org_id=target_org and a.action='organization_delete_apply_v1' and a.subject_table='privacy_requests'
   and a.subject_id=target_request and a.actor_account_id=p.requester_account_id
   and a.diff=jsonb_build_object('after',jsonb_build_object('job_id',j.id,'state','pending'),'physical_erasure_complete',false)
   and r.operation=a.action and r.state='succeeded' and r.business_reference=target_request
   and r.actor_account_id=p.requester_account_id and e.detail->>'privacy_request_id'=target_request::text
   and e.detail->'scope'=p.scope
  for update of a;
  select v.* into strict preview_row from private.p07_lifecycle_previews v
  where v.org_id=target_org and v.account_id=p.requester_account_id
   and v.operation='organization_delete_apply_v1' and v.used
  for update;
 exception when no_data_found or too_many_rows then
  return 'blocked';
 end;

 expected_payload:=jsonb_build_object('client_api_version',1,'org_id',target_org,'all_data',true);
 if (preview_row.payload-'reason') is distinct from expected_payload
  or (preview_row.payload->'reason') is distinct from to_jsonb(audit_row.reason) then return 'blocked';end if;
 -- The parent owns the shared hold lock. Also honor holds attached to
 -- either of the resolved source IDs with no organizational scope.
 if exists(select 1 from core.retention_holds where subject_id in (audit_row.id,preview_row.id)) then return 'held';end if;
 if exists(
  select 1 from private.p07_lifecycle_previews v join core.retention_holds h on h.subject_id=v.id
  where v.org_id=target_org and v.operation='organization_delete_apply_v1' and not v.used
 ) then return 'held';end if;
 if j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 delete from private.p07_lifecycle_previews v where v.org_id=target_org
  and v.operation='organization_delete_apply_v1' and not v.used and v.payload-'reason'=expected_payload
  and jsonb_typeof(v.payload->'reason')='string';
 if audit_row.reason is null then return 'completed';end if;
 if j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;

 insert into private.organization_erasure_intake_permits(event_id,org_id,db_role,transaction_id)
 values(audit_row.id,target_org,session_user,pg_catalog.pg_current_xact_id());
 update core.audit_events set reason=null where id=audit_row.id and org_id=target_org;
 delete from private.organization_erasure_intake_permits where event_id=audit_row.id;
 update private.p07_lifecycle_previews set payload=expected_payload where id=preview_row.id and org_id=target_org;
 return 'completed';
end$function$;
