CREATE OR REPLACE FUNCTION private.p06_enqueue_report(r jsonb, org uuid, center uuid, actor uuid, account uuid, jid uuid, centers uuid[], retry_of uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if center is null and r#>'{filters,center_ids}'='[]'::jsonb and cardinality(centers)>0 then
  r:=jsonb_set(r,'{filters,center_ids}',to_jsonb(centers));
 end if;
 if private.work_export_kind(r) is null and not exists(select 1 from private.p06_configuration c where c.org_id=org) then
  perform private.fail('POLICY_NOT_CONFIGURED');
 end if;
 if r#>>'{filters,detail}' is not null and not r?'columns' then
  r:=r||jsonb_build_object('columns',private.report_detail_columns(r#>>'{filters,detail}'));
 end if;
 insert into core.report_jobs(id,org_id,requester_account_id,report_kind,filters,state)
 values(jid,org,account,r->>'report',r->'filters','pending');
 insert into core.outbox_jobs(id,org_id,kind,dedupe_key,state,attempts,next_attempt_at)
 values(jid,org,'p06.report','p06.report:'||jid::text,'pending',0,clock_timestamp());
 insert into private.p06_jobs(job_id,org_id,account_id,person_id,center_id,operation,request,phase,report_retry_of)
 values(jid,org,account,actor,center,'report_build_v1',r,'report',retry_of);
 return jsonb_build_object('data',jsonb_build_object('job_id',jid,'state','pending'),'primary_id',jid,'subject','report_jobs');
end
$function$;
