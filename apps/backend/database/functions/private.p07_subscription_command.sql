CREATE OR REPLACE FUNCTION private.p07_subscription_command(op text, r jsonb, org uuid, actor_account uuid, operation_id uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.saas_subscriptions;p core.saas_plan_versions;t core.saas_plan_versions;c core.saas_change_requests;q core.saas_quotes;cfg private.p07_billing_config;ctx private.p07_quote_context;pay core.saas_payment_verifications;id uuid:=private.new_id(ids,2);v bigint:=1;at timestamptz:=clock_timestamp();period_start timestamptz;period_end timestamptz;step interval;cycles int;paid bigint;arrears bigint;delta bigint;due bigint;kept uuid;data jsonb;subject text;
begin
 select * into s from core.saas_subscriptions where org_id=org order by created_at desc,id desc limit 1 for update;
 if s.id is null then perform private.fail('NOT_FOUND');end if;
 select * into p from core.saas_plan_versions where id=s.plan_version_id;

 if op in ('subscription_upgrade_quote_v1','subscription_downgrade_request_v1')
    or (op='subscription_renewal_set_v1' and not (r->>'renew')::bool) then
  if exists(select 1 from core.saas_change_requests where org_id=org and state='scheduled' and source_plan_id is not null)
  then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
 end if;
 if op='subscription_period_change_request_v1' then
  if s.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if s.state<>'active' or s.period_end is null or s.period_end<=at then perform private.fail('SUBSCRIPTION_NOT_STARTED');end if;
  if s.cancel_at_period_end then perform private.fail('INVALID_STATE_TRANSITION');end if;
  -- Same deterministic lock order for opposing monthly/yearly requests.
  perform 1 from core.saas_plan_versions where id in (s.plan_version_id,(r->>'target_plan_id')::uuid) order by id for share;
  select * into p from core.saas_plan_versions where id=s.plan_version_id;
  select * into t from core.saas_plan_versions where id=(r->>'target_plan_id')::uuid and effective_at<=at;
  if t.id is null then perform private.fail('NOT_FOUND');end if;
  if t.name<>p.name or t.currency<>p.currency or t.period=p.period or t.features<>p.features or private.commercial_plan_limits(t.name)<>private.commercial_plan_limits(p.name) or t.price_minor<=0
  then perform private.fail('VALIDATION_FAILED');end if;
  if t.price_minor is distinct from (r->>'amount_minor')::bigint or t.currency is distinct from r->>'currency'
     or s.period_end is distinct from (r->>'effective_at')::timestamptz then perform private.fail('VERSION_CONFLICT');end if;
  if exists(select 1 from core.saas_change_requests where org_id=org and state='scheduled' and source_plan_id is null)
  then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
  update core.saas_change_requests set state='cancelled',version=version+1 where org_id=org and state='scheduled';
  insert into core.saas_change_requests(id,org_id,target_plan_id,effective_at,state,source_plan_id,subscription_id)
   values(id,org,t.id,s.period_end,'scheduled',p.id,s.id) returning version into v;
  update core.saas_subscriptions set version=version+1 where id=s.id;
  subject:='saas_change_requests';
 elsif op='subscription_upgrade_quote_v1' then
  select * into cfg from private.p07_billing_config where singleton;if cfg.singleton is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  select * into t from core.saas_plan_versions where id=(r->>'target_plan_id')::uuid and effective_at<=at;
  if t.id is null then perform private.fail('NOT_FOUND');end if;
  if s.starts_at is null or s.period_end is null or s.state in ('pending_payment','ended') or (s.cancel_at_period_end and s.period_end<=at) then perform private.fail('SUBSCRIPTION_NOT_STARTED');end if;
  if t.period<>p.period or t.currency<>p.currency or private.p07_plan_rank(t.name)<=private.p07_plan_rank(p.name) or t.price_minor<p.price_minor then perform private.fail('VALIDATION_FAILED');end if;
  if not private.plan_sale_lock(t.name) then perform private.fail('NOT_FOUND');end if;
  step:=case p.period when 'monthly' then interval '1 month' when 'yearly' then interval '1 year' else null end;if step is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  period_start:=private.p07_period_start(s);period_end:=s.period_end;cycles:=0;
  -- Financial arrears only; no missed automation or notification is replayed.
  if at>=s.period_end then
   loop
    period_start:=period_end;period_end:=private.p07_next_boundary(period_start,step,private.p07_anchor_day(s));
    cycles:=cycles+1;if cycles>1200 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
    exit when period_end>at;
   end loop;
  end if;
  paid:=private.p07_funds(org,p.currency);
  arrears:=cycles*p.price_minor;
  delta:=ceil((t.price_minor-p.price_minor)::numeric*greatest(0,extract(epoch from period_end-at))/nullif(extract(epoch from period_end-period_start),0));
  due:=greatest(0,arrears+delta-paid);
  insert into core.saas_quotes(id,org_id,from_plan_id,to_plan_id,amount_minor,currency,expires_at,state) values(id,org,p.id,t.id,due,p.currency,least(at+make_interval(secs=>cfg.quote_ttl_seconds),period_end),'active') returning version into v;
  insert into private.p07_quote_context values(id,s.id,s.version,s.period_end,period_start,period_end,arrears,delta);
  data:=jsonb_build_object('id',id,'from_plan',p.name,'to_plan',t.name,'period_start',period_start,'period_end',period_end,'amount_minor',due::text,'currency',p.currency,'expires_at',least(at+make_interval(secs=>cfg.quote_ttl_seconds),period_end));subject:='saas_quotes';
 elsif op='subscription_downgrade_request_v1' then
  if s.period_end is null or at>=s.period_end or s.state<>'active' then perform private.fail('SUBSCRIPTION_NOT_STARTED');end if;
  select * into t from core.saas_plan_versions where id=(r->>'target_plan_id')::uuid and effective_at<=at;if t.id is null then perform private.fail('NOT_FOUND');end if;
  if t.period<>p.period or t.currency<>p.currency or private.p07_plan_rank(t.name)>=private.p07_plan_rank(p.name) then perform private.fail('VALIDATION_FAILED');end if;
  if not private.plan_sale_lock(t.name) then perform private.fail('NOT_FOUND');end if;
  kept:=(r->>'kept_center_id')::uuid;
  if t.name not in ('business','starter') then
   if kept is null or not exists(select 1 from core.centers where org_id=org and id=kept and state='active') then perform private.fail('VALIDATION_FAILED');end if;
  end if;
  if t.name='starter' then
   if (r->>'expected_version')::bigint is distinct from s.version then perform private.fail('VERSION_CONFLICT');end if;
   perform private.starter_validate_scope(org,kept,r->'kept_scope');
  end if;
  update core.saas_change_requests set state='cancelled',version=version+1 where org_id=org and state='scheduled';
  insert into core.saas_change_requests(id,org_id,target_plan_id,kept_center_id,effective_at,state) values(id,org,t.id,kept,s.period_end,'scheduled') returning version into v;subject:='saas_change_requests';
  if t.name='starter' then
   update core.saas_subscriptions set version=version+1 where id=s.id;
   insert into private.starter_change_scopes(change_id,scope,subscription_version) values(id,r->'kept_scope',s.version+1);
  end if;
 elsif op='subscription_change_cancel_v1' then
  select * into c from core.saas_change_requests where org_id=org and id=(r->>'change_id')::uuid for update;if c.id is null then perform private.fail('NOT_FOUND');end if;
  if c.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if c.state<>'scheduled' or c.effective_at<=at then perform private.fail('VALIDATION_FAILED');end if;
  update core.saas_change_requests set state='cancelled',version=version+1 where id=c.id returning id,version into id,v;subject:='saas_change_requests';
  if c.source_plan_id is not null then update core.saas_subscriptions set version=version+1 where id=s.id;end if;
 elsif op='subscription_renewal_set_v1' then
  if s.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if s.period_end is null or s.period_end<=at or s.state<>'active' then perform private.fail('SUBSCRIPTION_NOT_STARTED');end if;
  update core.saas_subscriptions set cancel_at_period_end=not (r->>'renew')::bool,version=version+1 where id=s.id returning id,version into id,v;subject:='saas_subscriptions';
 elsif op='saas_grace_extend_v1' then
  if not coalesce((r->>'until')::timestamptz>private.p07_grace_extension_floor(s,at),false) or btrim(coalesce(r->>'reason',''))='' then perform private.fail('VALIDATION_FAILED');end if;
  update core.saas_subscriptions set grace_until=(r->>'until')::timestamptz,state='grace',version=version+1 where id=s.id returning id,version into id,v;subject:='saas_subscriptions';
 elsif op='saas_payment_submit_v1' then
  select * into q from core.saas_quotes where org_id=org and id=(r->>'quote_id')::uuid for update;select * into ctx from private.p07_quote_context where quote_id=q.id;
  if q.id is null then perform private.fail('NOT_FOUND');end if;
  if q.state<>'active' or q.expires_at<=at or ctx.subscription_id<>s.id or ctx.subscription_version<>s.version or ctx.original_period_end<>s.period_end then perform private.fail('VERSION_CONFLICT');end if;
  if r->>'currency'<>q.currency or (r->>'amount_minor')::bigint<0 or ((r->>'amount_minor')::bigint=0 and q.amount_minor<>0) then perform private.fail('VALIDATION_FAILED');end if;
  insert into core.saas_payment_verifications(id,org_id,amount_minor,currency,occurred_at,state,reference,period_key) values(id,org,(r->>'amount_minor')::bigint,r->>'currency',(r->>'occurred_at')::timestamptz,'pending',r->>'reference',s.period_end) returning version into v;
  insert into private.p07_payment_quotes values(id,q.id);
  insert into private.p07_payment_origins values(id,case when (r->>'amount_minor')::bigint=0 then 'quote_confirmation' else 'payment' end);subject:='saas_payment_verifications';
 elsif op='saas_payment_verify_v1' then
  select * into pay from core.saas_payment_verifications where org_id=org and id=(r->>'payment_id')::uuid for update;
  select x.* into q from core.saas_quotes x join private.p07_payment_quotes b on b.quote_id=x.id where b.payment_id=pay.id and x.org_id=org for update of x;
  select * into ctx from private.p07_quote_context where quote_id=q.id;
  if pay.id is null or q.id is null then perform private.fail('NOT_FOUND');end if;
  if pay.state<>'pending' or q.state<>'active' or ctx.subscription_id<>s.id or ctx.subscription_version<>s.version or ctx.original_period_end<>s.period_end then perform private.fail('VERSION_CONFLICT');end if;
  if (r->>'accepted')::bool and ctx.period_end<=at then perform private.fail('VERSION_CONFLICT');end if;
  update core.saas_payment_verifications set state=case when (r->>'accepted')::bool then 'accepted' else 'rejected' end,verified_at=at,verified_by=actor_account,version=version+1 where id=pay.id returning id,version into id,v;
  paid:=private.p07_funds(org,p.currency);
  if paid>=ctx.arrears_minor+ctx.delta_minor and (r->>'accepted')::bool then
   perform private.p07_allocate(org,p.currency,s.id,operation_id,ctx.arrears_minor+ctx.delta_minor);
   insert into private.p07_subscription_scope(subscription_id,period_start,anchor_day) values(s.id,ctx.period_start,private.p07_anchor_day(s)) on conflict(subscription_id) do update set period_start=excluded.period_start,anchor_day=excluded.anchor_day;
   update core.saas_subscriptions set plan_version_id=q.to_plan_id,starts_at=ctx.period_start,period_end=ctx.period_end,grace_until=ctx.period_end+interval '7 days',state='active',version=version+1 where id=s.id;
   update core.saas_quotes set state='accepted',version=version+1 where id=q.id;
  end if;subject:='saas_payment_verifications';
 else perform private.fail('NOT_FOUND');end if;
 if data is null then data:=jsonb_build_object('operation_id',operation_id,'primary_id',id,'version',v,'related',jsonb_build_array(jsonb_build_object('type',subject,'id',id)),'replayed',false);end if;
 return jsonb_build_object('data',data,'primary_id',id,'version',v,'subject',subject);
end$function$;
