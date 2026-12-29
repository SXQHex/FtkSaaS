CREATE OR REPLACE FUNCTION private.p06_tracking(op text, r jsonb, org uuid, center uuid, actor uuid, account uuid, auth_id uuid, session_id uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare ctx private.p06_contexts;receipt core.operation_receipts;pc private.p06_previews;p core.previews;j private.p06_jobs;q core.outbox_jobs;items jsonb;data jsonb;s timestamptz;e timestamptz;pid uuid:=org;asof timestamptz:=clock_timestamp();
begin
 if op='operation_status_get_v1' then
  select t.id,t.operation,t.state,t.result_expires_at,t.business_reference
   into receipt.id,receipt.operation,receipt.state,receipt.result_expires_at,receipt.business_reference
  from (
   select id,actor_account_id,operation,key_hash,state,result_expires_at,business_reference
   from core.operation_receipts where org_id=org
   union all
   select id,actor_account_id,operation,key_hash,state,result_expires_at,business_reference
   from core.operation_receipts where org is null and org_id is null
  ) t where t.actor_account_id=account and t.operation=r->>'operation'
   and t.key_hash=encode(extensions.digest(r->>'key','sha256'),'hex');
  select * into ctx from private.p06_contexts where receipt_id=receipt.id and account_id=account;
  if ctx.receipt_id is null or center is not null and center is distinct from (ctx.request->>'center_id')::uuid then perform private.fail('NOT_FOUND');end if;
  perform private.p06_original_authorize(ctx.operation,ctx.request,auth_id,session_id,ids);
  data:=jsonb_build_object('operation',receipt.operation,'key',r->>'key','status',case when receipt.result_expires_at<=clock_timestamp() then 'result_expired' else receipt.state end,'result_available',receipt.state='succeeded' and receipt.result_expires_at>clock_timestamp(),'result_reference',case when receipt.business_reference is not null and receipt.result_expires_at>clock_timestamp() and exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='core' and c.relname=ctx.subject and c.relkind='r') then jsonb_build_object('type',ctx.subject,'id',receipt.business_reference) end);pid:=receipt.id;
 elsif op='preview_get_v1' then
  select * into pc from private.p06_previews where org_id=org and account_id=account and preview_id=(r->>'preview_id')::uuid;select * into p from core.previews where org_id=org and id=pc.preview_id and actor_account_id=account;
  if pc.preview_id is null or p.state<>'current' or pc.expires_at<=clock_timestamp() or center is not null and center is distinct from (pc.request->>'center_id')::uuid then perform private.fail('NOT_FOUND');end if;
  perform private.p06_original_authorize(pc.operation,pc.request,auth_id,session_id,ids);data:=pc.response;pid:=pc.preview_id;
 elsif op='job_status_get_v1' and (private.invitation_job_scope((r->>'job_id')::uuid,org,center,actor,account)).id is not null then
  q:=private.invitation_job_scope((r->>'job_id')::uuid,org,center,actor,account);
  data:=jsonb_build_object('id',q.id,'state',q.state,'progress_count',case when q.state='succeeded' then 1 else 0 end,'total_count',1,
   'result_reference',case when q.state='succeeded' then (select jsonb_build_object('type','invitations','id',d.invitation_id) from private.invitation_deliveries d where d.job_id=q.id) end,
   'safe_error_code',(select s.safe_error_code from private.invitation_delivery_state s where s.job_id=q.id),'email_delivery',private.email_delivery_status(q.provider_reference));pid:=q.id;
 elsif op='job_status_get_v1' then
  select * into j from private.p06_jobs where org_id=org and account_id=account and job_id=(r->>'job_id')::uuid;select * into q from core.outbox_jobs where id=j.job_id and org_id=org;
  if q.id is null then perform private.fail('NOT_FOUND');end if;
  data:=jsonb_build_object('id',q.id,'state',q.state,'progress_count',j.progress_count,'total_count',j.total_count,'result_reference',j.result_reference,'safe_error_code',j.safe_error_code);pid:=q.id;
  if j.safe_error_code='PLAN_LIMIT_REACHED' and j.plan_limit is not null then
   data:=data||jsonb_build_object('plan_limit',j.plan_limit);
  end if;
 elsif op='audit_list_v1' then
  if not r?'subject' then return jsonb_build_object('data',private.audit_discovery(r,org,center,actor,account),'primary_id',center,'subject','centers');end if;
  perform private.p06_audit_scope(r,org,center,actor);s:=(r#>>'{interval,starts_at}')::timestamptz;e:=(r#>>'{interval,ends_at}')::timestamptz;
  if s is null or e is null or not isfinite(s) or not isfinite(e) or s>=e then perform private.fail('VALIDATION_FAILED');end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'action',a.action,'subject',jsonb_build_object('type',a.subject_table,'id',a.subject_id),'actor_display',coalesce(p.display_name,'System'),'created_at',a.created_at,'reason',null,'diff',case when changes.v is not null then jsonb_build_object('changes',changes.v) end) order by a.created_at,a.id),'[]'::jsonb) into items
  from core.audit_events a left join core.people p on p.org_id=a.org_id and p.id=a.actor_person_id
  left join lateral(select jsonb_agg(jsonb_build_object('field',k,'old_value',null,'new_value',v) order by k) v from jsonb_each(coalesce(a.diff,'{}'::jsonb)) d(k,v) where k in ('state','version','progress_count','total_count') and jsonb_typeof(v) in ('string','number','boolean','null')) changes on true
  where a.org_id=org and exists(select 1 from private.runtime_operations o where o.name=a.action) and a.subject_table=r#>>'{subject,type}' and a.subject_id=(r#>>'{subject,id}')::uuid and a.created_at>=s and a.created_at<e;
  data:=private.p06_page(items,r->'page',md5(jsonb_build_object('account',account,'request',r-'page'-'request_id')::text),asof);
 else perform private.fail('NOT_FOUND');end if;
 return jsonb_build_object('data',data,'primary_id',pid,'subject','organizations');
end$function$;
