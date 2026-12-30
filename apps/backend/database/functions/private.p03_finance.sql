CREATE OR REPLACE FUNCTION private.p03_finance(op text, r jsonb, org uuid, center uuid, account uuid, person uuid, operation uuid, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare unspent bigint:=0;action_name text; posted_payment jsonb; paired_id uuid; chain_count bigint; last_posted_at timestamptz;
 earned_ids uuid[]; req jsonb:=r;pv core.previews;pp private.preview_payloads;s core.sales;c core.cash_movements;d core.debts;p core.instructor_payments;e core.earnings;a record;
 pid uuid:=private.new_id(ids,2);idx int:=20;dep jsonb;data jsonb;quote jsonb;entry jsonb;effects jsonb:='[]';before_data jsonb;
 target uuid;root uuid;amount bigint;remaining bigint;part bigint;claimed bigint;excess bigint;pending bigint;take bigint;source_allocation record;current_net bigint;ver bigint:=1;direction text;reason text;
 is_preview bool:=op like '%_preview_v1';is_refund bool:=op in ('sale_refund_preview_v1','sale_refund_apply_v1');
begin
 if op='finance_get_v1' then return jsonb_build_object('data',private.p03_finance_read(r,org,center,account,person),'primary_id',r->'person_id','subject','people');end if;
 if op in ('sale_refund_apply_v1','collection_correct_apply_v1') then
  select * into pv from core.previews where org_id=org and id=(r#>>'{preview,id}')::uuid for update;
  select * into pp from private.preview_payloads where preview_id=pv.id;
  if pv.id is null or pv.state<>'current' or pv.operation<>op or pv.actor_account_id<>account or pp.expires_at<=clock_timestamp()
  or pp.token_hash is distinct from encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex') or (pp.payload->>'center_id')::uuid is distinct from center then perform private.fail('PREVIEW_STALE');end if;
  req:=pp.payload->'request';
 end if;
 reason:=req->>'reason';
 if op<>'instructor_payment_record_v1' and length(btrim(coalesce(reason,'')))=0 then perform private.fail('VALIDATION_FAILED');end if;
 if is_refund or op in ('collection_correct_preview_v1','collection_correct_apply_v1') then
  if is_refund then
   select * into s from core.sales where org_id=org and center_id=center and id=(req->>'sale_id')::uuid for update;
   if s.id is null then perform private.fail('NOT_FOUND');end if;
   quote:=private.p02_refund_quote(org,s.id);target:=s.person_id;before_data:=to_jsonb(s);

   select coalesce(jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','debts','id',x->'debt_id'),'action','adjust','amount_minor',x->>'reduction_minor','currency',s.currency,'reason',reason) order by x->>'debt_id'),'[]'::jsonb) into effects from jsonb_array_elements(quote->'debts') x;
   effects:=effects||jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','people','id',s.person_id),'action','create','amount_minor',quote->>'credit_added_minor','currency',s.currency,'reason',reason||'; student credit entitlement, no cash or rights mutation'));

  else
   select * into c from core.cash_movements where org_id=org and center_id=center and id=(req->>'cash_movement_id')::uuid for update;
   if c.id is null then perform private.fail('NOT_FOUND');end if;
   if c.kind<>'collection' or c.previous_id is not null then perform private.fail('VALIDATION_FAILED');end if;
   action_name:=req->>'action';
   if action_name is null and exists(select 1 from private.collection_cancellations z
     where (z.org_id,z.center_id,z.collection_id)=(org,center,c.id)) then perform private.fail('INVALID_STATE_TRANSITION');end if;
   target:=c.person_id;
   before_data:=to_jsonb(c);
   perform private.lock_finance_credit(org,center,target,c.currency);
   if action_name='cancel' then
    -- Inspect locked debts in the same order as the collection allocator.
    perform 1 from core.debts z
    where z.org_id=org and z.center_id=center and exists (
     select 1 from core.debt_allocations a join core.cash_movements x
      on (x.org_id,x.center_id,x.id)=(a.org_id,a.center_id,a.cash_movement_id)
     where (a.org_id,a.center_id,a.debt_id)=(z.org_id,z.center_id,z.id) and (x.id=c.id or x.previous_id=c.id)
    )
    order by z.due_at,z.created_at,z.id for update;
   end if;
   posted_payment:=private.collection_current_payment(c,'infinity');
   if action_name is null then
    if c.currency<>req#>>'{correction,currency}' then perform private.fail('CURRENCY_MISMATCH');end if;
    amount:=(req#>>'{correction,amount_minor}')::bigint;
    direction:=req#>>'{correction,direction}';
    if amount<=0 or (req#>>'{correction,occurred_at}')::timestamptz>clock_timestamp()+interval '5 minutes'
     or (direction='decrease' and amount>private.p03_cash_net(org,c.id)) then
     perform private.fail('VALIDATION_FAILED');
    end if;
   else
    -- Snapshot the complete signed chain while holding the immutable root's lock.
    select coalesce(sum(private.signed_cash_movement(x.kind,x.amount_minor)),0),count(*),max(x.created_at)
     into current_net,chain_count,last_posted_at from core.cash_movements x
     where x.org_id=org and x.center_id=center and (x.id=c.id or x.previous_id=c.id);
    amount:=current_net;
    direction:='decrease';
    if action_name not in ('cancel','change_method') or not isfinite((req->>'occurred_at')::timestamptz)
     or (req->>'occurred_at')::timestamptz>clock_timestamp()+interval '5 minutes'
     or (action_name='change_method' and (req->'payment' is null or not private.collection_payment_valid(req->'payment')))
     then perform private.fail('VALIDATION_FAILED');end if;
    req:=req||jsonb_build_object('correction',jsonb_build_object(
     'direction',direction,'amount_minor',amount::text,'currency',c.currency,'occurred_at',req->'occurred_at'));
   end if;
  end if;
  if not is_refund then
   if action_name is null or (action_name='cancel' and amount>0) then
    quote:=private.p03_collection_effects(org,center,account,req,pid);
   end if;
   if action_name is not null then
    quote:=private.collection_action_impact(c,req,posted_payment,current_net,quote,pid);
   end if;
   effects:=quote->'effects';
  end if;
  dep:=private.p03_dependencies(org,center,account,s.id,target);
  if is_refund then dep:=jsonb_set(dep,'{policy_hashes}',dep->'policy_hashes'||jsonb_build_array(md5(quote::text)));end if;
  if action_name is not null then
   dep:=jsonb_set(dep,'{policy_hashes}',dep->'policy_hashes'||jsonb_build_array(md5(jsonb_build_object(
    'chain_count',chain_count,'details',quote->'collection_action','effects',effects,
    'blockers',(select coalesce(jsonb_agg(b->'code' order by b->>'code'),'[]') from jsonb_array_elements(quote->'blockers') b)
   )::text)));
  end if;
  if is_preview then
   if aux->>'token' is null then perform private.fail('INTEGRITY_VIOLATION');end if;
   data:=jsonb_build_object('id',pid,'token',aux->>'token','scope_hash',md5(jsonb_build_object('actor',account,'center',center,'request',r-'request_id')::text),
    'dependencies',dep,'effects',effects,'blockers',case when is_refund then '[]'::jsonb else quote->'blockers' end,'expires_at',clock_timestamp()+interval '15 minutes');
   if action_name is not null then data:=data||jsonb_build_object('collection_action',quote->'collection_action'); end if;
   insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state) values(pid,org,account,replace(op,'_preview_v1','_apply_v1'),data->>'scope_hash',dep,data-'token','current');
   insert into private.preview_payloads(preview_id,payload,expires_at,token_hash) values(pid,jsonb_build_object('center_id',center,'request',r),(data->>'expires_at')::timestamptz,encode(extensions.digest(aux->>'token','sha256'),'hex'));
   return jsonb_build_object('data',data,'primary_id',pid,'subject','previews');
  end if;
  if dep<>pv.dependencies then perform private.fail('PREVIEW_STALE');end if;
  if action_name is not null and jsonb_array_length(quote->'blockers')>0 then
   perform private.fail(quote#>>'{blockers,0,code}');
  end if;
  if is_refund then
   for entry in select value from jsonb_array_elements(quote->'debts') loop
    select * into d from core.debts where org_id=org and id=(entry->>'debt_id')::uuid for update;
    part:=(entry->>'reduction_minor')::bigint;
    insert into core.debt_adjustments(id,org_id,center_id,debt_id,amount_minor,direction,reason,operation_id) values(private.new_id(ids,idx),org,center,d.id,part,'decrease',reason,operation);
    perform private.claim_debt_overpayment(org,d.id,operation,ids,idx+1);idx:=idx+2;
    update core.debts set state=case when private.debt_remaining(org,d.id)=0 then 'settled' else 'open' end,version=version+1 where id=d.id;
   end loop;
   insert into private.p03_sale_refunds(id,org_id,sale_id,operation_id,quote) values(pid,org,s.id,operation,quote) on conflict(org_id,sale_id) do nothing;
  elsif action_name='change_method' then
   paired_id:=private.new_id(ids,3);
   -- Logical order must follow acquisition of the root lock, not transaction start.
   last_posted_at:=greatest(clock_timestamp(),last_posted_at+interval '1 microsecond');
   insert into core.cash_movements(id,org_id,center_id,person_id,kind,amount_minor,currency,occurred_at,
    previous_id,reason,operation_id,payment,payment_reclassified,created_at)
   values
    (pid,org,center,target,'correction_out',amount,c.currency,(req->>'occurred_at')::timestamptz,c.id,reason,operation,posted_payment,true,last_posted_at),
    (paired_id,org,center,target,'correction_in',amount,c.currency,(req->>'occurred_at')::timestamptz,c.id,reason,operation,req->'payment',true,last_posted_at+interval '1 microsecond');
  else
   insert into core.cash_movements(id,org_id,center_id,person_id,kind,amount_minor,currency,occurred_at,previous_id,reason,operation_id,payment)
    values(pid,org,center,target,case when direction='increase' then 'correction_in' else 'correction_out' end,amount,c.currency,(req#>>'{correction,occurred_at}')::timestamptz,c.id,reason,operation,posted_payment);
   remaining:=amount;
   if direction='decrease' then
    -- Remove only the remaining surplus attributable to this collection chain.
    select coalesce(sum(private.student_credit_effect(m)),0) into part from core.student_credit_movements m where m.org_id=org and m.source_debt_id is null
     and m.source_cash_id in(select q.id from core.cash_movements q where q.org_id=org and (q.id=c.id or q.previous_id=c.id));
    part:=least(remaining,greatest(0,part));
    perform private.p03_credit_take(org,center,target,c.currency,part,pid,null,operation,private.new_id(ids,idx));idx:=idx+1;remaining:=remaining-part;
    for a in select x.debt_id,sum(x.amount_minor)::bigint allocated from core.debt_allocations x where x.org_id=org
      and x.cash_movement_id in(select q.id from core.cash_movements q where q.org_id=org and (q.id=c.id or q.previous_id=c.id)) group by x.debt_id having sum(x.amount_minor)>0 order by x.debt_id loop
     part:=least(remaining,a.allocated);exit when part<=0;
     pending:=part;
     for source_allocation in
      select x.id,x.amount_minor+coalesce((select sum(y.amount_minor) from core.debt_allocations y where y.org_id=org and y.previous_id=x.id),0) available
      from core.debt_allocations x where x.org_id=org and x.debt_id=a.debt_id and x.amount_minor>0
       and x.cash_movement_id in(select q.id from core.cash_movements q where q.org_id=org and (q.id=c.id or q.previous_id=c.id))
      order by x.created_at,x.id
     loop
      take:=least(pending,greatest(0,source_allocation.available));if take<=0 then continue;end if;
      insert into core.debt_allocations(id,org_id,center_id,debt_id,cash_movement_id,amount_minor,previous_id)
       values(private.new_id(ids,idx),org,center,a.debt_id,pid,-take,source_allocation.id);
      idx:=idx+1;pending:=pending-take;exit when pending=0;
     end loop;
     if pending<>0 then perform private.fail('INTEGRITY_VIOLATION');end if;
     claimed:=private.debt_claimed(org,a.debt_id);excess:=least(part,greatest(0,claimed-greatest(0,private.debt_paid(org,a.debt_id)-private.debt_net(org,a.debt_id))));
     perform private.p03_credit_take(org,center,target,c.currency,excess,null,a.debt_id,operation,private.new_id(ids,idx));idx:=idx+1;
     update core.debts set version=version+1,state=case when private.debt_remaining(org,a.debt_id)=0 then 'settled' else 'open' end where id=a.debt_id;
     remaining:=remaining-part;
    end loop;
    if remaining<>0 then perform private.fail('INTEGRITY_VIOLATION');end if;
   else
    for d in select * from core.debts where org_id=org and center_id=center and person_id=target and currency=c.currency and id in
     (select x.debt_id from core.debt_allocations x where x.org_id=org and x.cash_movement_id=c.id) order by due_at,id for update loop
     part:=least(remaining,private.debt_remaining(org,d.id));if part<=0 then continue;end if;
     insert into core.debt_allocations(id,org_id,center_id,debt_id,cash_movement_id,amount_minor) values(private.new_id(ids,idx),org,center,d.id,pid,part);idx:=idx+1;remaining:=remaining-part;
     update core.debts set version=version+1,state=case when private.debt_remaining(org,d.id)=0 then 'settled' else 'open' end where id=d.id;exit when remaining=0;
    end loop;
    if remaining>0 then insert into core.student_credit_movements(id,org_id,center_id,person_id,kind,amount_minor,currency,source_cash_id,operation_id) values(private.new_id(ids,idx),org,center,target,'surplus_add',remaining,c.currency,pid,operation);end if;
   end if;
  end if;
  update core.previews set state='applied',version=version+1 where id=pv.id;
 else
  -- Payments and student cash are deliberately separate ledgers.
  amount:=(coalesce(req->>'amount_minor',req#>>'{correction,amount_minor}'))::bigint;
  if amount<=0 then perform private.fail('VALIDATION_FAILED');end if;
  direction:=coalesce(req#>>'{correction,direction}','increase');
  if op='instructor_payment_correct_v1' then
   select * into p from core.instructor_payments where org_id=org and center_id=center and id=(r->>'payment_id')::uuid for update;
   if p.id is null then perform private.fail('NOT_FOUND');end if;
   if p.previous_id is not null then perform private.fail('VALIDATION_FAILED');end if;
   root:=p.id;target:=p.person_id;
   if p.currency<>r#>>'{correction,currency}' then perform private.fail('CURRENCY_MISMATCH');end if;
   ver:=private.p03_payment_version(org,root);
   if ver<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
   if direction='decrease' and amount>private.p03_payment_net(org,root) then perform private.fail('VALIDATION_FAILED');end if;
  else
   target:=(r->>'person_id')::uuid;
   if jsonb_typeof(r->'earning_ids') is distinct from 'array' or (jsonb_array_length(r->'earning_ids')=0 and coalesce((r->>'advance_minor')::numeric,0)=0)
    or jsonb_array_length(r->'earning_ids')<>(select count(distinct x::uuid) from jsonb_array_elements_text(r->'earning_ids') x)
    then perform private.fail('VALIDATION_FAILED');end if;
  end if;
  if (coalesce(r->>'occurred_at',r#>>'{correction,occurred_at}'))::timestamptz>clock_timestamp()+interval '5 minutes' then perform private.fail('VALIDATION_FAILED');end if;
  if not private.collection_payment_valid(r->'payment') then perform private.fail('VALIDATION_FAILED');end if;
  perform private.instructor_balance_lock(org,center,target,coalesce(r->>'currency',p.currency));
  if root is not null then unspent:=private.payment_advance(org,root);end if;
  if (r->>'advance_minor')::numeric>0 and not private.starter_instructor_active(org,center,target) then perform private.fail('NOT_FOUND');end if;
  if direction<>'decrease' then
   earned_ids:='{}'::uuid[];
   for e in select z.* from core.earnings z where z.org_id=org and z.id in(
    select candidate.value::uuid from jsonb_array_elements_text(coalesce(r->'earning_ids',
     (select jsonb_agg(distinct x.earning_id) from core.earning_allocations x where x.org_id=org and x.payment_id=root))) as candidate(value))
    order by z.created_at,z.id for update loop
    if e.center_id<>center or e.person_id<>target then perform private.fail('NOT_FOUND');end if;
    if e.currency<>coalesce(r->>'currency',p.currency) then perform private.fail('CURRENCY_MISMATCH');end if;
    if e.previous_id is not null or e.direction<>'add' then perform private.fail('VALIDATION_FAILED');end if;
    earned_ids:=array_append(earned_ids,e.id);
   end loop;
   if op='instructor_payment_record_v1' and cardinality(earned_ids)<>jsonb_array_length(r->'earning_ids') then perform private.fail('NOT_FOUND');end if;
  end if;
  insert into core.instructor_payments(id,org_id,center_id,person_id,amount_minor,currency,occurred_at,reason,previous_id,direction,operation_id,payment_details,note)
   values(pid,org,center,target,amount,coalesce(r->>'currency',p.currency),(coalesce(r->>'occurred_at',r#>>'{correction,occurred_at}'))::timestamptz,reason,root,direction,operation,coalesce(r->'payment',p.payment_details),case when root is null then nullif(btrim(r->>'note'),'') end);
  remaining:=amount;
  if direction='decrease' then
   remaining:=greatest(0,remaining-unspent);
   for a in select x.earning_id,sum(x.amount_minor)::bigint allocated from core.earning_allocations x where x.org_id=org and x.payment_id in
    (select q.id from core.instructor_payments q where q.org_id=org and (q.id=root or q.previous_id=root)) group by x.earning_id having sum(x.amount_minor)>0 order by x.earning_id loop
    part:=least(remaining,a.allocated);exit when part<=0;
    pending:=part;
    for source_allocation in
     select x.id,x.amount_minor+coalesce((select sum(y.amount_minor) from core.earning_allocations y where y.org_id=org and y.previous_id=x.id),0) available
     from core.earning_allocations x where x.org_id=org and x.center_id=center and x.earning_id=a.earning_id and x.amount_minor>0
      and x.payment_id in(select q.id from core.instructor_payments q where q.org_id=org and (q.id=root or q.previous_id=root))
     order by x.created_at,x.id
    loop
     take:=least(pending,greatest(0,source_allocation.available));if take<=0 then continue;end if;
     insert into core.earning_allocations(id,org_id,center_id,payment_id,earning_id,amount_minor,previous_id)
      values(private.new_id(ids,idx),org,center,pid,a.earning_id,-take,source_allocation.id);
     idx:=idx+1;pending:=pending-take;exit when pending=0;
    end loop;
    if pending<>0 then perform private.fail('INTEGRITY_VIOLATION');end if;
    remaining:=remaining-part;
   end loop;
  else
   for a in
    select n.earning_id,greatest(0,n.net_minor-coalesce(sum(x.amount_minor),0)) available
    from private.earning_chain_totals(org,array[center],null,null,null,earned_ids) n
    join unnest(earned_ids) with ordinality picked(id,position) on picked.id=n.earning_id
    left join core.earning_allocations x on x.org_id=org and x.center_id=n.center_id and x.earning_id=n.earning_id
    group by n.earning_id,n.net_minor,picked.position order by picked.position
   loop
    exit when remaining=0;
    part:=least(remaining,a.available);
    if part<=0 then continue; end if;
    insert into core.earning_allocations(id,org_id,center_id,payment_id,earning_id,amount_minor)
     values(private.new_id(ids,idx),org,center,pid,a.earning_id,part);
    idx:=idx+1;remaining:=remaining-part;
   end loop;
  end if;
  -- Require confirmation of the exact excess, even under racing writes.
  if remaining<>coalesce((r->>'advance_minor')::numeric,0) or (direction='decrease' and remaining<>0) then
   perform private.fail('VALIDATION_FAILED');
  end if;
  if root is not null then ver:=ver+1;end if;
 end if;
 if action_name='cancel' then
  insert into private.collection_cancellations(org_id,center_id,collection_id,reversal_id) values(org,center,c.id,pid);
 end if;
 if is_refund then ver:=s.version;end if;
 data:=jsonb_build_object('operation_id',operation,'primary_id',case when is_refund then s.id when op='instructor_payment_correct_v1' then root else pid end,'version',ver,'replayed',false,
 'related',case when op='instructor_payment_correct_v1' then jsonb_build_array(jsonb_build_object('type','instructor_payments','id',pid)) else '[]'::jsonb end);
 if action_name is not null then
  data:=jsonb_set(data,'{related}',jsonb_build_array(jsonb_build_object('type','cash_movements','id',c.id))
   ||case when paired_id is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('type','cash_movements','id',paired_id)) end);
 end if;
 return jsonb_build_object('data',data,'primary_id',case when is_refund then s.id else pid end,'version',ver,'subject',case when is_refund then 'sales' when op like 'collection_%' then 'cash_movements' else 'instructor_payments' end,
 'reason',reason,'audit',jsonb_build_object('request',req,'before',before_data,'quote',quote,'root_payment',root,'refund_fact_id',case when is_refund then (select x.id from private.p03_sale_refunds x where x.org_id=org and x.sale_id=s.id) else null end));
end$function$;
