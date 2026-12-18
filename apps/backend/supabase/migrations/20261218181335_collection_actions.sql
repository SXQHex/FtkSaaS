begin;

-- Cash postings stay immutable. A method change posts a matched debit and credit
-- against the original collection. Allocations and credit claims retain their sources.
alter table core.cash_movements add column payment_reclassified boolean not null default false;
alter table core.cash_movements drop constraint cash_collection_payment;
alter table core.cash_movements add constraint cash_collection_payment check (
 (payment is null or (kind in ('collection','correction_in','correction_out') and private.collection_payment_valid(payment)))
 and (not payment_reclassified or (previous_id is not null
  and (kind='correction_out' or (kind='correction_in' and payment is not null))))
);

create index cash_latest_payment_reclassification
 on core.cash_movements(org_id,center_id,previous_id,created_at desc,id desc)
 where payment_reclassified and kind='correction_in';

create function private.collection_current_payment(root core.cash_movements, as_of timestamptz)
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce((
  select c.payment from core.cash_movements c
  where (c.org_id,c.center_id,c.previous_id)=($1.org_id,$1.center_id,$1.id)
   and c.payment_reclassified and c.kind='correction_in' and c.created_at<=$2
  order by c.created_at desc,c.id desc limit 1
 ),$1.payment)
$$;

create function private.lock_finance_credit(org uuid,center uuid,person uuid,currency text)
returns void language sql volatile security invoker set search_path='' as $$
 -- Match the existing collection allocator, including historical merged identities.
 select pg_advisory_xact_lock(hashtextextended('collection.'||$1||'.'||$2||'.'||private.p07_person_root($1,$3)||'.'||$4,0))
$$;

