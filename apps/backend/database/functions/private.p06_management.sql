CREATE OR REPLACE FUNCTION private.p06_management(r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare op text:=r->>'operation';k jsonb:=r#>'{selector,key}';j record;c private.p06_jobs;items jsonb:='[]';vals jsonb;typ text;data jsonb;original jsonb;
begin
 if r#>>'{selector,operation}' is distinct from op then perform private.fail('VALIDATION_FAILED');end if;
 if op='import_upload_prepare_v1' then perform private.p06_import_access(org,center,actor,false);
  for j in select f.*,x.filename from core.files f join private.p06_files x on x.file_id=f.id and x.account_id=account where f.org_id=org and f.center_id=center order by f.created_at,f.id loop
   vals:=jsonb_build_object('filename',j.filename,'mime',j.mime,'bytes',j.size_bytes,'checksum',j.checksum);typ:='files';
   items:=items||jsonb_build_array(jsonb_build_object('operation',op,'entity',jsonb_build_object('type',typ,'id',j.id),'exists',true,'state',j.state,'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type',typ,'id',j.id),'version',j.version)),'as_of',j.created_at,'current',jsonb_build_object('operation',op,'values',vals)));
  end loop;
 else
  for c in select x.* from private.p06_jobs x where x.org_id=org and x.account_id=account and x.center_id is not distinct from center and ((op='report_export_start_v1' and x.operation='report_build_v1' and private.work_export_kind(x.request) is null) or (op='import_preview_v1' and x.operation='import_rows_process_v1' and x.request->>'file_id'=k->>'file_id') or (op='import_apply_v1' and x.operation='import_rows_process_v1' and exists(select 1 from core.import_jobs z where z.id=x.job_id and z.preview_id=(k->>'preview_id')::uuid))) order by x.job_id loop
   perform private.p06_job_authorize(c);
   typ:=case when c.operation='report_build_v1' then 'report_jobs' else 'import_jobs' end;
   original:=c.request;vals:=case when op='report_export_start_v1' then jsonb_build_object('report',original->'report','filters',original->'filters','format','csv') when op='import_preview_v1' then jsonb_build_object('file_id',original->'file_id','mapping',original->'mapping','source_namespace',original->'source_namespace') else '{}'::jsonb end;
   if typ='report_jobs' then select jsonb_build_object('state',q.state,'version',greatest(q.version,j.version),'at',j.created_at) into data
   from core.report_jobs j join core.outbox_jobs q on q.org_id=j.org_id and q.id=j.id and q.kind='p06.report'
   where j.org_id=org and j.id=c.job_id;else select jsonb_build_object('state',state,'version',version,'at',created_at) into data from core.import_jobs where org_id=org and id=c.job_id;end if;
   items:=items||jsonb_build_array(jsonb_build_object('operation',op,'entity',jsonb_build_object('type',typ,'id',c.job_id),'exists',true,'state',data->'state','versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type',typ,'id',c.job_id),'version',data->'version')),'as_of',data->'at','current',jsonb_build_object('operation',op,'values',vals)));
  end loop;
 end if;
 return jsonb_build_object('data',private.p06_page(items,r->'page',md5(jsonb_build_object('account',account,'request',r-'page'-'request_id')::text),clock_timestamp()),'primary_id',org,'subject','organizations');
end$function$;
