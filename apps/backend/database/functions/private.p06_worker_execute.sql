CREATE OR REPLACE FUNCTION private.p06_worker_execute(op text, r jsonb, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare org uuid:=(r->>'org_id')::uuid;j core.outbox_jobs;c private.p06_jobs;x core.import_rows;ij core.import_jobs;cfg private.p06_configuration;rows jsonb;refs jsonb;row_result jsonb;dep jsonb;preview jsonb;token text;bin bytea;data jsonb;out_result jsonb;code text;limit_detail text;rejected_limit jsonb;idx int:=100;row_offset int;needed_ids int;processed int:=0;total bigint;progress bigint;phase_done bool;job_state text;pid uuid:=private.new_id(ids,20);fid uuid:=private.new_id(ids,21);receipt_id uuid:=private.new_id(ids,3);lease_digest text:=encode(extensions.digest(r->>'lease_token','sha256'),'hex');payload_digest text:=encode(extensions.digest((r-'request_id')::text,'sha256'),'hex');centers uuid[];export_mime text:='text/csv';
begin
 perform private.p06_worker_scope(org);if op='report_build_v1' then
  perform 1 from core.organizations where id=org for share;
 else perform 1 from core.organizations where id=org for update;end if;
 perform private.lock_worker_binding(org,'p06');
 select * into j from core.outbox_jobs where org_id=org and id=(r->>'job_id')::uuid for update;select * into c from private.p06_jobs where org_id=org and job_id=j.id;
 if c.job_id is null or c.operation<>op or c.operation_key is distinct from (r->>'operation_key')::uuid or c.lease_hash is distinct from lease_digest or r->>'center_id' is not null then perform private.fail('FORBIDDEN');end if;
 if c.payload_hash is not null and c.payload_hash<>payload_digest then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
 if c.result is not null then perform private.p06_job_authorize(c);return c.result;end if;
 if j.state<>'running' or j.lease_until is null or j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
 begin
  perform private.p06_job_authorize(c);
  insert into core.operation_receipts(id,org_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at) values(receipt_id,org,'worker:p06:'||session_user,op,encode(extensions.digest(r->>'operation_key','sha256'),'hex'),payload_digest,'in_progress',clock_timestamp()+interval '30 days');
  if op='report_build_v1' then
   if private.work_export_kind(c.request) is not null then
    select x.body,x.mime,x.row_count into bin,export_mime,progress from private.work_export_build(c) x;
   else
   select * into cfg from private.p06_configuration where org_id=org;if cfg.org_id is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
   centers:=private.p06_report_scope(c.request,org,c.center_id,c.person_id,true);rows:=case when c.request#>>'{filters,detail}' is not null then private.report_detail_rows(c.request,org,centers,c.person_id)
    else private.p06_report_rows(c.request,org,centers) end;
   if c.request?'columns' then bin:=private.work_report_csv(rows,c.request->'columns',cfg.max_export_bytes);else
   bin:=private.report_csv_bytes(rows,
    array['group_key','center_id','person_id','currency','count','amount_minor','credits','basis_count','ratio_bps','subscriber_number'],
    private.content_render(private.content_pick('platform','report.headers','report',private.content_languages(org,c.person_id,'notification')),'{}')->>'text',
    cfg.max_export_bytes);end if;
   end if;
   insert into core.files(id,org_id,center_id,owner_person_id,object_key,mime,size_bytes,checksum,purpose,state,expires_at) values(fid,org,c.center_id,c.person_id,'p06-db-export/'||org::text||'/'||fid::text,export_mime,octet_length(bin),encode(extensions.digest(bin,'sha256'),'hex'),'export','ready',clock_timestamp()+interval '7 days');
   insert into private.p06_export_files values(fid,j.id,bin);
   update core.report_jobs set state='succeeded',file_id=fid,expires_at=clock_timestamp()+interval '7 days',version=version+1 where id=j.id;
   progress:=coalesce(progress,jsonb_array_length(rows));total:=progress;phase_done:=true;refs:=jsonb_build_object('type','files','id',fid);
  elsif op='import_rows_process_v1' then
   select * into ij from core.import_jobs where org_id=org and id=j.id for update;
   if c.phase='apply' and c.approved_dependencies is distinct from private.p06_import_dependencies(j.id)-'versions' then perform private.fail('PREVIEW_STALE');end if;

   if c.phase='apply' and ij.mapping->>'kind'='crm_applications' then
    needed_ids:=101+cardinality(c.selected_row_numbers);
    if needed_ids>cardinality(ids) then raise exception using errcode='54000',message='UUID_BANK_EXHAUSTED',detail=needed_ids::text;end if;
   end if;
   for x in select * from core.import_rows where org_id=org and job_id=j.id and state=case when c.phase='preview' then 'pending' else 'valid' end and (c.phase<>'apply' or c.selected_row_numbers is null or (case when cardinality(c.selected_row_numbers)<=25 then row_number=any(c.selected_row_numbers) else row_number in (select k::bigint from unnest(c.selected_row_numbers) k) end)) order by row_number limit case when c.phase='apply' and ij.mapping->>'kind'='crm_applications' then 5000 else 25 end for update loop
    -- Each row owns a disjoint bank; an exhausted bank aborts the batch safely.
    needed_ids:=case when c.phase='apply' and coalesce(ij.mapping->>'kind','students')<>'crm_applications' then private.p06_opening_id_count(org,x.payload) else 1 end;
    if idx+needed_ids>cardinality(ids) then
     if processed>0 then exit;end if;
     raise exception using errcode='54000',message='UUID_BANK_EXHAUSTED',detail=(idx+needed_ids)::text;
    end if;
    row_offset:=idx;idx:=idx+needed_ids;processed:=processed+1;
    begin
     if ij.mapping->>'kind'='crm_applications' then perform private.crm_import_row_check(org,c.center_id,x.payload,ij.source_namespace);else perform private.p06_import_row_check(org,c.center_id,x.payload,ij.source_namespace);end if;
     if c.phase='apply' then
      row_result:=private.p06_import_row_apply(x.id,receipt_id,ids,row_offset);
      update core.import_rows set state='applied',error_code=null,created_references=array(select (v->>'id')::uuid from jsonb_array_elements(row_result) v),version=version+1 where id=x.id;
     else update core.import_rows set state='valid',error_code=null,version=version+1 where id=x.id;end if;
    exception when lock_not_available then raise;
 when others then
     if c.phase='apply' and ij.mapping->>'kind'='crm_applications' then raise;end if;
     if SQLSTATE<>'P0001' then raise;end if;
     code:=case when SQLERRM in ('VALIDATION_FAILED','NOT_FOUND','FORBIDDEN','IDEMPOTENCY_PAYLOAD_MISMATCH','PLAN_LIMIT_REACHED','PLAN_FEATURE_UNAVAILABLE','POLICY_NOT_CONFIGURED','DOCUMENT_REQUIRED') then SQLERRM else 'INTEGRITY_VIOLATION' end;
     update core.import_rows set state=case when c.phase='preview' then 'invalid' else 'failed' end,error_code=code,field_errors=case when ij.mapping->>'kind'='crm_applications' then array[case when code='IDEMPOTENCY_PAYLOAD_MISMATCH' then 'source_key' else 'row' end] else field_errors end,version=version+1 where id=x.id;
    end;
   end loop;
   select count(*),count(*) filter(where case when c.phase='preview' then state<>'pending' else state in ('applied','failed','invalid') end) into total,progress from core.import_rows where job_id=j.id and org_id=org and (c.phase<>'apply' or c.selected_row_numbers is null or (case when cardinality(c.selected_row_numbers)<=25 then row_number=any(c.selected_row_numbers) else row_number in (select k::bigint from unnest(c.selected_row_numbers) k) end));phase_done:=progress=total;
   if phase_done and c.phase='preview' then
    update core.import_jobs set state='succeeded',preview_id=pid,version=version+1 where id=j.id;
    dep:=private.p06_import_dependencies(j.id);token:=encode(extensions.gen_random_bytes(32),'hex');
    preview:=jsonb_build_object('id',pid,'token',token,'scope_hash',md5(c.request::text),'dependencies',dep,'effects',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','import_jobs','id',j.id),'action','create','quantity',(select count(*) from core.import_rows where job_id=j.id and state='valid'),'reason','Apply valid rows; invalid rows remain unchanged and visible')),'blockers','[]'::jsonb,'expires_at',clock_timestamp()+interval '15 minutes');
    preview:=preview||jsonb_build_object('import_summary',private.p06_import_summary(j.id));
    insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state) values(pid,org,c.account_id,'import_apply_v1',preview->>'scope_hash',dep,preview-'token','current');
    insert into private.preview_payloads values(pid,jsonb_build_object('center_id',c.center_id,'job_id',j.id),(preview->>'expires_at')::timestamptz,encode(extensions.digest(token,'sha256'),'hex'));
    insert into private.p06_previews values(pid,org,c.account_id,'import_preview_v1',c.request,preview,(preview->>'expires_at')::timestamptz);update core.previews set record=private.audit_preview_record('import_preview_v1',org,c.center_id,c.request,preview) where id=pid;refs:=jsonb_build_object('type','previews','id',pid);
   elsif phase_done then
    update core.import_jobs set state='succeeded',version=version+1 where id=j.id;refs:=jsonb_build_object('type','import_jobs','id',j.id);
   else update core.import_jobs set state='pending',version=version+1 where id=j.id;refs:=jsonb_build_object('type','import_jobs','id',j.id);end if;
  else perform private.fail('FORBIDDEN');end if;
  if op='import_rows_process_v1' and c.phase='apply' and ij.mapping->>'kind'='crm_applications' and j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
  job_state:=case when phase_done then 'succeeded' else 'pending' end;
  out_result:=jsonb_build_object('ok',true,'data',jsonb_build_object('job_id',j.id,'state',job_state,'result_reference',refs),'trace_id',private.new_id(ids,1));
  insert into core.audit_events(id,org_id,actor_account_id,actor_person_id,action,subject_table,subject_id,operation_id,diff) values(private.new_id(ids,4),org,c.account_id,c.person_id,op,case when op='report_build_v1' then 'report_jobs' else 'import_jobs' end,j.id,receipt_id,jsonb_build_object('progress_count',progress,'total_count',total,'phase',c.phase)||case when c.request->>'report'='organization_data' then private.organization_export_result('succeeded') else '{}' end);
  if phase_done then
   insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload) values(private.new_id(ids,5),org,c.person_id,op,j.id,jsonb_build_object('template_key',op,'subject',jsonb_build_object('type',case when op='report_build_v1' then 'report_jobs' else 'import_jobs' end,'id',j.id)));
   insert into core.outbox_jobs(id,org_id,notification_id,kind,dedupe_key,state,attempts,next_attempt_at) values(private.new_id(ids,6),org,private.new_id(ids,5),'in_app',receipt_id::text,'pending',0,clock_timestamp());
  end if;
  update core.operation_receipts set state='succeeded',result=out_result,business_reference=j.id where id=receipt_id;
  update core.outbox_jobs set state=job_state,attempts=case when phase_done then attempts else 0 end,lease_until=null,next_attempt_at=clock_timestamp(),version=version+1 where id=j.id;
  update private.p06_jobs set progress_count=progress,total_count=total,result_reference=refs,safe_error_code=null,plan_limit=null,result=out_result,payload_hash=payload_digest where job_id=j.id;
  if c.phase='apply' then update private.p06_jobs set approved_dependencies=private.p06_import_dependencies(j.id)-'versions' where job_id=j.id;end if;
  set constraints all immediate;set constraints all deferred;return out_result;
 exception when SQLSTATE '54000' then
  get stacked diagnostics needed_ids=PG_EXCEPTION_DETAIL;
  return jsonb_build_object('_internal_retry','uuid_bank_exhausted','required_uuid_count',needed_ids);
 when lock_not_available then raise;
 when others then code:=case when SQLSTATE='P0001' and SQLERRM in ('FORBIDDEN','NOT_FOUND','PLAN_FEATURE_UNAVAILABLE','PLAN_LIMIT_REACHED','POLICY_NOT_CONFIGURED','SERVICE_UNAVAILABLE','BILLING_OPERATION_RESTRICTED','PREVIEW_STALE') then SQLERRM when SQLSTATE in ('40001','40P01','55P03') then 'TEMPORARY_FAILURE' else 'INTEGRITY_VIOLATION' end;
  if op='report_build_v1' and code='PLAN_LIMIT_REACHED' then
   get stacked diagnostics limit_detail=PG_EXCEPTION_DETAIL;
   rejected_limit:=private.plan_limit_rejection(limit_detail,true);
  end if;
 end;
 update core.outbox_jobs set state=case when attempts>=3 then 'failed' else 'retry_wait' end,lease_until=null,next_attempt_at=clock_timestamp()+interval '5 seconds',version=version+1 where id=j.id;
 update private.p06_jobs set safe_error_code=code,plan_limit=rejected_limit where job_id=j.id;
 if c.request->>'report'='organization_data' and j.attempts>=3 then
  insert into core.audit_events(id,org_id,actor_account_id,actor_person_id,action,subject_table,subject_id,diff) values(private.new_id(ids,4),org,c.account_id,c.person_id,op,'report_jobs',j.id,private.organization_export_result('failed'));
 end if;

 update core.import_jobs x set state=q.state,version=x.version+1 from core.outbox_jobs q where q.id=j.id and x.id=q.id;
 return jsonb_build_object('ok',false,'error',jsonb_build_object('code',code,'retryable',j.attempts<3,'trace_id',private.new_id(ids,1))
  ||case when rejected_limit is not null then jsonb_build_object('plan_limit',rejected_limit) else '{}'::jsonb end);
end$function$;
