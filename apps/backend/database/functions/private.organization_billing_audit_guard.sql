CREATE OR REPLACE FUNCTION private.organization_billing_audit_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if tg_op='DELETE' and old.action='collection_record_v1' and old.subject_table='cash_movements'
  and exists(select 1 from private.organization_sale_erasures a
   join private.p07_privacy_jobs j on j.request_id=a.request_id and j.org_id=a.org_id
   where a.org_id=old.org_id and (a.permit_rows->'collection_events')?old.id::text
    and a.attestor_role=session_user and a.instance_id=(pg_catalog.pg_control_system()).system_identifier::text
    and a.permit_transaction=pg_catalog.pg_current_xact_id_if_assigned() and a.completed_at is null
    and a.retain_until>clock_timestamp() and j.state='running' and j.lease_until>clock_timestamp())
 then return old;end if;
 if tg_op='DELETE' and private.organization_directory_history_delete_permitted('events',old.id,old.org_id)
 then return old;end if;
 if tg_op='DELETE' and old.action='outbox_deliver_v1' and old.subject_table='notifications'
  and old.actor_account_id is null and exists(
   select 1 from private.organization_erasure_intake_permits a
   where a.event_id=old.id and a.org_id=old.org_id and a.db_role=session_user
    and a.transaction_id=pg_catalog.pg_current_xact_id_if_assigned()
  ) then return old;end if;
 if tg_op='UPDATE' and old.action='organization_delete_apply_v1'
  and old.subject_table='privacy_requests' and old.reason is not null and new.reason is null
  and (to_jsonb(new)-'reason')=(to_jsonb(old)-'reason') and exists(
   select 1 from private.organization_erasure_intake_permits a
   where a.event_id=old.id and a.org_id=old.org_id and a.db_role=session_user
    and a.transaction_id=pg_catalog.pg_current_xact_id_if_assigned()
  ) then return new;end if;
 if tg_op='DELETE' and exists(
  select 1 from private.organization_billing_history_erasures a
  join private.p07_privacy_jobs j on j.request_id=a.request_id and j.org_id=a.org_id
  where a.org_id=old.org_id and old.id=any(a.permit_event_ids) and a.attestor_role=session_user
   and a.instance_id=(pg_catalog.pg_control_system()).system_identifier::text
   and a.permit_transaction=pg_catalog.pg_current_xact_id_if_assigned() and a.completed_at is null
   and a.retain_until>clock_timestamp() and j.state='running' and j.lease_until>clock_timestamp()
 ) then return old;end if;
 perform private.fail('INTEGRITY_VIOLATION');
 return null;
end$function$;
