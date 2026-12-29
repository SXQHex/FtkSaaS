CREATE OR REPLACE FUNCTION private.account_delete_withdrawal(op text, r jsonb, account uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare a core.accounts;p core.privacy_requests;j private.p07_privacy_jobs;receipt core.operation_receipts;link core.account_links;
 digest text;key_digest text;operation uuid:=private.new_id(ids,3);out jsonb;restored bigint:=0;
begin
 if op='account_delete_cancel_v1' then
  digest:=encode(extensions.digest((r-'operation_key'-'request_id')::text,'sha256'),'hex');
  key_digest:=encode(extensions.digest(r->>'operation_key','sha256'),'hex');
  select * into receipt from core.operation_receipts o where o.org_id is null and o.actor_fingerprint=account::text and o.operation=op and o.key_hash=key_digest;
  if receipt.id is not null then
   if receipt.payload_hash<>digest then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
   if receipt.result is null or receipt.result_expires_at<=clock_timestamp() then perform private.fail('OPERATION_RESULT_EXPIRED');end if;
   return jsonb_build_object('ok',true,'data',receipt.result->'data'||'{"replayed":true}','trace_id',private.new_id(ids,1));
  end if;
 end if;
 select * into a from core.accounts x where x.id=account;
 if a.state is distinct from 'deletion_pending' then perform private.fail('NOT_FOUND');end if;
 select * into p from core.privacy_requests x where x.requester_account_id=account and x.kind='account_delete' and x.state<>'cancelled'
 order by x.requested_at desc,x.id desc limit 1;
 if op='account_delete_status_get_v1' then
  select * into j from private.p07_privacy_jobs x where x.request_id=p.id;
  if j.id is null then perform private.fail('NOT_FOUND');end if;
  return jsonb_build_object('ok',true,'data',jsonb_build_object('job_id',j.id,'state',p.state,'requested_at',p.requested_at,
   'cancellable_until',case when p.state='requested' and j.cancellable_until>clock_timestamp() then j.cancellable_until end),'trace_id',private.new_id(ids,1));
 end if;

 -- Same order as the worker: job, then request.
 select * into j from private.p07_privacy_jobs x where x.request_id=p.id for update;
 select * into p from core.privacy_requests x where x.id=j.request_id for update;
 if j.id is null then perform private.fail('NOT_FOUND');end if;
 if p.state<>'requested' or j.cancellable_until is null or j.cancellable_until<=clock_timestamp() then perform private.fail('INVALID_STATE_TRANSITION');end if;
 update private.p07_privacy_jobs set state='cancelled',lease_until=null where id=j.id;
 update core.privacy_requests set state='cancelled',version=version+1 where id=p.id;
 update core.accounts set state='active',disabled_at=null,version=version+1 where id=account returning * into a;
 -- Membership returns; roles, permissions and settlement grants stay closed. A
 -- link stays closed when its person or organization has moved on meanwhile.
 perform 1 from core.organizations o where o.id in (select l.org_id from core.account_links l join private.account_delete_links d on d.account_link_id=l.id where d.request_id=p.id) order by o.id for update;
 for link in select l.* from core.account_links l join private.account_delete_links d on d.account_link_id=l.id
  join core.organizations o on o.id=l.org_id and o.state in ('active','closed')
  join core.people person on person.org_id=l.org_id and person.id=l.person_id and person.state='active'
  where d.request_id=p.id and l.account_id=account and l.state='revoked'
   and not exists(select 1 from core.account_links x where x.org_id=l.org_id and x.state='active' and (x.account_id=account or x.person_id=l.person_id))
  order by l.org_id,l.id for update of l loop
  update core.account_links set state='active',version=version+1 where id=link.id;
  restored:=restored+1;
 end loop;
 perform private.organization_account_deletion_close(p.id,'cancelled');
 out:=jsonb_build_object('ok',true,'data',jsonb_build_object('operation_id',operation,'primary_id',account,'version',a.version,'replayed',false,'related','[]'::jsonb),'trace_id',private.new_id(ids,1));
 insert into core.operation_receipts(id,org_id,actor_account_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at,result,business_reference)
 values(operation,null,account,account::text,op,key_digest,digest,'succeeded',clock_timestamp()+interval '30 days',out,p.id);
 insert into private.p07_lifecycle_events(id,account_id,operation_id,action,detail)
 values(private.new_id(ids,11),account,operation,op,jsonb_build_object('privacy_request_id',p.id,'state','cancelled','restored_links',restored));
 return out;
end$function$;
