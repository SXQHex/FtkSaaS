CREATE OR REPLACE FUNCTION private.tracking_job_result(c private.p06_jobs, queue_state text, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare retry_mode text:='none';summary jsonb;applied bigint;excluded bigint;unprocessed bigint:=0;
begin
 if queue_state='retry_wait' then
  retry_mode:='automatic';
 elsif queue_state='failed' and c.operation='report_build_v1' and not exists(
  select 1 from private.p06_jobs where report_retry_of=c.job_id
 ) then
  begin
   perform private.p06_report_retry_source(c.job_id,c.org_id,c.center_id,actor,c.account_id);
   retry_mode:='report_export';
  exception when sqlstate 'P0001' then
   if sqlerrm in ('INTEGRITY_VIOLATION','SERVICE_UNAVAILABLE') then raise;end if;
  end;
 end if;
 if queue_state in ('succeeded','failed') and c.operation='import_rows_process_v1' and c.phase='apply' then
  summary:=private.p06_import_apply_result(c.org_id,c.job_id,actor,c.account_id,false);
  if summary is not null then
   applied:=(summary->>'applied_rows')::bigint+(summary->>'replayed_rows')::bigint;
   excluded:=(summary->>'skipped_rows')::bigint+(summary->>'failed_rows')::bigint;
   if queue_state='failed' then
    select count(*) into unprocessed from core.import_rows x
    where x.org_id=c.org_id and x.job_id=c.job_id and x.state in ('pending','valid')
     and (c.selected_row_numbers is null or (case when cardinality(c.selected_row_numbers)<=25 then x.row_number=any(c.selected_row_numbers) else x.row_number in (select k::bigint from unnest(c.selected_row_numbers) k) end));
   end if;
   summary:=summary||jsonb_build_object('skipped_rows',(summary->>'skipped_rows')::bigint-unprocessed,
    'unprocessed_rows',unprocessed,'outcome',case
    when applied=0 and (excluded>0 or queue_state='failed') then 'not_applied'
    when excluded>0 then 'partial' else 'complete' end);
  end if;
 end if;
 if c.operation='report_build_v1' then
  return (select jsonb_build_object('retry_mode',retry_mode,'report_file',jsonb_build_object(
   'report_kind',j.report_kind,'detail',j.filters->'detail','interval',j.filters->'interval','currency',j.filters->'currency',
   'ready_at',f.created_at,'expires_at',least(j.expires_at,f.expires_at),'deleted_at',c.report_purged_at,
   'filename',case when f.id is not null then private.work_export_filename(j.report_kind,j.id) end,
   'exported_rows',case when queue_state='succeeded' then c.progress_count end,
   'skipped_rows',case when queue_state='succeeded' then c.total_count-c.progress_count end))
   from core.report_jobs j left join core.files f on f.org_id=j.org_id and f.id=j.file_id and f.purpose='export'
   where j.org_id=c.org_id and j.id=c.job_id and j.requester_account_id=c.account_id);
 end if;
 return jsonb_strip_nulls(jsonb_build_object('retry_mode',retry_mode,'import_result',summary));
end$function$;