create function private.collection_action_impact(
 root core.cash_movements, req jsonb, current_payment jsonb, net bigint, impact jsonb, trace uuid
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 action_name text:=req->>'action';
 new_payment jsonb:=req->'payment';
 effects jsonb:=coalesce(impact->'effects','[]');
 blockers jsonb:=coalesce(impact->'blockers','[]');
 debt_delta numeric:=0;
 credit_delta bigint:=0;
 block_code text;
 details jsonb;
begin
 if net<=0 then
  block_code:='INVALID_STATE_TRANSITION';
 elsif action_name='change_method' then
  if current_payment->>'method'=new_payment->>'method' then block_code:='INVALID_STATE_TRANSITION'; end if;
  effects:=jsonb_build_array(
   jsonb_build_object('entity',jsonb_build_object('type','cash_movements','id',root.id),
    'action','reverse','amount_minor',net::text,'currency',root.currency,'reason',req->>'reason'),
   jsonb_build_object('entity',jsonb_build_object('type','cash_movements','id',root.id),
    'action','create','amount_minor',net::text,'currency',root.currency,'reason',req->>'reason')
  );
 else
  select -coalesce(sum((e->>'amount_minor')::numeric) filter(where e#>>'{entity,type}'='debts'),0),
   -coalesce(sum((e->>'amount_minor')::bigint) filter(where e#>>'{entity,type}'='people'),0)
  into debt_delta,credit_delta from jsonb_array_elements(effects) e;
 end if;
 if block_code is not null then
  blockers:=blockers||jsonb_build_array(jsonb_build_object('code',block_code,'retryable',false,'trace_id',trace));
 end if;
 details:=jsonb_build_object(
  'action',action_name,'cash_movement_id',root.id,'currency',root.currency,'remaining_minor',greatest(net,0)::text,
  'current_payment',current_payment,'new_payment',new_payment,
  'refund_delta_minor','0','debt_allocation_delta_minor',debt_delta::text,'member_credit_delta_minor',credit_delta::text
 );
 return jsonb_build_object('effects',effects,'blockers',blockers,'collection_action',details);
end
$$;

create or replace function pg_temp.replace_collection_source(src text, fn regprocedure, prior text, updated text)
returns text language plpgsql set search_path='' as $$
begin
 if cardinality(string_to_array(src,prior))<>2 then raise exception 'Unexpected collection source: %',fn; end if;
 return replace(src,prior,updated);
end
$$;

do $patch$
declare
 fn regprocedure:='private.p03_finance(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)';
 src text:=pg_get_functiondef(fn);
begin
 src:=pg_temp.replace_collection_source(src,fn,'declare earned_ids uuid[];',
$after$declare action_name text; posted_payment jsonb; paired_id uuid; chain_count bigint; last_posted_at timestamptz;
 earned_ids uuid[];$after$);
 src:=pg_temp.replace_collection_source(src,fn,
$before$   if c.currency<>req#>>'{correction,currency}' then perform private.fail('CURRENCY_MISMATCH');end if;
   amount:=(req#>>'{correction,amount_minor}')::bigint;direction:=req#>>'{correction,direction}';target:=c.person_id;before_data:=to_jsonb(c);
   if (req#>>'{correction,occurred_at}')::timestamptz>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
   if amount<=0 then perform private.fail('VALIDATION_FAILED');end if;
   current_net:=private.p03_cash_net(org,c.id);
   if direction='decrease' and amount>current_net then perform private.fail('VALIDATION_FAILED');end if;
   effects:=jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','cash_movements','id',c.id),'action','adjust','amount_minor',amount::text,'currency',c.currency,'reason',reason||'; linked '||direction||'; debt allocation and credit correction; no automatic reservation cancellation'));$before$,
$after$   action_name:=req->>'action';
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
    if amount<=0 or (req#>>'{correction,occurred_at}')::timestamptz>clock_timestamp()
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
     or (req->>'occurred_at')::timestamptz>clock_timestamp()
     or (action_name='change_method' and (req->'payment' is null or not private.collection_payment_valid(req->'payment')))
     then perform private.fail('VALIDATION_FAILED');end if;
    req:=req||jsonb_build_object('correction',jsonb_build_object(
     'direction',direction,'amount_minor',amount::text,'currency',c.currency,'occurred_at',req->'occurred_at'));
   end if;$after$);
 src:=pg_temp.replace_collection_source(src,fn,
$before$  if not is_refund then quote:=private.p03_collection_effects(org,center,account,req,pid);effects:=quote->'effects';end if;$before$,
$after$  if not is_refund then
   if action_name is null or (action_name='cancel' and amount>0) then
    quote:=private.p03_collection_effects(org,center,account,req,pid);
   end if;
   if action_name is not null then
    quote:=private.collection_action_impact(c,req,posted_payment,current_net,quote,pid);
   end if;
   effects:=quote->'effects';
  end if;$after$);
 src:=pg_temp.replace_collection_source(src,fn,
$before$  if is_preview then
   if aux->>'token' is null then$before$,
$after$  if action_name is not null then
   dep:=jsonb_set(dep,'{policy_hashes}',dep->'policy_hashes'||jsonb_build_array(md5(jsonb_build_object(
    'chain_count',chain_count,'details',quote->'collection_action','effects',effects,
    'blockers',(select coalesce(jsonb_agg(b->'code' order by b->>'code'),'[]') from jsonb_array_elements(quote->'blockers') b)
   )::text)));
  end if;
  if is_preview then
   if aux->>'token' is null then$after$);
 src:=pg_temp.replace_collection_source(src,fn,
$before$   insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state)$before$,
$after$   if action_name is not null then data:=data||jsonb_build_object('collection_action',quote->'collection_action'); end if;
   insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state)$after$);
 src:=pg_temp.replace_collection_source(src,fn,
$before$  if dep<>pv.dependencies then perform private.fail('PREVIEW_STALE');end if;
  if is_refund then$before$,
$after$  if dep<>pv.dependencies then perform private.fail('PREVIEW_STALE');end if;
  if action_name is not null and jsonb_array_length(quote->'blockers')>0 then
   perform private.fail(quote#>>'{blockers,0,code}');
  end if;
  if is_refund then$after$);
 src:=pg_temp.replace_collection_source(src,fn,
$before$  else
   insert into core.cash_movements(id,org_id,center_id,person_id,kind,amount_minor,currency,occurred_at,previous_id,reason,operation_id)
    values(pid,org,center,target,case when direction='increase' then 'correction_in' else 'correction_out' end,amount,c.currency,(req#>>'{correction,occurred_at}')::timestamptz,c.id,reason,operation);$before$,
$after$  elsif action_name='change_method' then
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
    values(pid,org,center,target,case when direction='increase' then 'correction_in' else 'correction_out' end,amount,c.currency,(req#>>'{correction,occurred_at}')::timestamptz,c.id,reason,operation,posted_payment);$after$);
 src:=pg_temp.replace_collection_source(src,fn,
$before$ return jsonb_build_object('data',data,'primary_id',case when is_refund then s.id else pid end,$before$,
$after$ if action_name is not null then
  data:=jsonb_set(data,'{related}',jsonb_build_array(jsonb_build_object('type','cash_movements','id',c.id))
   ||case when paired_id is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('type','cash_movements','id',paired_id)) end);
 end if;
 return jsonb_build_object('data',data,'primary_id',case when is_refund then s.id else pid end,$after$);
 execute src;

 fn:='private.p03_collection_effects(uuid,uuid,uuid,jsonb,uuid)';
 src:=pg_get_functiondef(fn);
 src:=pg_temp.replace_collection_source(src,fn,
  $before$'action','adjust','amount_minor',amount::text$before$,
  $after$'action',case when req->>'action'='cancel' then 'reverse' else 'adjust' end,'amount_minor',amount::text$after$);
 execute pg_temp.replace_collection_source(src,fn,
$before$  if credit_delta>private.student_credit_available(org,center,c.person_id,c.currency) then blockers:=jsonb_build_array(jsonb_build_object('code','INSUFFICIENT_STUDENT_CREDIT','retryable',false,'trace_id',trace));end if;$before$,
$after$  if credit_delta>private.student_credit_available(org,center,c.person_id,c.currency) then
   blockers:=jsonb_build_array(jsonb_build_object('code','INSUFFICIENT_STUDENT_CREDIT','retryable',false,'trace_id',trace));
  elsif req->>'action'='cancel' and remaining<>0 then
   blockers:=jsonb_build_array(jsonb_build_object('code','INTEGRITY_VIOLATION','retryable',false,'trace_id',trace));
  end if;$after$);

 fn:='private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)';
 src:=pg_get_functiondef(fn);
 execute pg_temp.replace_collection_source(src,fn,
$before$  if private.student_credit_available(org,center,target,r->>'currency')<amount then perform private.fail('INSUFFICIENT_STUDENT_CREDIT');end if;$before$,
$after$  perform private.lock_finance_credit(org,center,target,r->>'currency');
  if private.student_credit_available(org,center,target,r->>'currency')<amount then perform private.fail('INSUFFICIENT_STUDENT_CREDIT');end if;$after$);
end
$patch$;

do $reads$
declare
 fn regprocedure:='private.finance_directory(jsonb,uuid,uuid,uuid,uuid)';
 src text:=pg_get_functiondef(fn);
begin
 src:=pg_temp.replace_collection_source(src,fn,
  'coalesce(c.payment,p.payment)->>''method''',
  '(case when c.payment_reclassified then c.payment else coalesce(c.payment,p.payment) end)->>''method''');
 src:=pg_temp.replace_collection_source(src,fn,
  '(r->>''kind'' is null or x.kind=r->>''kind'')',
  '(r->>''kind'' is null or x.kind=r->>''kind'' or (r->>''kind''=''refund_and_correction'' and x.kind in (''refund'',''correction_in'',''correction_out'')))');
 src:=pg_temp.replace_collection_source(src,fn,
$before$private.finance_directory_view(x.item,case when x.allowed then p.display_name end)
   order by$before$,
$after$private.finance_directory_view(x.item,case when x.allowed then p.display_name end)
   ||case when c.previous_id is not null then jsonb_build_object('collection_id',c.previous_id) else '{}'::jsonb end
   order by$after$);
 execute pg_temp.replace_collection_source(src,fn,
$before$   from selected x join core.people p on p.org_id=org and p.id=(x.item).person_id),$before$,
$after$   from selected x join core.people p on p.org_id=org and p.id=(x.item).person_id
   left join core.cash_movements c on (x.item).kind in ('correction_in','correction_out')
    and (c.org_id,c.center_id,c.id)=(org,center,(x.item).id)),$after$);

 fn:='private.p03_finance_read(jsonb,uuid,uuid,uuid,uuid)';
 src:=pg_get_functiondef(fn);
 execute pg_temp.replace_collection_source(src,fn,
$before$'payment',c.payment,'_at',c.created_at) data from core.cash_movements c$before$,
$after$'payment',c.payment,'_at',c.created_at)
   ||case when c.kind='collection' then jsonb_build_object('current_payment',private.collection_current_payment(c,asof)) else '{}'::jsonb end
   data from core.cash_movements c$after$);
end
$reads$;

revoke all on function private.collection_current_payment(core.cash_movements,timestamptz),
 private.lock_finance_credit(uuid,uuid,uuid,text),
 private.collection_action_impact(core.cash_movements,jsonb,jsonb,bigint,jsonb,uuid) from public,anon,authenticated;
grant execute on function private.collection_current_payment(core.cash_movements,timestamptz),
 private.lock_finance_credit(uuid,uuid,uuid,text),
 private.collection_action_impact(core.cash_movements,jsonb,jsonb,bigint,jsonb,uuid) to service_role;

commit;
