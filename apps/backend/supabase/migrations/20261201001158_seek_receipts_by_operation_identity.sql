begin;

do $migration$
declare
 source text:=pg_get_functiondef('private.execute_operation'::regproc);
 prior text;
begin
 prior:=$prior$  insert into core.operation_receipts(id,org_id,actor_account_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at)
   values(operation_id,org,actor.id,actor.id::text,p_operation,key_digest,payload_digest,'in_progress',now()+interval '30 days')
   on conflict do nothing;
  select * into receipt from core.operation_receipts where (org_id is not distinct from org or p_operation='organization_create_v1') and actor_fingerprint=actor.id::text and operation=p_operation and key_hash=key_digest for update;
$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected execute_operation definition';
 end if;
 source:=replace(source,prior,$updated$  insert into core.operation_receipts(id,org_id,actor_account_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at)
   values(operation_id,org,actor.id,actor.id::text,p_operation,key_digest,payload_digest,'in_progress',now()+interval '30 days')
   on conflict do nothing returning * into receipt;
  if not found then
   -- Bootstrap receipts acquire an organization after the initial insert.
   if p_operation='organization_create_v1' then
    select * into receipt from core.operation_receipts
     where actor_fingerprint=actor.id::text and operation='organization_create_v1' and key_hash=key_digest for update;
   elsif org is null then
    select * into receipt from core.operation_receipts
     where org_id is null and actor_fingerprint=actor.id::text and operation=p_operation and key_hash=key_digest for update;
   else
    select * into receipt from core.operation_receipts
     where org_id=org and actor_fingerprint=actor.id::text and operation=p_operation and key_hash=key_digest for update;
   end if;
   if not found then perform private.fail('INTEGRITY_VIOLATION'); end if;
  end if;
$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p06_tracking'::regproc);
 prior text;
begin
 prior:=$prior$  select * into receipt from core.operation_receipts where actor_account_id=account and org_id is not distinct from org and operation=r->>'operation' and key_hash=encode(extensions.digest(r->>'key','sha256'),'hex');$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_tracking definition';
 end if;
 source:=replace(source,prior,$updated$  select t.id,t.operation,t.state,t.result_expires_at,t.business_reference
   into receipt.id,receipt.operation,receipt.state,receipt.result_expires_at,receipt.business_reference
  from (
   select id,actor_account_id,operation,key_hash,state,result_expires_at,business_reference
   from core.operation_receipts where org_id=org
   union all
   select id,actor_account_id,operation,key_hash,state,result_expires_at,business_reference
   from core.operation_receipts where org is null and org_id is null
  ) t where t.actor_account_id=account and t.operation=r->>'operation'
   and t.key_hash=encode(extensions.digest(r->>'key','sha256'),'hex');$updated$);
 execute source;
end $migration$;

commit;
