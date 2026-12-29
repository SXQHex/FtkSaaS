CREATE OR REPLACE FUNCTION private.p07_normal_payment(op text, r jsonb, org uuid, account uuid, operation_id uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.saas_subscriptions;p core.saas_plan_versions;x core.saas_payment_verifications;id uuid:=private.new_id(ids,2);v bigint:=1;
begin
 select * into s from core.saas_subscriptions where org_id=org order by created_at desc,id desc limit 1 for update;if s.id is null then perform private.fail('NOT_FOUND');end if;
 select * into p from core.saas_plan_versions where id=s.plan_version_id;
 if op='saas_payment_submit_v1' then
  if r->>'currency'<>p.currency or (r->>'amount_minor')::bigint<=0 then perform private.fail('VALIDATION_FAILED');end if;
  insert into core.saas_payment_verifications(id,org_id,amount_minor,currency,occurred_at,state,reference,period_key) values(id,org,(r->>'amount_minor')::bigint,r->>'currency',(r->>'occurred_at')::timestamptz,'pending',r->>'reference',coalesce(s.period_end,'epoch'::timestamptz)) returning version into v;
  insert into private.p07_payment_origins values(id,'payment');
 else
  select * into x from core.saas_payment_verifications where org_id=org and id=(r->>'payment_id')::uuid for update;
  if x.id is null then perform private.fail('NOT_FOUND');end if;
  if x.state<>'pending' or x.currency<>p.currency then perform private.fail('INVALID_STATE_TRANSITION');end if;
  insert into private.p07_payment_origins values(x.id,'payment') on conflict do nothing;
  update core.saas_payment_verifications set state=case when (r->>'accepted')::bool then 'accepted' else 'rejected' end,verified_at=clock_timestamp(),verified_by=account,version=version+1 where id=x.id returning id,version into id,v;
  if (r->>'accepted')::bool then perform private.p07_renew(org,s.id,operation_id);end if;
 end if;
 return jsonb_build_object('data',jsonb_build_object('operation_id',operation_id,'primary_id',id,'version',v,'related',jsonb_build_array(jsonb_build_object('type','saas_payment_verifications','id',id)),'replayed',false),'primary_id',id,'version',v,'subject','saas_payment_verifications');
end$function$;
