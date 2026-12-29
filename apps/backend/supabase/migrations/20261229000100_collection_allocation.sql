begin;

-- Current collection rule. Copy this file into the next *_collection_allocation.sql migration.
create or replace function private.record_collection(
 request jsonb, org uuid, center uuid, cash_id uuid, receipt_id uuid, ids uuid[], next_id integer
) returns void language plpgsql security invoker set search_path='' as $$
declare
 payer uuid := (request->>'person_id')::uuid;
 payer_root uuid;
 payer_members uuid[];
 payment_currency text := request->>'currency';
 remaining bigint := (request->>'amount_minor')::bigint;
 requested_debts uuid[];
 ordered_debts uuid[] := '{}';
 payment_order refcursor;
 debt core.debts;
 debt_id_to_pay uuid;
 allocated bigint;
begin
 if not exists(select 1 from core.people p where p.org_id=org and p.id=payer) then
  perform private.fail('NOT_FOUND');
 end if;
 payer_root := private.p07_person_root(org,payer);
 -- Aliases pay the same account. Serialize before discovering debts, even for surplus-only payments.
 perform pg_advisory_xact_lock(hashtextextended('collection.'||org||'.'||center||'.'||payer_root||'.'||payment_currency,0));
 payer_members := private.p07_person_members(org,payer_root);

 if request->>'debt_ids' is not null then
  requested_debts := array(select x::uuid from jsonb_array_elements_text(request->'debt_ids') x);
  if cardinality(requested_debts) <> (select count(distinct x) from unnest(requested_debts) x) then
   perform private.fail('VALIDATION_FAILED');
  end if;
  for debt in
   select d.* from core.debts d where d.org_id=org and d.center_id=center
    and d.id=any(requested_debts) and d.person_id=any(payer_members)
   order by d.due_at,d.created_at,d.id for update
  loop
   if debt.currency<>payment_currency then perform private.fail('CURRENCY_MISMATCH');end if;
   if exists(select 1 from core.event_payment_preparations p where p.org_id=org and p.debt_id=debt.id and p.state='withdrawn') then
    perform private.fail('INVALID_STATE_TRANSITION');
   end if;
   ordered_debts := array_append(ordered_debts,debt.id);
  end loop;
  if cardinality(ordered_debts)<>cardinality(requested_debts) then perform private.fail('NOT_FOUND');end if;
  open payment_order for select unnest(ordered_debts);
 else
  open payment_order for
   select d.id from core.debts d where d.org_id=org and d.center_id=center and d.currency=payment_currency
    and d.person_id=any(payer_members)
   order by d.due_at,d.created_at,d.id for update;
 end if;

 if not private.collection_payment_valid(request->'payment') then perform private.fail('VALIDATION_FAILED');end if;
 -- Five minutes absorbs a client clock that runs ahead.
 if (request->>'occurred_at')::timestamptz>clock_timestamp()+interval '5 minutes' then perform private.fail('VALIDATION_FAILED');end if;
 insert into core.cash_movements(id,org_id,center_id,person_id,kind,amount_minor,currency,occurred_at,reason,operation_id,payment)
 values(cash_id,org,center,payer,'collection',remaining,payment_currency,(request->>'occurred_at')::timestamptz,request->>'note',receipt_id,request->'payment');
 loop
  fetch payment_order into debt_id_to_pay;
  exit when not found;
  allocated := least(remaining,private.debt_remaining(org,debt_id_to_pay));
  if allocated<=0 then continue;end if;
  insert into core.debt_allocations(id,org_id,center_id,debt_id,cash_movement_id,amount_minor)
  values(private.new_id(ids,next_id),org,center,debt_id_to_pay,cash_id,allocated);
  next_id := next_id+1;
  remaining := remaining-allocated;
  update core.debts set state=case when private.debt_remaining(org,debt_id_to_pay)=0 then 'settled' else 'open' end,
   version=version+1 where id=debt_id_to_pay;
  exit when remaining=0;
 end loop;
 close payment_order;
 if remaining>0 then
  insert into core.student_credit_movements(id,org_id,center_id,person_id,kind,amount_minor,currency,source_cash_id)
  values(private.new_id(ids,next_id),org,center,payer,'surplus_add',remaining,payment_currency,cash_id);
 end if;
end$$;

revoke all on function private.record_collection(jsonb,uuid,uuid,uuid,uuid,uuid[],integer) from public,anon,authenticated;
grant execute on function private.record_collection(jsonb,uuid,uuid,uuid,uuid,uuid[],integer) to service_role;
commit;
