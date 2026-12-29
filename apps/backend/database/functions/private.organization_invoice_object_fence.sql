CREATE OR REPLACE FUNCTION private.organization_invoice_object_fence()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a private.organization_invoice_erasures;j private.p07_privacy_jobs;i private.platform_invoices;
begin
 if tg_op<>'DELETE' and new.bucket_id='ftksaas-invoices' and
  exists(select 1 from private.organization_invoice_erasures x where x.object_key=new.name) then perform private.fail('FORBIDDEN');end if;
 if tg_op='INSERT' then return new;end if;
 if old.bucket_id='ftksaas-invoices' then
  select * into a from private.organization_invoice_erasures where object_key=old.name;
 end if;
 if a.invoice_id is null then
  if tg_op='DELETE' then return old;end if;
  return new;
 end if;
 if tg_op<>'DELETE' then perform private.fail('FORBIDDEN');end if;
 select * into j from private.p07_privacy_jobs where request_id=a.request_id and org_id=a.org_id for share;
 select * into a from private.organization_invoice_erasures where invoice_id=a.invoice_id for update;
 if a.invoice_id is null or j.state is distinct from 'running' or j.lease_until<=clock_timestamp()
  or j.lease_until is null or j.lease_hash is null or a.authorized_lease_hash is distinct from j.lease_hash
  or a.instance_id<>(pg_catalog.pg_control_system()).system_identifier::text or a.metadata_deleted_at is not null
  or old.id<>a.object_id or to_jsonb(old)->>'version' is distinct from a.object_version
  then perform private.fail('FORBIDDEN');end if;
 perform private.organization_require_erasure_fence(j.request_id,j.org_id);
 i:=private.organization_invoice_erasure_source(j,a);
 if i.id is null or j.lease_until<=clock_timestamp() or a.retain_until<=clock_timestamp()
  then perform private.fail('FORBIDDEN');end if;
 update private.organization_invoice_erasures set metadata_deleted_at=clock_timestamp() where invoice_id=a.invoice_id;
 return old;
end$function$;
