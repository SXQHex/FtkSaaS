CREATE OR REPLACE FUNCTION private.p06_import(op text, r jsonb, org uuid, center uuid, actor uuid, account uuid, operation uuid, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare cfg private.p06_configuration;f core.files;j core.import_jobs;p core.previews;pp private.preview_payloads;item jsonb;data jsonb;rows jsonb;pid uuid:=private.new_id(ids,2);idx int:=40;c uuid:=center;
begin
 if op in ('import_upload_prepare_v1','import_preview_v1') then
  select * into cfg from private.p06_configuration where org_id=org;if cfg.org_id is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 end if;
 if op='import_upload_prepare_v1' then
  if (r->>'bytes')::bigint<1 or (r->>'bytes')::bigint>cfg.max_import_bytes or r->>'mime'<>'text/csv' or length(btrim(r->>'filename')) not between 1 and 255 or r->>'checksum' !~ '^[a-f0-9]{64}$' then perform private.fail('VALIDATION_FAILED');end if;
  insert into core.files(id,org_id,center_id,owner_person_id,object_key,mime,size_bytes,checksum,purpose,state,expires_at) values(pid,org,center,actor,org::text||'/'||pid::text,'text/csv',(r->>'bytes')::bigint,r->>'checksum','import','pending_upload',clock_timestamp()+interval '2 hours') returning * into f;
  insert into private.p06_files values(pid,account,r->>'filename');data:=jsonb_build_object('file_id',pid,'upload_url',f.object_key,'expires_at',f.expires_at,'allowed_mime',array['text/csv'],'max_bytes',f.size_bytes);
 elsif op='import_preview_v1' then
  select f.* into f from core.files f join private.p06_files x on x.file_id=f.id where f.org_id=org and f.id=(r->>'file_id')::uuid and f.center_id=center and f.purpose='import'
   and (x.account_id=account or f.state='ready' and (private.is_manager(org,actor,center) or private.is_org_reader(org,actor)) and exists(
    select 1 from core.import_jobs i join core.outbox_jobs q on q.org_id=i.org_id and q.id=i.id where i.org_id=org and i.center_id=center and i.file_id=f.id and q.state='failed')) for update of f;
  if f.id is null then perform private.fail('NOT_FOUND');end if;
  if f.size_bytes>cfg.max_import_bytes then perform private.fail('VALIDATION_FAILED');end if;
  if f.expires_at<=clock_timestamp() and f.state='pending_upload' then perform private.fail('VALIDATION_FAILED');end if;
  if aux->>'phase'='p06_import_file' then return jsonb_build_object('_internal_import',jsonb_build_object('object_key',f.object_key,'bytes',f.size_bytes,'checksum',f.checksum,'max_rows',cfg.max_import_rows));end if;
  if aux?'import_failure' then
   perform private.fail(case when aux->>'import_failure'='storage_unavailable' then 'SERVICE_UNAVAILABLE' else 'VALIDATION_FAILED' end);
  end if;
  if aux->>'import_verified' is distinct from 'true' or aux->>'checksum' is distinct from f.checksum or jsonb_typeof(aux->'rows')<>'array' or jsonb_array_length(aux->'rows') not between 1 and cfg.max_import_rows or length(btrim(r->>'source_namespace')) not between 1 and 100 then perform private.fail('VALIDATION_FAILED');end if;
  if cardinality(ids)<idx+jsonb_array_length(aux->'rows') then return jsonb_build_object('_internal_retry','uuid_bank_exhausted','required_uuid_count',idx+jsonb_array_length(aux->'rows'));end if;
  update core.files set state='ready',expires_at=null,version=version+1 where id=f.id and state='pending_upload';
  insert into core.import_jobs(id,org_id,center_id,requester_account_id,file_id,mapping,state,file_checksum,source_namespace) values(pid,org,center,account,f.id,r->'mapping','pending',f.checksum,r->>'source_namespace');
  for item in select value from jsonb_array_elements(aux->'rows') loop
   insert into core.import_rows(id,org_id,center_id,job_id,row_number,source_key,payload,state,created_references,error_code,source_namespace) values(private.new_id(ids,idx),org,center,pid,(item->>'row_number')::bigint,coalesce(item#>>'{payload,source_key}',''),item->'payload',case when item->>'error_code' is null then 'pending' else 'invalid' end,'{}',case when item->>'error_code' is null then null else 'VALIDATION_FAILED' end,r->>'source_namespace');idx:=idx+1;
   if r#>>'{mapping,kind}'='crm_applications' then update core.import_rows set field_errors=array(select value from jsonb_array_elements_text(coalesce(item->'field_errors','[]'::jsonb))) where job_id=pid and row_number=(item->>'row_number')::bigint;end if;
  end loop;
  insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at) values(pid,org,'p06.import','p06.import:'||pid::text,'pending',0,clock_timestamp());
  insert into private.p06_jobs(job_id,org_id,account_id,person_id,center_id,operation,request,phase,total_count) values(pid,org,account,actor,center,'import_rows_process_v1',r,'preview',jsonb_array_length(aux->'rows'));data:=jsonb_build_object('job_id',pid,'state','pending');
 elsif op='import_apply_v1' then
  select * into p from core.previews where org_id=org and id=(r#>>'{preview,id}')::uuid and actor_account_id=account for update;select * into pp from private.preview_payloads where preview_id=p.id;
  select * into j from core.import_jobs where org_id=org and preview_id=p.id for update;
  if p.id is null or j.id is null or p.operation<>'import_apply_v1' or p.state<>'current' or pp.expires_at<=clock_timestamp() or pp.token_hash is distinct from encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex') or p.dependencies is distinct from private.p06_import_dependencies(j.id) then perform private.fail('PREVIEW_STALE');end if;
  perform private.p06_import_access(org,j.center_id,actor);

  if j.mapping->>'kind'='crm_applications' then
   perform private.crm_import_access(org,j.center_id,actor);
   if not r?'selected_row_numbers' or exists(select 1 from jsonb_array_elements_text(r->'selected_row_numbers') n where not exists(select 1 from core.import_rows where org_id=org and job_id=j.id and row_number=n::bigint and state='valid')) then perform private.fail('VALIDATION_FAILED');end if;
   update private.p06_jobs set selected_row_numbers=array(select value::int from jsonb_array_elements_text(r->'selected_row_numbers')) where job_id=j.id;
  elsif r ? 'selected_row_numbers' then perform private.fail('VALIDATION_FAILED');end if;
  update core.previews set state='applied',version=version+1 where id=p.id;
  update core.import_jobs set state='pending',version=version+1 where id=j.id;
  update core.outbox_jobs set state='pending',attempts=0,lease_until=null,next_attempt_at=clock_timestamp(),version=version+1 where id=j.id;
  update private.p06_jobs set phase='apply',progress_count=0,result_reference=null,safe_error_code=null,operation_key=null,lease_hash=null,payload_hash=null,result=null where job_id=j.id;
  update private.p06_jobs set approved_dependencies=private.p06_import_dependencies(j.id)-'versions' where job_id=j.id;
  pid:=j.id;data:=jsonb_build_object('job_id',pid,'state','pending');if j.mapping->>'kind'='crm_applications' then data:=data||jsonb_build_object('selected_rows_count',jsonb_array_length(r->'selected_row_numbers'));update private.p06_jobs set total_count=cardinality(selected_row_numbers) where job_id=j.id;end if;
 elsif op='import_rows_list_v1' then
  select * into j from core.import_jobs where org_id=org and id=(r->>'job_id')::uuid and requester_account_id=account;
  data:=private.import_rows_page(r,j,actor,account);pid:=j.id;
  if r->>'include_apply_summary'='true' then
   data:=data||jsonb_strip_nulls(jsonb_build_object('apply_summary',private.p06_import_apply_result(org,j.id,actor,account,false)));
  end if;
 else perform private.fail('NOT_FOUND');end if;
 return jsonb_build_object('data',data,'primary_id',pid,'subject',case when op='import_upload_prepare_v1' then 'files' else 'import_jobs' end);
end$function$;
