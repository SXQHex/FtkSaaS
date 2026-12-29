CREATE OR REPLACE FUNCTION private.p06_report(op text, r jsonb, org uuid, center uuid, actor uuid, account uuid, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare centers uuid[];source private.p06_jobs;page_result jsonb;totals jsonb;data jsonb;j core.report_jobs;f core.files;cfg private.p06_configuration;jid uuid:=private.new_id(ids,2);asof timestamptz:=clock_timestamp();
begin
 -- The audit and organization files are started by their own commands.
 if op in ('report_get_v1','report_export_start_v1') and private.work_export_kind(r) is not null then perform private.fail('VALIDATION_FAILED');end if;
 if op='report_export_start_v1' and r ? 'retry_job_id' then
  source:=private.p06_report_retry_source((r->>'retry_job_id')::uuid,org,center,actor,account);
  perform 1 from core.report_jobs where id=source.job_id for update;
  if exists(select 1 from private.p06_jobs where report_retry_of=source.job_id) then perform private.fail('VERSION_CONFLICT');end if;
  center:=source.center_id;
  r:=source.request||jsonb_build_object('request_id',r->'request_id','operation_key',r->'operation_key');
 end if;
 if op in ('report_get_v1','report_export_start_v1') then centers:=private.p06_report_scope(r,org,center,actor,op='report_export_start_v1');end if;
 if op='report_get_v1' and r#>>'{filters,detail}' is not null and not r?'columns' then
  r:=r||jsonb_build_object('columns',private.report_detail_columns(r#>>'{filters,detail}'));
 end if;
 if op='report_get_v1' then
  if coalesce((r->>'include_crm_funnel')::bool,false) and r->>'report'<>'crm_conversion' then perform private.fail('VALIDATION_FAILED');end if;
  page_result:=case when r#>>'{filters,detail}' is not null then private.report_detail_page(r,org,centers,actor,account,asof)
   else private.report_read_page(r,org,centers,account,asof) end;
  data:=jsonb_build_object('columns',coalesce(r->'columns','["group_key","center_id","person_id","currency","count","amount_minor","credits","basis_count","ratio_bps","subscriber_number"]'::jsonb),
   'report_kind',r->'report','as_of',asof,'filters',r->'filters')||page_result;
  jid:=org;
  if coalesce((r->>'include_crm_funnel')::bool,false) then
   data:=data||jsonb_build_object('crm_funnel',private.crm_report_funnel(r,org,centers));
  end if;
  if r->>'report'='instructor_balances' then
   totals:=coalesce((select jsonb_agg(x) from jsonb_array_elements(page_result->'totals') x where x->>'group_key'<>'closed_sessions'),'[]')||jsonb_build_array(jsonb_build_object('group_key','closed_sessions','currency',null,'amount_minor',null,'count',
    (select count(distinct e.session_id) from core.earnings e join core.sessions s on s.org_id=e.org_id and s.id=e.session_id
     where e.org_id=org and e.center_id=any(centers) and e.previous_id is null and s.attendance_state='closed'
     and e.created_at>=(r#>>'{filters,interval,starts_at}')::timestamptz and e.created_at<(r#>>'{filters,interval,ends_at}')::timestamptz
     and (r#>>'{filters,currency}' is null or e.currency=r#>>'{filters,currency}')
     and (coalesce(jsonb_array_length(r#>'{filters,person_ids}'),0)=0 or exists(select 1 from jsonb_array_elements_text(r#>'{filters,person_ids}') p where private.p07_same_person(org,e.person_id,p.value::uuid))))));
   data:=jsonb_set(data,'{totals}',totals);
  end if;
 elsif op='report_export_start_v1' then
  return private.p06_enqueue_report(r,org,center,actor,account,jid,centers,source.job_id);
 elsif op='report_file_get_v1' then
  select * into j from core.report_jobs where org_id=org and id=(r->>'job_id')::uuid and requester_account_id=account;
  if j.id is null then perform private.fail('NOT_FOUND');end if;
  select * into f from core.files where org_id=org and id=j.file_id and purpose='export';
  if f.id is null or not exists(select 1 from core.outbox_jobs q
   where q.org_id=org and q.id=j.id and q.kind='p06.report' and q.state='succeeded') then perform private.fail('OPERATION_IN_PROGRESS');end if;
  if j.expires_at<=clock_timestamp() or f.expires_at<=clock_timestamp() then perform private.fail('OPERATION_RESULT_EXPIRED');end if;
  if aux->>'phase'='p06_download' then select jsonb_build_object('_internal_download',jsonb_build_object('body',encode(body,'base64'),'mime',f.mime,'filename',private.work_export_filename(j.report_kind,j.id))) into data from private.p06_export_files where file_id=f.id and job_id=j.id;return data;end if;
  data:=jsonb_build_object('file_id',f.id,'download_path','/functions/v1/backend-v1/report_file_get_v1?download=csv','expires_at',f.expires_at);jid:=j.id;
 else perform private.fail('NOT_FOUND');end if;
 return jsonb_build_object('data',data,'primary_id',jid,'subject',case when op='report_get_v1' then 'organizations' else 'report_jobs' end);
end$function$;
