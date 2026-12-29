CREATE OR REPLACE FUNCTION private.transactional_email_status(nid uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('id',j.id,'state',j.state,'progress_count',case when j.state='succeeded' then 1 else 0 end,'total_count',1,'result_reference',case when j.state='succeeded' then jsonb_build_object('type','notifications','id',j.notification_id) end,'safe_error_code',s.safe_error_code,'email_delivery',private.email_delivery_status(j.provider_reference),'content_language',s.content_language,'content_template_id',s.content_template_id,'content_version',s.content_version) from core.outbox_jobs j join private.transactional_email_jobs s on s.job_id=j.id where j.notification_id=nid and j.kind='transactional_email' order by j.created_at desc,j.id desc limit 1
$function$;
