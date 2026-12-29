CREATE OR REPLACE FUNCTION private.p06_import_apply_result(org uuid, job uuid, actor uuid, account uuid, download boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare result jsonb;csv text;
begin
 -- The same job ID is reused for preview and apply. A successful preview has no final result.
 if not exists(
  select 1 from core.import_jobs i
  join private.p06_jobs p on p.org_id=i.org_id and p.job_id=i.id and p.account_id=account
  join core.outbox_jobs q on q.org_id=i.org_id and q.id=i.id
  where i.org_id=org and i.id=job and i.requester_account_id=account
   and p.phase='apply' and i.state in ('succeeded','failed') and q.state=i.state
 ) then
  if download then perform private.fail('NOT_FOUND');end if;
  return null;
 end if;
 if download and not exists(
  select 1 from core.import_jobs i
  join core.files f on f.org_id=i.org_id and f.id=i.file_id and f.center_id=i.center_id
  join private.p06_files p on p.file_id=f.id
  where i.org_id=org and i.id=job and f.purpose='import' and f.state='ready'
   and (f.expires_at is null or f.expires_at>statement_timestamp())
 ) then perform private.fail('NOT_FOUND');end if;

 with outcomes as (
  select x.row_number,x.error_code,
   case when x.state='applied' and receipt.business_reference=job then 'applied'
        when x.state='applied' then 'replayed'
        when x.state='failed' then 'failed'
        else 'skipped' end as outcome
  from core.import_rows x
  left join private.p06_sources s on x.state='applied' and s.org_id=x.org_id and s.source_namespace=x.source_namespace
   and s.source_key=x.source_key and s.center_id=x.center_id
  left join core.operation_receipts receipt on receipt.org_id=s.org_id and receipt.id=s.operation_id
  where x.org_id=org and x.job_id=job
 )
 select jsonb_build_object('total_rows',count(*),'applied_rows',count(*) filter(where outcome='applied'),
  'skipped_rows',count(*) filter(where outcome='skipped'),'failed_rows',count(*) filter(where outcome='failed'),
  'replayed_rows',count(*) filter(where outcome='replayed')),
  string_agg(row_number::text||','||outcome||','||private.p06_csv_cell(error_code),E'\r\n' order by row_number)
   filter(where download and outcome<>'applied')
 into result,csv from outcomes;

 if download then
  csv:='row_number,outcome,error_code'||E'\r\n'||coalesce(csv||E'\r\n','');
  return jsonb_build_object('_internal_download',jsonb_build_object(
   'body',encode(convert_to(csv,'UTF8'),'base64'),'mime','text/csv','filename','import-skipped-'||job||'.csv'));
 end if;
 return result;
end$function$;
