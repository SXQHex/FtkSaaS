CREATE OR REPLACE FUNCTION private.organization_check_untracked_storage_delete(target_bucket text, target_key text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare prefix text:=lower(split_part(target_key,'/',1));o core.organizations;p core.privacy_requests;
begin
 if target_bucket not in ('ftksaas-documents','ftksaas-imports','ftksaas-invoices')
  or prefix!~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then return;end if;
 select * into o from core.organizations where id=prefix::uuid for share;
 if o.state is distinct from 'deletion_pending' then return;end if;
 select * into p from core.privacy_requests where org_id=o.id and kind='organization_delete'
  and state in ('requested','running','partial');
 if p.id is null then perform private.fail('FORBIDDEN');end if;
 perform private.organization_require_erasure_fence(p.id,o.id);
 if target_bucket='ftksaas-imports' and exists(
  select 1 from core.files f join core.import_jobs i on i.file_id=f.id
  where f.org_id=o.id and f.object_key=target_key and f.purpose='import'
 ) then perform private.fail('FORBIDDEN');end if;
end$function$;
