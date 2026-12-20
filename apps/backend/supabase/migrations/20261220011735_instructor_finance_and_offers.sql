begin;
-- Keep all edits to already deployed functions conditional on the reviewed source.
create function pg_temp.edit(fn regprocedure, prior text, replacement text)
returns void language plpgsql set search_path='' as $$
declare src text:=pg_get_functiondef(fn);
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %: %',fn,left(prior,70);end if;
 execute replace(src,prior,replacement);
end$$;

-- A full ordinary decrease or a method transfer is not a cancellation.
create table private.collection_cancellations (
 org_id uuid not null,center_id uuid not null,collection_id uuid not null,reversal_id uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key(org_id,center_id,collection_id),
 foreign key(org_id,center_id,collection_id) references core.cash_movements(org_id,center_id,id),
 foreign key(org_id,center_id,reversal_id) references core.cash_movements(org_id,center_id,id)
);
create index collection_cancellation_reversal on private.collection_cancellations(org_id,center_id,reversal_id);
alter table private.collection_cancellations enable row level security;
revoke all on private.collection_cancellations from public,anon,authenticated;
grant select,insert on private.collection_cancellations to service_role;
insert into private.collection_cancellations
 select c.org_id,c.center_id,c.previous_id,c.id,c.created_at
 from core.cash_movements c join core.audit_events a on a.org_id=c.org_id and a.operation_id=c.operation_id
 where c.kind='correction_out' and a.action='collection_correct_apply_v1' and a.diff#>>'{request,action}'='cancel'
 and private.p03_cash_net(c.org_id,c.previous_id)=0;

do $$
declare fn regprocedure:='private.p03_finance(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)';
begin
 perform pg_temp.edit(fn,'   action_name:=req->>''action'';', $new$   action_name:=req->>'action';
   if action_name is null and exists(select 1 from private.collection_cancellations z
     where (z.org_id,z.center_id,z.collection_id)=(org,center,c.id)) then perform private.fail('INVALID_STATE_TRANSITION');end if;$new$);
 perform pg_temp.edit(fn,' if is_refund then ver:=s.version;end if;', $new$ if action_name='cancel' then
  insert into private.collection_cancellations(org_id,center_id,collection_id,reversal_id) values(org,center,c.id,pid);
 end if;
 if is_refund then ver:=s.version;end if;$new$);
 perform pg_temp.edit('private.finance_directory(jsonb,uuid,uuid,uuid,uuid)',
 $old$||case when c.previous_id is not null then jsonb_build_object('collection_id',c.previous_id)$old$,
 $new$||case when (x.item).kind='collection' then jsonb_build_object('cancelled',exists(
     select 1 from private.collection_cancellations z where (z.org_id,z.center_id,z.collection_id)=(org,center,(x.item).id)))
    when c.previous_id is not null then jsonb_build_object('collection_id',c.previous_id)$new$);
 -- Accept the original legacy projection and the new projection. The
 -- versioned cursor already binds all movements, including the reversal.
 perform pg_temp.edit('private.finance_directory(jsonb,uuid,uuid,uuid,uuid)',
 $old$   (select md5(coalesce(jsonb_agg(private.finance_directory_view(x.item,case when x.allowed then p.display_name end)
    order by (x.item).created_at,(x.item).id,(x.item).currency,(x.item).kind),'[]')::text)
    from listed x join core.people p on p.org_id=org and p.id=(x.item).person_id)$old$,
 $new$   (select case when bounds.fingerprint=md5(jsonb_agg(item order by pos)::text) then bounds.fingerprint
     else md5(coalesce(jsonb_agg(item||extra order by pos),'[]')::text) end
    from (select private.finance_directory_view(x.item,case when x.allowed then p.display_name end) item,
     row_number() over(order by (x.item).created_at,(x.item).id,(x.item).currency,(x.item).kind) pos,
     case when (x.item).kind='collection' then jsonb_build_object('cancelled',exists(
      select from private.collection_cancellations z where (z.org_id,z.center_id,z.collection_id)=(org,center,(x.item).id)))
      when c.previous_id is not null then jsonb_build_object('collection_id',c.previous_id) else '{}'::jsonb end extra
     from listed x join core.people p on p.org_id=org and p.id=(x.item).person_id
     left join core.cash_movements c on (x.item).kind in ('correction_in','correction_out')
      and (c.org_id,c.center_id,c.id)=(org,center,(x.item).id)) legacy_rows)$new$);
 perform pg_temp.edit('private.p03_finance_read(jsonb,uuid,uuid,uuid,uuid)',
 $old$'current_payment',private.collection_current_payment(c,asof)$old$,
 $new$'current_payment',private.collection_current_payment(c,asof),'cancelled',exists(
    select 1 from private.collection_cancellations z where (z.org_id,z.center_id,z.collection_id)=(org,c.center_id,c.id) and z.created_at<=asof)$new$);
end$$;

-- Store the real calculation with the earning revision. Do not reconstruct old rows
-- using mutable attendance or today's agreement.
select pg_temp.edit('private.pay_terms_validate(uuid,jsonb)',
 $old$ perform private.pay_components_validate(terms->'components');$old$,
 $new$ perform private.pay_components_validate(terms->'components');
 if (terms->>'minimum_minor')::numeric>9223372036854775807
  or ((terms->>'minimum_minor')::numeric>0 and not exists (
   select from jsonb_array_elements(terms->'components') c where c->>'kind' in ('per_person','percentage')
   union all select from jsonb_array_elements(terms->'package_overrides') o where jsonb_array_length(o->'components')>0
  )) then perform private.fail('VALIDATION_FAILED');end if;$new$);
create or replace function private.agreement_pay_terms_schema() returns jsonb language sql immutable security invoker set search_path='' as $schema$select '{"type":"object","properties":{"minimum_minor":{"type":"string","pattern":"^(0|[1-9][0-9]{0,18})$","x-validation":"int(value)<=9223372036854775807"},"model":{"type":"string","enum":["percentage","session_fixed","per_person","fixed_plus_person","explicit_mixed"]},"currency":{"type":"string","pattern":"^[A-Z]{3}$","x-validation":"currency exponent from versioned server allowlist; unsupported rejected"},"components":{"type":"array","items":{"type":"object","properties":{"kind":{"enum":["percentage","session_fixed","per_person"],"type":"string"},"rate_bps":{"anyOf":[{"type":"integer","minimum":0,"maximum":10000},{"type":"null"}]},"amount_minor":{"anyOf":[{"type":"string","pattern":"^(0|[1-9][0-9]{0,18})$","x-validation":"int(value)<=9223372036854775807"},{"type":"null"}]},"entitlement_kind":{"anyOf":[{"type":"string","enum":["credits","timed"]},{"type":"null"}]},"basis":{"anyOf":[{"type":"object","properties":{"mode":{"type":"string","enum":["sale_unit","fixed_unit"]},"unit_minor":{"anyOf":[{"type":"string","pattern":"^(0|[1-9][0-9]{0,18})$","x-validation":"int(value)<=9223372036854775807"},{"type":"null"}]}},"required":["mode"],"additionalProperties":false,"x-invariant":"fixed_unit needs unit_minor; timed percentage explicit fixed-unit agreement; source-less negative uses reservation valuation snapshot"},{"type":"null"}]}},"required":["kind"],"additionalProperties":false,"x-invariant":"percentage rate_bps+basis; fixed/person amount_minor. trial and blocked excluded from percentage/person, session_fixed only occurred session"},"minItems":1},"room_fee":{"type":"object","properties":{"kind":{"enum":["free","fixed","percentage"],"type":"string"},"amount_minor":{"anyOf":[{"type":"string","pattern":"^(0|[1-9][0-9]{0,18})$","x-validation":"int(value)<=9223372036854775807"},{"type":"null"}]},"rate_bps":{"anyOf":[{"type":"integer","minimum":0,"maximum":10000},{"type":"null"}]},"basis":{"anyOf":[{"type":"object","properties":{"mode":{"type":"string","enum":["sale_unit","fixed_unit"]},"unit_minor":{"anyOf":[{"type":"string","pattern":"^(0|[1-9][0-9]{0,18})$","x-validation":"int(value)<=9223372036854775807"},{"type":"null"}]}},"required":["mode"],"additionalProperties":false,"x-invariant":"fixed_unit needs unit_minor; timed percentage explicit fixed-unit agreement; source-less negative uses reservation valuation snapshot"},{"type":"null"}]},"order":{"enum":["before_instructor_share","after_instructor_share"],"type":"string"}},"required":["kind","order"],"additionalProperties":false},"package_overrides":{"type":"array","items":{"type":"object","properties":{"product_id":{"$ref":"#/$defs/FtkUuid"},"components":{"type":"array","items":{"type":"object","properties":{"kind":{"enum":["percentage","session_fixed","per_person"],"type":"string"},"rate_bps":{"anyOf":[{"type":"integer","minimum":0,"maximum":10000},{"type":"null"}]},"amount_minor":{"anyOf":[{"type":"string","pattern":"^(0|[1-9][0-9]{0,18})$","x-validation":"int(value)<=9223372036854775807"},{"type":"null"}]},"entitlement_kind":{"anyOf":[{"type":"string","enum":["credits","timed"]},{"type":"null"}]},"basis":{"anyOf":[{"type":"object","properties":{"mode":{"type":"string","enum":["sale_unit","fixed_unit"]},"unit_minor":{"anyOf":[{"type":"string","pattern":"^(0|[1-9][0-9]{0,18})$","x-validation":"int(value)<=9223372036854775807"},{"type":"null"}]}},"required":["mode"],"additionalProperties":false,"x-invariant":"fixed_unit needs unit_minor; timed percentage explicit fixed-unit agreement; source-less negative uses reservation valuation snapshot"},{"type":"null"}]}},"required":["kind"],"additionalProperties":false,"x-invariant":"percentage rate_bps+basis; fixed/person amount_minor. trial and blocked excluded from percentage/person, session_fixed only occurred session"},"minItems":1}},"required":["product_id","components"],"additionalProperties":false},"minItems":0,"uniqueItems":true}},"required":["model","currency","components","room_fee"],"additionalProperties":false,"x-invariant":"DS-03: explicit model/components/currency; package identity override replaces general variable components, never adds them; one session_fixed component per performed session/person, not per package or attendee; no implicit fee or valuation; actual sale price or frozen negative basis; immutable published version."}'::jsonb$schema$;
-- The preview and the closing writer share one calculator.

CREATE OR REPLACE FUNCTION private.lesson_finance_calculation(org uuid, snapshot jsonb, corrections jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare gross numeric; floor_minor numeric:=coalesce((snapshot#>>'{terms,minimum_minor}')::numeric,0);
 p jsonb;c jsonb;terms jsonb:=snapshot->'terms';parts jsonb;override_terms jsonb;fixed numeric:=0;variable numeric:=0;base numeric;amount numeric;room numeric:=0;pool numeric:=0;total numeric;occurred boolean;currency text:=terms->>'currency';n bigint:=0;entry core.attendance_entries;new_result text;charge bool;percent_total numeric:=0;participant_pool numeric;sale_pool numeric:=0;units bigint:=0;
begin
 occurred:=coalesce((snapshot->>'performed')::bool,false);
 if not coalesce((snapshot->>'performed')::bool,false) or not occurred then return jsonb_build_object('total_minor','0');end if;
 for c in select x from jsonb_array_elements(terms->'components') x where x->>'kind'='session_fixed' loop fixed:=fixed+(c->>'amount_minor')::numeric;end loop;
 for p in select x from jsonb_array_elements(snapshot->'participants') x loop
  select * into entry from core.attendance_entries a where a.org_id=org and a.reservation_id=(p->>'reservation_id')::uuid;
  select z->>'result' into new_result from jsonb_array_elements(corrections) z where z->>'reservation_id'=p->>'reservation_id';
  new_result:=coalesce(new_result,entry.result);
  charge:=private.lesson_consumes(org,entry.reservation_id,new_result,entry.policy_snapshot);
  if (p->>'trial')::bool or new_result='blocked' or not charge then continue;end if;
  n:=n+1;units:=units+(p->>'quantity')::bigint;participant_pool:=null;
  select x->'components' into override_terms from jsonb_array_elements(coalesce(terms->'package_overrides','[]')) x where x->>'product_id'=p->>'product_id';
  parts:=coalesce(override_terms,terms->'components');
  if not exists(select 1 from jsonb_array_elements(parts) z where z->>'kind'<>'session_fixed' and (z->>'entitlement_kind' is null or z->>'entitlement_kind'=p->>'kind'))
   and not exists(select 1 from jsonb_array_elements(terms->'components') z where z->>'kind'='session_fixed') then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  for c in select x from jsonb_array_elements(parts) x where x->>'kind'<>'session_fixed' and (x->>'entitlement_kind' is null or x->>'entitlement_kind'=p->>'kind') loop
   if c->>'kind'='per_person' then variable:=variable+(c->>'amount_minor')::numeric;
   else
    if (p->>'negative')::bool then base:=(p->>'unit_minor')::numeric;
    elsif c#>>'{basis,mode}'='fixed_unit' then base:=(c#>>'{basis,unit_minor}')::numeric;
    else base:=(p->>'unit_minor')::numeric;end if;
    if base is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
    if ((p->>'negative')::bool or c#>>'{basis,mode}'='sale_unit') and p->>'currency' is distinct from currency then perform private.fail('CURRENCY_MISMATCH');end if;
    amount:=base*(p->>'quantity')::numeric*(c->>'rate_bps')::numeric/10000;variable:=variable+amount;percent_total:=percent_total+amount;participant_pool:=base;
   end if;
  end loop;
  if terms#>>'{room_fee,kind}'='percentage' and terms#>>'{room_fee,basis,mode}'='sale_unit' then
   if p->>'unit_minor' is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
   if p->>'currency' is distinct from currency then perform private.fail('CURRENCY_MISMATCH');end if;
  end if;
  if participant_pool is null and p->>'unit_minor' is not null and terms#>>'{room_fee,kind}'<>'free' and terms#>>'{room_fee,order}'='before_instructor_share' and p->>'currency' is distinct from currency then perform private.fail('CURRENCY_MISMATCH');end if;
  sale_pool:=sale_pool+coalesce((p->>'unit_minor')::numeric,0)*(p->>'quantity')::numeric;
  pool:=pool+coalesce(participant_pool,(p->>'unit_minor')::numeric,0)*(p->>'quantity')::numeric;
 end loop;
 if terms#>>'{room_fee,kind}'='fixed' then room:=(terms#>>'{room_fee,amount_minor}')::numeric;
 elsif terms#>>'{room_fee,kind}'='percentage' then
  if terms#>>'{room_fee,basis,mode}'='fixed_unit' then base:=(terms#>>'{room_fee,basis,unit_minor}')::numeric*units;else base:=sale_pool;end if;
  room:=base*(terms#>>'{room_fee,rate_bps}')::numeric/10000;
 end if;
 gross:=variable;
 if room>0 and terms#>>'{room_fee,order}'='before_instructor_share' then
  if pool<=0 and percent_total<>0 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  variable:=variable-case when pool>0 then room*percent_total/pool else 0 end;
 elsif room>0 then variable:=variable-room;end if;
 total:=fixed+variable;
 if floor_minor>0 then total:=greatest(total,floor_minor);end if;
 if total<0 or total>9223372036854775807 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 return jsonb_build_object('fixed_minor',fixed::text,'person_minor',round(gross-percent_total)::text,
  'percentage_minor',round(percent_total)::text,'room_deduction_minor',(round(gross)-round(variable))::text,
  'minimum_minor',floor_minor::text,'top_up_minor',(round(total)-round(fixed+variable))::text,
  'total_minor',round(total)::text);
end$function$
;

create or replace function private.lesson_finance_amount(org uuid,snapshot jsonb,corrections jsonb default '[]')
returns bigint language sql stable security invoker set search_path='' as $$
 select (private.lesson_finance_calculation(org,snapshot,corrections)->>'total_minor')::bigint
$$;
do $$
declare fn regprocedure:='private.lesson_finance_write(uuid,uuid,uuid,jsonb,uuid,uuid[],integer)';
begin
 perform pg_temp.edit(fn,'declare d jsonb;amount bigint;', 'declare calc jsonb;d jsonb;amount bigint;');
 perform pg_temp.edit(fn,'amount:=private.lesson_finance_amount(org,d);',
  $new$calc:=private.lesson_finance_calculation(org,d);amount:=(calc->>'total_minor')::bigint;$new$);
 perform pg_temp.edit(fn,$old$'agreement_id',d->'agreement_id')$old$,
  $new$'agreement_id',d->'agreement_id','calculation',calc)$new$);
end$$;

alter table core.instructor_payments add column if not exists note text check(length(note)<=1000);
-- Unallocated money belongs to the payment chain. Spending it only appends
-- an allocation, never a second cash payment.
create function private.payment_advance(o uuid,root_id uuid)
returns bigint language sql stable security invoker set search_path='' as $$
 select private.p03_payment_net(o,root_id)-coalesce(sum(a.amount_minor),0)
 from core.instructor_payments p join core.earning_allocations a on a.org_id=o and a.payment_id=p.id
 where p.org_id=o and (p.id=root_id or p.previous_id=root_id)
$$;
create function private.instructor_balance_lock(o uuid,c uuid,who uuid,cur text)
returns void language sql volatile security invoker set search_path='' as $$
 select pg_advisory_xact_lock(hashtextextended('instructor.'||o||'.'||c||'.'||private.p07_person_root(o,who)||'.'||cur,0))
$$;
create function private.apply_instructor_advance() returns trigger language plpgsql security invoker set search_path='' as $$
declare root_id uuid; due numeric; credit bigint; src record; amount bigint;
begin
 perform private.instructor_balance_lock(new.org_id,new.center_id,new.person_id,new.currency);
 root_id:=private.p03_earning_root(new.org_id,new.id);
 select private.p03_earning_net(new.org_id,root_id)-coalesce(sum(a.amount_minor),0) into due
 from core.earning_allocations a where a.org_id=new.org_id and a.earning_id=root_id;
 if due<=0 then return new;end if;
 for src in select p.id from core.instructor_payments p
  where p.org_id=new.org_id and p.center_id=new.center_id and p.person_id=any(private.p07_person_members(new.org_id,new.person_id))
   and p.currency=new.currency and p.previous_id is null order by p.created_at,p.id
 loop
  credit:=private.payment_advance(new.org_id,src.id);
  if credit<=0 then continue;end if;
  amount:=least(credit,due);
  insert into core.earning_allocations(id,org_id,center_id,payment_id,earning_id,amount_minor)
   values((private.ops_uuid_bank(1))[1],new.org_id,new.center_id,src.id,root_id,amount);
  due:=due-amount;
  exit when due=0;
 end loop;
 return new;
end$$;
create trigger settle_instructor_advance after insert on core.earnings
 for each row execute function private.apply_instructor_advance();

do $$
declare fn regprocedure:='private.p03_finance(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)';
begin
 perform pg_temp.edit(fn,'declare action_name text;', 'declare unspent bigint:=0;action_name text;');
 perform pg_temp.edit(fn,$old$or jsonb_array_length(r->'earning_ids')=0$old$,
  $new$or (jsonb_array_length(r->'earning_ids')=0 and coalesce((r->>'advance_minor')::numeric,0)=0)$new$);
 perform pg_temp.edit(fn,$old$  if direction<>'decrease' then
   earned_ids:=$old$, $new$  perform private.instructor_balance_lock(org,center,target,coalesce(r->>'currency',p.currency));
  if root is not null then unspent:=private.payment_advance(org,root);end if;
  if (r->>'advance_minor')::numeric>0 and not private.starter_instructor_active(org,center,target) then perform private.fail('NOT_FOUND');end if;
  if direction<>'decrease' then
   earned_ids:=$new$);
 perform pg_temp.edit(fn,'direction,operation_id,payment_details)', 'direction,operation_id,payment_details,note)');
 perform pg_temp.edit(fn,$old$coalesce(r->'payment',p.payment_details));$old$,
 $new$coalesce(r->'payment',p.payment_details),case when root is null then nullif(btrim(r->>'note'),'') end);$new$);
 perform pg_temp.edit(fn,$old$  if direction='decrease' then
   for a in select x.earning_id$old$,
 $new$  if direction='decrease' then
   remaining:=greatest(0,remaining-unspent);
   for a in select x.earning_id$new$);
 perform pg_temp.edit(fn,$old$  if remaining<>0 then perform private.fail('VALIDATION_FAILED');end if;
  if root is not null then ver:=ver+1;end if;$old$,
 $new$  -- Require confirmation of the exact excess, even under racing writes.
  if remaining<>coalesce((r->>'advance_minor')::numeric,0) or (direction='decrease' and remaining<>0) then
   perform private.fail('VALIDATION_FAILED');
  end if;
  if root is not null then ver:=ver+1;end if;$new$);
end$$;


-- Totals are live advances in the same currency, independently of the earnings period.
create function private.instructor_advances(o uuid,c uuid,people uuid[])
returns table(currency text,advance numeric) language sql stable security invoker set search_path='' as $$
 select p.currency,sum(private.payment_advance(o,p.id)) from core.instructor_payments p
 where p.org_id=o and p.center_id=c and p.previous_id is null and (people is null or p.person_id=any(people))
 group by p.currency having sum(private.payment_advance(o,p.id))>0
$$;
create function private.instructor_payment_links(o uuid,c uuid,root_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 with linked as (
  select a.earning_id,sum(a.amount_minor) allocated
  from core.instructor_payments p join core.earning_allocations a on a.org_id=o and a.center_id=c and a.payment_id=p.id
  where p.org_id=o and p.center_id=c and (p.id=root_id or p.previous_id=root_id)
  group by a.earning_id
 )
 select coalesce(jsonb_agg(jsonb_build_object('earning_id',l.earning_id,'allocated_minor',l.allocated::text,
  'remaining_minor',greatest(0,private.p03_earning_net(o,l.earning_id)-(select sum(a.amount_minor)
    from core.earning_allocations a where a.org_id=o and a.center_id=c and a.earning_id=l.earning_id))::text)
  order by e.created_at,e.id),'[]')
 from linked l join core.earnings e on e.org_id=o and e.center_id=c and e.id=l.earning_id
$$;
do $$
declare fn regprocedure:='private.instructor_finance_directory(jsonb,uuid,uuid,uuid,uuid)';
 self_fn regprocedure:='private.instructor_self_account(jsonb,uuid,uuid,uuid,uuid)';
begin
 perform pg_temp.edit(fn,'ag.version agreement_version) item',
  'ag.version agreement_version,private.instructor_earning_session_context(e::core.earnings) session_context) item');
 perform pg_temp.edit(fn,'p.payment_details payment,p.reason) item',
 $new$p.payment_details payment,p.reason,p.note,
   private.p03_payment_net(p_org,coalesce(p.previous_id,p.id))::text net_minor,
   private.payment_advance(p_org,coalesce(p.previous_id,p.id))::text advance_minor,
   private.instructor_payment_links(p_org,p_center,coalesce(p.previous_id,p.id)) allocations) item$new$);
 perform pg_temp.edit(fn,'end,stamp)
 into data from size;', $new$end,stamp)||jsonb_build_object('total_count',size.n)
 into data from size;$new$);
 perform pg_temp.edit(self_fn,$old$'method',p.payment_details->>'method','_at'$old$,
 $new$'method',p.payment_details->>'method','net_minor',private.p03_payment_net(org,coalesce(p.previous_id,p.id))::text,
    'advance_minor',private.payment_advance(org,coalesce(p.previous_id,p.id))::text,'_at'$new$);
 fn:='private.instructor_finance_totals(jsonb,uuid,uuid)';
 perform pg_temp.edit(fn,'currencies as(select currency from earned',
 'advances as(select * from private.instructor_advances(p_org,p_center,(select members from family))),
 currencies as(select currency from advances union select currency from earned');
 perform pg_temp.edit(self_fn,'currencies as (select currency from earned',
 'advances as(select * from private.instructor_advances(org,center,members)),
 currencies as (select currency from advances union select currency from earned');
 foreach fn in array array[fn,self_fn] loop
  perform pg_temp.edit(fn,'left join balances b using(currency)','left join balances b using(currency) left join advances av using(currency)');
  perform pg_temp.edit(fn,$old$'overpaid_minor',coalesce(b.overpaid,0)::text$old$,
   $new$'overpaid_minor',coalesce(b.overpaid,0)::text,'advance_minor',coalesce(av.advance,0)::text$new$);
 end loop;
end$$;


-- A lesson offer captures a concrete, finite set of occurrences. No role,
-- participant visibility, instructor booking or earning is granted by sending it.
create table private.instructor_offers(
 id uuid primary key,org_id uuid not null,center_id uuid not null,person_id uuid not null,
 discipline_id uuid not null,format text not null,terms jsonb not null,
 sessions jsonb not null check(jsonb_array_length(sessions)>0),
 replaces_person_id uuid,agreement_id uuid,
 state text not null default 'pending' check(state in ('pending','accepted','declined','superseded')),
 version bigint not null default 1,created_at timestamptz not null default clock_timestamp(),
 decided_at timestamptz,decided_by uuid references core.accounts(id),
 foreign key(org_id,center_id) references core.centers(org_id,id),
 foreign key(org_id,person_id) references core.people(org_id,id),
 foreign key(org_id,center_id,agreement_id) references core.instructor_agreements(org_id,center_id,id)
);
alter table private.instructor_offers enable row level security;
revoke all on private.instructor_offers from public,anon,authenticated;
grant select,insert,update on private.instructor_offers to service_role;
create index instructor_offer_scope on private.instructor_offers(org_id,center_id,person_id,state,created_at,id);
create index instructor_offer_sessions on private.instructor_offers using gin(sessions jsonb_path_ops);
create index instructor_offer_agreement on private.instructor_offers(org_id,center_id,agreement_id);
create index instructor_offer_account on private.instructor_offers(decided_by);
create index instructor_offer_person on private.instructor_offers(org_id,person_id);
alter table core.session_assignments add column if not exists offer_id uuid references private.instructor_offers(id);
create index session_assignment_offer on core.session_assignments(offer_id);
alter table core.instructor_agreements add column if not exists session_only boolean not null default false;

-- Session-specific agreements are never selected as a default or as a predecessor.
select pg_temp.edit('private.agreement_at(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz)',
 $old$and a.state='active'$old$, $new$and not a.session_only and a.state='active'$new$);
do $$
declare fn regprocedure:='private.earnings_management(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[])';src text;
begin
 perform pg_temp.edit(fn,'if prior.id is null or prior.person_id','if prior.id is null or prior.session_only or prior.person_id');
 perform pg_temp.edit(fn,$old$and x.format=r->>'format' and x.state='active'$old$,
  $new$and x.format=r->>'format' and not x.session_only and x.state='active'$new$);
 -- A new default must not rewrite a previously accepted assignment.
 src:=pg_get_functiondef(fn);
 perform pg_temp.edit(fn,substring(src from '  update core.session_assignments x set agreement_id=primary_id.*?x.agreement_id=primary_id\);'),
 '  -- Existing assignments remain pinned until a replacement offer is accepted.');
end$$;

create function private.offer_occurrence(s core.sessions) returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('session_id',s.id,'starts_at',s.starts_at,'ends_at',s.ends_at,'class_id',s.class_id,
  'capacity',s.nominal,'room_ids',coalesce((select jsonb_agg(b.resource_id order by b.resource_id)
   from core.resource_bookings b where b.org_id=s.org_id and b.center_id=s.center_id and b.session_id=s.id
    and b.resource_kind='room' and b.state='active'),'[]'))
$$;
create function private.send_instructor_offer(o uuid,c uuid,who uuid,wanted jsonb,pay jsonb,template uuid,prior uuid,oid uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare s core.sessions; a core.instructor_agreements; facts jsonb:='[]'; discipline uuid;fmt text; nid uuid;
begin
 perform private.require_feature(o,'F20');
 perform private.assert_center(o,c);
 perform private.assert_resource(o,c,'person',who);
 if not private.starter_instructor_active(o,c,who) then perform private.fail('NOT_FOUND');end if;
 if (pay is null)=(template is null) or prior=who or jsonb_array_length(wanted)=0 then perform private.fail('VALIDATION_FAILED');end if;
 if template is not null then
  select * into a from core.instructor_agreements where org_id=o and center_id=c and id=template and person_id=who;
  if not found then perform private.fail('NOT_FOUND');end if;
  pay:=a.terms;
 end if;
 perform private.pay_terms_validate(o,pay);
 for s in select q.* from core.sessions q where q.org_id=o and q.center_id=c
  and q.id in(select (x->>'session_id')::uuid from jsonb_array_elements(wanted) x) order by q.id for update
 loop
  if s.state<>'planned' or s.attendance_state<>'open' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if exists(select from jsonb_array_elements(wanted) x where x->>'session_id'=s.id::text and (x->>'expected_version')::bigint<>s.version)
   then perform private.fail('VERSION_CONFLICT');end if;
  discipline:=coalesce(discipline,s.discipline_id);fmt:=coalesce(fmt,s.format);
  if s.discipline_id<>discipline or s.format<>fmt or a.discipline_id<>discipline or a.format<>fmt
   or (template is not null and not a.session_only and (a.valid_from>s.starts_at or a.valid_until<=s.starts_at)) then perform private.fail('VALIDATION_FAILED');end if;
  if prior is not null and not exists(select from core.session_assignments z where z.org_id=o and z.session_id=s.id
   and z.person_id=prior and z.duty='instructor' and z.state='active') then perform private.fail('VERSION_CONFLICT');end if;
  facts:=facts||jsonb_build_array(private.offer_occurrence(s)||jsonb_build_object('origin_class_assignment_id',
    (select x->'origin_class_assignment_id' from jsonb_array_elements(wanted) x where x->>'session_id'=s.id::text)));
 end loop;
 if jsonb_array_length(facts)<>jsonb_array_length(wanted) then perform private.fail('NOT_FOUND');end if;
 update private.instructor_offers z set state='superseded',version=z.version+1
 where z.org_id=o and z.center_id=c and z.state='pending' and (z.person_id=who or z.replaces_person_id=prior)
 and exists(select from jsonb_array_elements(facts) x where z.sessions @> jsonb_build_array(jsonb_build_object('session_id',x->'session_id')));
 insert into private.instructor_offers(id,org_id,center_id,person_id,discipline_id,format,terms,sessions,replaces_person_id,agreement_id)
 values(oid,o,c,who,discipline,fmt,pay,facts,prior,case when not a.session_only then template end);
 nid:=(private.ops_uuid_bank(1))[1];
 insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload)
 values(nid,o,who,'instructor_offer_send_v1',oid,jsonb_build_object('template_key','instructor_offer_send_v1','offer_id',oid,'center_id',c));
 insert into core.outbox_jobs(id,org_id,notification_id,kind,dedupe_key,state,attempts,next_attempt_at)
 values((private.ops_uuid_bank(1))[1],o,nid,'in_app','instructor-offer:'||oid,'pending',0,now());
end$$;

create function private.decide_instructor_offer(o uuid,c uuid,who uuid,account uuid,r jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare z private.instructor_offers;s core.sessions;fact jsonb;aid uuid;first_at timestamptz;last_at timestamptz;
begin
 select * into z from private.instructor_offers where org_id=o and center_id=c and person_id=who and id=(r->>'offer_id')::uuid;
 if not found then perform private.fail('NOT_FOUND');end if;
 -- Same session order as send and schedule writes, then lock the offer.
 perform 1 from core.sessions q where q.org_id=o and q.center_id=c and q.id in
  (select (x->>'session_id')::uuid from jsonb_array_elements(z.sessions) x) order by q.id for update;
 select * into z from private.instructor_offers where id=(r->>'offer_id')::uuid for update;
 if z.state<>'pending' or z.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 if r->>'decision'='decline' then
  update private.instructor_offers set state='declined',version=version+1,decided_at=clock_timestamp(),decided_by=account where id=z.id;
  return;
 end if;
 if r->>'decision' is distinct from 'accept' then perform private.fail('VALIDATION_FAILED');end if;
 perform private.assert_resource(o,c,'person',who);
 if not exists(select from core.role_assignments ra where ra.org_id=o and ra.scope_center_id=c and ra.person_id=who and ra.state='active' and ra.role='instructor' for share)
  then perform private.fail('FORBIDDEN');end if;
 if not exists(select from core.center_disciplines cd where cd.org_id=o and cd.center_id=c and cd.discipline_id=z.discipline_id and cd.state='active')
  then perform private.fail('NOT_FOUND');end if;
 perform private.pay_terms_validate(o,z.terms);
 perform 1 from core.people where org_id=o and id=who for update;
 for fact in select x from jsonb_array_elements(z.sessions) x loop
  select * into s from core.sessions where org_id=o and center_id=c and id=(fact->>'session_id')::uuid;
  if not found or s.state<>'planned' or s.attendance_state<>'open' or s.discipline_id<>z.discipline_id or s.format<>z.format
   or private.offer_occurrence(s) is distinct from fact-'origin_class_assignment_id' then perform private.fail('VERSION_CONFLICT');end if;
  first_at:=least(first_at,s.starts_at);last_at:=greatest(last_at,s.ends_at);
  perform private.assert_availability(o,c,'person',who,s.starts_at,s.ends_at);
  if exists(select from core.resource_bookings b where b.org_id=o and b.resource_kind='person' and b.resource_id=who
   and b.state='active' and b.session_id is distinct from s.id and b.starts_at<s.ends_at and b.ends_at>s.starts_at)
   or exists(select from core.session_assignments a join core.sessions q on q.org_id=o and q.id=a.session_id
    where a.org_id=o and a.person_id=who and a.state='active' and q.state<>'cancelled' and q.id<>s.id
    and q.starts_at<s.ends_at and q.ends_at>s.starts_at)
   or exists(select from jsonb_array_elements(z.sessions) other where other->>'session_id'<>s.id::text
    and (other->>'starts_at')::timestamptz<s.ends_at and (other->>'ends_at')::timestamptz>s.starts_at)
   then perform private.fail('RESOURCE_CONFLICT');end if;
 end loop;
 aid:=z.agreement_id;
 if aid is null then
  aid:=(private.ops_uuid_bank(1))[1];
  insert into core.instructor_agreements(id,org_id,center_id,person_id,discipline_id,format,valid_from,valid_until,model,terms,state,published_at,session_only)
  values(aid,o,c,who,z.discipline_id,z.format,first_at,last_at,z.terms->>'model',z.terms,'active',clock_timestamp(),true);
 end if;
 for fact in select x from jsonb_array_elements(z.sessions) x loop
  select * into strict s from core.sessions where org_id=o and center_id=c and id=(fact->>'session_id')::uuid;
  if z.replaces_person_id is not null then
   update core.session_assignments set state='inactive',version=version+1 where org_id=o and session_id=s.id and person_id=z.replaces_person_id and duty='instructor' and state='active';
   if not found then perform private.fail('VERSION_CONFLICT');end if;
   update core.resource_bookings set state='inactive',version=version+1 where org_id=o and session_id=s.id and resource_kind='person'
    and resource_id=z.replaces_person_id and state='active' and duty_assignment and not exists(
     select from core.session_assignments a where a.org_id=o and a.session_id=s.id and a.person_id=z.replaces_person_id and a.state='active');
  end if;
  update core.session_assignments set state='active',agreement_id=aid,offer_id=z.id,version=version+1,
   origin_class_assignment_id=(fact->>'origin_class_assignment_id')::uuid
   where org_id=o and session_id=s.id and id=(select q.id from core.session_assignments q where q.org_id=o and q.session_id=s.id and q.person_id=who and q.duty='instructor'
    order by (q.state='active') desc,q.created_at desc,q.id desc limit 1);
  if not found then
   insert into core.session_assignments(id,org_id,center_id,session_id,person_id,duty,agreement_id,state,origin_class_assignment_id,offer_id)
    values((private.ops_uuid_bank(1))[1],o,c,s.id,who,'instructor',aid,'active',(fact->>'origin_class_assignment_id')::uuid,z.id);
  end if;
  if not exists(select from core.resource_bookings where org_id=o and session_id=s.id and resource_kind='person' and resource_id=who and state='active') then
   insert into core.resource_bookings(id,org_id,center_id,session_id,resource_kind,resource_id,starts_at,ends_at,state,duty_assignment)
    values((private.ops_uuid_bank(1))[1],o,c,s.id,'person',who,s.starts_at,s.ends_at,'active',true);
  end if;
  update core.sessions set version=version+1 where org_id=o and id=s.id;
 end loop;
 update private.instructor_offers set state='accepted',agreement_id=aid,version=version+1,decided_at=clock_timestamp(),decided_by=account where id=z.id;
end$$;


-- Convert all paid scheduling paths, including class inheritance and moves, into
-- one offer per instructor and set of terms. Only confirmed duties enter the
-- existing booking writer. The Starter plan has no paid agreements.
create function private.schedule_offer_rows(o uuid,rows_data jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare d jsonb; a jsonb; keep jsonb; proposals jsonb:='[]'; result jsonb:='[]'; sid uuid;
 old_duty core.session_assignments; replace_id uuid; org_center uuid; changed boolean;
begin
 if private.lesson_plan(o)->>'name'='starter' then return rows_data;end if;
 for d in select x from jsonb_array_elements(rows_data) x order by x->>'id' loop
  if not coalesce((d->>'_touch')::bool,true) and not coalesce((d->>'_capacity_touch')::bool,false) then result:=result||jsonb_build_array(d);continue;end if;
  sid:=(d->>'id')::uuid;org_center:=(d->>'center_id')::uuid;
  select exists(select from core.sessions s where s.org_id=o and s.id=sid and
   (s.starts_at<>(d->>'starts_at')::timestamptz or s.ends_at<>(d->>'ends_at')::timestamptz
    or private.schedule_snapshot(o,sid)->'resources' is distinct from d->'resources')) into changed;

  if changed then
   update private.instructor_offers z set state='superseded',version=z.version+1 where z.org_id=o and z.center_id=org_center
    and z.state='pending' and z.sessions @> jsonb_build_array(jsonb_build_object('session_id',sid));
  end if;
  keep:='[]';
  select a1.person_id into replace_id from core.session_assignments a1 where a1.org_id=o and a1.session_id=sid
   and a1.state='active' and a1.duty='instructor' and not exists(select from jsonb_array_elements(d->'assignments') y where y->>'person_id'=a1.person_id::text and y->>'duty'='instructor')
   order by a1.id limit 1;
  for a in select x from jsonb_array_elements(d->'assignments') x loop
   if a->>'duty'<>'instructor' then keep:=keep||jsonb_build_array(a);continue;end if;
   select * into old_duty from core.session_assignments q where q.org_id=o and q.session_id=sid and q.state='active'
    and q.person_id=(a->>'person_id')::uuid and q.duty='instructor';
   if old_duty.id is not null and not changed then
    keep:=keep||jsonb_build_array(a||jsonb_build_object('agreement_id',old_duty.agreement_id));
    if old_duty.offer_id is not null and old_duty.agreement_id=(a->>'agreement_id')::uuid then continue;end if;
   end if;
   proposals:=proposals||jsonb_build_array(jsonb_build_object('center_id',org_center,'person_id',a->'person_id',
    'agreement_id',a->'agreement_id','terms',a->'offer_terms','prior',case when not changed then replace_id end,
    'session_id',sid,'origin_class_assignment_id',a->'origin_class_assignment_id'));
   if replace_id is not null and not changed then
    keep:=keep||(select jsonb_agg(x) from jsonb_array_elements(private.schedule_snapshot(o,sid)->'assignments') x
      where x->>'person_id'=replace_id::text and x->>'duty'='instructor');
    replace_id:=null;
   end if;
  end loop;
  result:=result||jsonb_build_array(jsonb_set(d,'{assignments}',keep));
 end loop;
 return jsonb_build_object('rows',result,'offers',proposals);
end$$;

create function private.schedule_send_offers(o uuid,proposals jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare g record;
begin
 for g in select (x->>'center_id')::uuid c,(x->>'person_id')::uuid who,(x->>'agreement_id')::uuid aid,
  nullif(x->'terms','null') pay,(x->>'prior')::uuid prior,jsonb_agg(x) occurrences
  from jsonb_array_elements(proposals) x group by 1,2,3,4,5
 loop
  perform private.send_instructor_offer(o,g.c,g.who,g.occurrences,g.pay,g.aid,g.prior,(private.ops_uuid_bank(1))[1]);
 end loop;
end$$;
do $$
declare fn regprocedure:='private.schedule_write(uuid,jsonb,uuid[],integer)';src text;
begin
 perform pg_temp.edit(fn,'declare d jsonb;', 'declare split jsonb;d jsonb;');
 perform pg_temp.edit(fn,' perform private.starter_schedule_write_guard(org,rows_data);',
 $new$ perform private.starter_schedule_write_guard(org,rows_data);
 split:=private.schedule_offer_rows(org,rows_data);
 rows_data:=coalesce(split->'rows',rows_data);$new$);
 perform pg_temp.edit(fn,' return idx;', $new$ perform private.schedule_send_offers(org,split->'offers');
 return idx;$new$);
 fn:='private.schedule_resolve_agreements(uuid,uuid,uuid,text,timestamptz,jsonb)';
 perform pg_temp.edit(fn,$old$ if private.lesson_plan(org)->>'name'='starter' then$old$,
 $new$ if private.lesson_plan(org)->>'name'='starter' then
  if exists(select from jsonb_array_elements(duties) e where e?'offer_terms') then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;$new$);
 perform pg_temp.edit(fn,$old$  if agreement is not null then$old$,
 $new$  if d?'offer_terms' then
   if d->>'duty'<>'instructor' or agreement is not null then perform private.fail('VALIDATION_FAILED');end if;
   perform private.pay_terms_validate(org,d->'offer_terms');
  elsif agreement is not null then$new$);
 -- An explicit accepted agreement remains readable after a newer default is published.
 perform pg_temp.edit(fn,$old$and a.format=format_name and a.id=private.agreement_at(org,center,(d->>'person_id')::uuid,discipline,format_name,at_time)) then raise$old$,
 $new$and a.format=format_name and (a.id=private.agreement_at(org,center,(d->>'person_id')::uuid,discipline,format_name,at_time)
    or ((a.session_only or (a.valid_from<=at_time and (a.valid_until is null or at_time<a.valid_until))) and
     exists(select from core.session_assignments q where q.org_id=org and q.center_id=center and q.agreement_id=a.id and q.offer_id is not null and q.state='active')))) then raise$new$);
 fn:='private.execute_schedule_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,uuid,uuid,uuid)';
 perform pg_temp.edit(fn,$old$   if desired_state='inactive' and duty_row.id is null and not exists$old$,
 $new$   if desired_state='inactive' and r?'offer_terms' then perform private.fail('VALIDATION_FAILED');end if;
   update private.instructor_offers z set state='superseded',version=z.version+1
     where desired_state='inactive' and r->>'duty'='instructor' and z.org_id=org and z.center_id=center and z.state='pending' and z.person_id=(r->>'person_id')::uuid
      and z.sessions @> jsonb_build_array(jsonb_build_object('session_id',ses.id));
   if desired_state='inactive' and not found and duty_row.id is null and not exists$new$);
 perform pg_temp.edit(fn,$old$'duty',r->'duty','agreement_id',r->'agreement_id'));end if;$old$,
 $new$'duty',r->'duty','agreement_id',r->'agreement_id')||
    case when r?'offer_terms' then jsonb_build_object('offer_terms',r->'offer_terms') else '{}'::jsonb end);end if;$new$);
 fn:='private.schedule_session_view(uuid,uuid,boolean)';
 perform pg_temp.edit(fn,' ||case when financial and s.class_id is not null',
 $new$ ||case when financial and private.current_plan_name(org)<>'starter' then jsonb_build_object('instructor_required',
  s.state='planned' and s.attendance_state='open' and not exists(select from core.session_assignments a where a.org_id=org and a.session_id=s.id and a.state='active' and a.duty='instructor' and a.offer_id is not null))
  else '{}'::jsonb end
 ||case when financial and s.class_id is not null$new$);
 perform pg_temp.edit('private.session_needs_instructor(uuid,uuid)',
  'and s.actual_started_at is null', $new$and (s.actual_started_at is null or private.current_plan_name(org)<>'starter')$new$);
 fn:='private.lesson_start(uuid,uuid,jsonb)';
 perform pg_temp.edit(fn,$old$   agreement:=private.agreement_at(org,center,(d->>'person_id')::uuid,ss.discipline_id,ss.format,ss.starts_at,actual);
   if agreement is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;$old$,
 $new$   select a.agreement_id into agreement from core.session_assignments a where a.org_id=org and a.session_id=ss.id and a.state='active'
    and a.duty='instructor' and a.person_id=(d->>'person_id')::uuid and a.offer_id is not null;
   if agreement is null then continue;end if;$new$);
 fn:='private.lesson_finance_snapshot(uuid,uuid,jsonb)';
 src:=pg_get_functiondef(fn);
 perform pg_temp.edit(fn,substring(src from '  select \* into ag from core.instructor_agreements .*?greatest\(ss.created_at,ss.starts_at\)\)\);'),
 $new$  select a.* into ag from core.instructor_agreements a
   join core.session_assignments q on q.org_id=a.org_id and q.center_id=a.center_id and q.agreement_id=a.id
   join private.instructor_offers z on z.org_id=q.org_id and z.center_id=q.center_id and z.id=q.offer_id
   where a.org_id=org and a.center_id=ss.center_id and q.session_id=session and q.person_id=(d->>'person_id')::uuid
    and q.state='active' and q.duty='instructor' and z.state='accepted' and z.agreement_id=a.id and z.person_id=q.person_id
    and z.sessions @> jsonb_build_array(jsonb_build_object('session_id',session));$new$);
 perform pg_temp.edit(fn,$old$ if exists(select 1 from jsonb_array_elements_text(declaration->'performed_instructor_ids') x where not exists$old$,
 $new$ if jsonb_array_length(result)=0 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 if exists(select 1 from jsonb_array_elements_text(declaration->'performed_instructor_ids') x where not exists$new$);
end$$;

-- Open paid sessions pre-dating consent have no evidence of acceptance.
-- Keep the existing fee as an offer, without sending historical notifications.
-- Closed attendance, assistant duties, reservations and non-duty bookings stay intact.
do $$
declare s core.sessions; item jsonb; ag core.instructor_agreements; who uuid;
begin
 for s in select q.* from core.sessions q where q.state='planned' and q.attendance_state='open'
  and private.current_plan_name(q.org_id) in ('pro','business') and
  (q.assignment_mode='legacy' or exists(select from core.session_assignments x where x.org_id=q.org_id
   and x.session_id=q.id and x.state='active' and x.duty='instructor' and x.offer_id is null))
  order by q.id for update
 loop
  for item in select e from jsonb_array_elements(private.schedule_snapshot(s.org_id,s.id)->'assignments') e loop
   who:=(item->>'person_id')::uuid;
   if item->>'duty'='assistant' then
    if not exists(select from core.session_assignments a where a.org_id=s.org_id and a.session_id=s.id and a.person_id=who and a.duty='assistant' and a.state='active') then
     insert into core.session_assignments(id,org_id,center_id,session_id,person_id,duty,state,origin_class_assignment_id)
     values((private.ops_uuid_bank(1))[1],s.org_id,s.center_id,s.id,who,'assistant','active',(item->>'origin_class_assignment_id')::uuid);
    end if;
    continue;
   end if;
   if item->>'duty'<>'instructor' then continue;end if;
   select * into ag from core.instructor_agreements a where a.org_id=s.org_id and a.center_id=s.center_id
    and a.person_id=who and a.discipline_id=s.discipline_id and a.format=s.format and a.id=coalesce((item->>'agreement_id')::uuid,
     private.agreement_at(s.org_id,s.center_id,who,s.discipline_id,s.format,s.starts_at));
   if found then
    insert into private.instructor_offers(id,org_id,center_id,person_id,discipline_id,format,terms,sessions,agreement_id)
    values((private.ops_uuid_bank(1))[1],s.org_id,s.center_id,who,s.discipline_id,s.format,ag.terms,
     jsonb_build_array(private.offer_occurrence(s)||jsonb_build_object('origin_class_assignment_id',item->'origin_class_assignment_id')),ag.id);
   end if;
   update core.session_assignments set state='inactive',version=version+1 where org_id=s.org_id and session_id=s.id
    and person_id=who and duty='instructor' and state='active' and offer_id is null;
  end loop;
  update core.resource_bookings b set state='inactive',version=b.version+1 where b.org_id=s.org_id and b.session_id=s.id
   and b.resource_kind='person' and b.duty_assignment and b.state='active' and not exists(select from core.session_assignments a
    where a.org_id=b.org_id and a.session_id=b.session_id and a.person_id=b.resource_id and a.state='active');
  update core.sessions set version=version+1,assignment_mode=case when s.assignment_mode='legacy' then 'inherit' else s.assignment_mode end
   where org_id=s.org_id and id=s.id;
 end loop;
end$$;

-- An offer is indivisible. Closing/cancelling or moving even one occurrence
-- retires the pending set. Approval itself only changes the session version.
create function private.retire_instructor_offers() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_table_name='sessions' then
  update private.instructor_offers z set state='superseded',version=z.version+1
   where z.org_id=new.org_id and z.center_id=new.center_id and z.state='pending'
    and z.sessions @> jsonb_build_array(jsonb_build_object('session_id',new.id));
 elsif tg_table_name='role_assignments' then
  update private.instructor_offers z set state='superseded',version=z.version+1
   where z.org_id=new.org_id and z.center_id=new.scope_center_id and z.state='pending' and z.person_id=new.person_id;
 else
  update private.instructor_offers z set state='superseded',version=z.version+1
   where z.org_id=new.org_id and z.center_id=new.center_id and z.state='pending' and z.person_id=new.person_id
    and z.sessions @> jsonb_build_array(jsonb_build_object('origin_class_assignment_id',new.id));
 end if;
 return new;
end$$;
revoke all on function private.retire_instructor_offers() from public,anon,authenticated;
grant execute on function private.retire_instructor_offers() to service_role;
create trigger retire_session_offers after update on core.sessions for each row
 when ((old.starts_at,old.ends_at,old.class_id,old.nominal,old.state,old.attendance_state,old.discipline_id,old.format)
 is distinct from (new.starts_at,new.ends_at,new.class_id,new.nominal,new.state,new.attendance_state,new.discipline_id,new.format))
 execute function private.retire_instructor_offers();
create trigger retire_class_offers after update of state on core.class_assignments for each row
 when (old.duty='instructor' and old.state='active' and new.state<>'active') execute function private.retire_instructor_offers();
create trigger retire_role_offers after update of state on core.role_assignments for each row
 when (old.role='instructor' and old.state='active' and new.state<>'active') execute function private.retire_instructor_offers();

select pg_temp.edit('private.tracking_operation_module(text)',
 $old$"instructor_finance_directory_get_v1":"M08"$old$,
 $new$"instructor_finance_directory_get_v1":"M08","instructor_offers_list_v1":"M08","instructor_offer_send_v1":"M08","instructor_offer_decide_v1":"M08"$new$);

create function private.instructor_offer_page(o uuid,c uuid,who uuid,account uuid,r jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare items jsonb;
begin
 select coalesce(jsonb_agg(jsonb_build_object('id',z.id,'person_id',z.person_id,'state',z.state,
  'version',z.version,'discipline_id',z.discipline_id,'format',z.format,'terms',z.terms,
  'sessions',z.sessions,'created_at',z.created_at,'decided_at',z.decided_at,'agreement_id',z.agreement_id,
  'replaces_person_id',case when private.is_manager(o,who,c) then z.replaces_person_id end)
  order by z.created_at desc,z.id desc),'[]') into items
 from private.instructor_offers z where z.org_id=o and z.center_id=c
  and (r->>'person_id' is null or z.person_id=(r->>'person_id')::uuid)
  and (r->>'state' is null or z.state=r->>'state')
  and (r->>'session_id' is null or z.sessions @> jsonb_build_array(jsonb_build_object('session_id',r->'session_id')));
 return private.p06_page(items,r->'page',encode(sha256(jsonb_build_object('request',r-'page'-'request_id',
  'actor',who,'account',account)::text::bytea),'hex'),statement_timestamp())||jsonb_build_object('total_count',jsonb_array_length(items));
end$$;

do $$
declare fn regprocedure:='private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)';
begin
 perform pg_temp.edit(fn,$old$ if p_operation='management_state_get_v1' and r->>'operation'='class_assignment_set_v1' then$old$,
 $new$ if p_operation='management_state_get_v1' and r->>'operation' in ('instructor_offer_send_v1','instructor_offer_decide_v1') then
  perform private.require_feature(org,'F20');
  if r#>>'{selector,operation}' is distinct from r->>'operation' or center is null then perform private.fail('VALIDATION_FAILED');end if;
  if r->>'operation'='instructor_offer_send_v1' then
   if not cm then perform private.fail('FORBIDDEN');end if;
   perform private.assert_resource(org,center,'person',(r#>>'{selector,key,person_id}')::uuid);
   select jsonb_build_object('entity',jsonb_build_object('type','sessions','id',s.id),'state',s.state,
    'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','sessions','id',s.id),'version',s.version)))
    into out from core.sessions s where s.org_id=org and s.center_id=center and s.id=(r#>>'{selector,key,session_id}')::uuid;
  else
   if not private.starter_instructor_active(org,center,person) then perform private.fail('FORBIDDEN');end if;
   select jsonb_build_object('entity',null,'state',case when z.state='declined' then 'rejected' else z.state end,'versions','[]'::jsonb)
    into out from private.instructor_offers z where z.org_id=org and z.center_id=center and z.person_id=person
    and z.id=(r#>>'{selector,key,offer_id}')::uuid;
  end if;
  if out is null then perform private.fail('NOT_FOUND');end if;
  out:=out||jsonb_build_object('operation',r->'operation','exists',true,'as_of',statement_timestamp(),'current',jsonb_build_object(
   'operation',r->'operation','values',r#>'{selector,key}'));
  return jsonb_build_object('ok',true,'data',jsonb_build_object('items',jsonb_build_array(out),'next_cursor',null,'as_of',statement_timestamp()),'trace_id',trace);
 end if;
 if p_operation='management_state_get_v1' and r->>'operation'='class_assignment_set_v1' then$new$);
 perform pg_temp.edit(fn,' -- Central permission mapping;',
 $new$ if p_operation in ('instructor_offers_list_v1','instructor_offer_send_v1','instructor_offer_decide_v1') then
  perform private.assert_center(org,center);
  if p_operation='instructor_offer_decide_v1' or (p_operation='instructor_offers_list_v1' and not cm and not org_reader) then
   if (r->>'person_id')::uuid is distinct from person or not private.starter_instructor_active(org,center,person) then perform private.fail('FORBIDDEN');end if;
  end if;
 end if;
 -- Central permission mapping;$new$);
 perform pg_temp.edit(fn,' -- DOMAIN_CASES',
 $new$ when 'instructor_offers_list_v1' then out:=private.instructor_offer_page(org,center,person,actor.id,r);
 when 'instructor_offer_send_v1' then
  perform private.send_instructor_offer(org,center,(r->>'person_id')::uuid,r->'sessions',r->'terms',
   (r->>'agreement_id')::uuid,(r->>'replaces_person_id')::uuid,record_id);
  subject:='sessions';audit_delta:=jsonb_build_object('offer_id',record_id,'sessions',r->'sessions');
 when 'instructor_offer_decide_v1' then
  perform private.decide_instructor_offer(org,center,person,actor.id,r);
  record_id:=(r->>'offer_id')::uuid;version_n:=2;subject:='sessions';
  audit_delta:=jsonb_build_object('offer_id',record_id,'decision',r->'decision');
 -- DOMAIN_CASES$new$);
end$$;
revoke all on function private.offer_occurrence(core.sessions),private.send_instructor_offer(uuid,uuid,uuid,jsonb,jsonb,uuid,uuid,uuid),
 private.decide_instructor_offer(uuid,uuid,uuid,uuid,jsonb),private.schedule_offer_rows(uuid,jsonb),
 private.schedule_send_offers(uuid,jsonb),private.instructor_offer_page(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.offer_occurrence(core.sessions),private.send_instructor_offer(uuid,uuid,uuid,jsonb,jsonb,uuid,uuid,uuid),
 private.decide_instructor_offer(uuid,uuid,uuid,uuid,jsonb),private.schedule_offer_rows(uuid,jsonb),
 private.schedule_send_offers(uuid,jsonb),private.instructor_offer_page(uuid,uuid,uuid,uuid,jsonb) to service_role;

insert into private.runtime_operations(name,permission,billing_class,features) values('instructor_offers_list_v1','earnings.read','read',array['F20']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
create or replace function api_v1.instructor_offers_list_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null) returns jsonb language sql security invoker set search_path='' as $$select private.execute_operation('instructor_offers_list_v1',p_request,p_actor_auth_id,p_session_id,p_ids,p_aux)$$;
revoke all on function api_v1.instructor_offers_list_v1(jsonb,uuid,uuid,uuid[],jsonb) from public,anon,authenticated;
grant execute on function api_v1.instructor_offers_list_v1(jsonb,uuid,uuid,uuid[],jsonb) to service_role;
insert into private.runtime_operations(name,permission,billing_class,features) values('instructor_offer_send_v1','earnings.manage','program',array['F20']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
create or replace function api_v1.instructor_offer_send_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null) returns jsonb language sql security invoker set search_path='' as $$select private.execute_operation('instructor_offer_send_v1',p_request,p_actor_auth_id,p_session_id,p_ids,p_aux)$$;
revoke all on function api_v1.instructor_offer_send_v1(jsonb,uuid,uuid,uuid[],jsonb) from public,anon,authenticated;
grant execute on function api_v1.instructor_offer_send_v1(jsonb,uuid,uuid,uuid[],jsonb) to service_role;
insert into private.runtime_operations(name,permission,billing_class,features) values('instructor_offer_decide_v1','earnings.read','program',array['F20']::text[]) on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
create or replace function api_v1.instructor_offer_decide_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null) returns jsonb language sql security invoker set search_path='' as $$select private.execute_operation('instructor_offer_decide_v1',p_request,p_actor_auth_id,p_session_id,p_ids,p_aux)$$;
revoke all on function api_v1.instructor_offer_decide_v1(jsonb,uuid,uuid,uuid[],jsonb) from public,anon,authenticated;
grant execute on function api_v1.instructor_offer_decide_v1(jsonb,uuid,uuid,uuid[],jsonb) to service_role;

revoke all on function private.lesson_finance_calculation(uuid,jsonb,jsonb),private.instructor_advances(uuid,uuid,uuid[]),
 private.payment_advance(uuid,uuid),private.instructor_balance_lock(uuid,uuid,uuid,text),private.apply_instructor_advance(),
 private.instructor_payment_links(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.lesson_finance_calculation(uuid,jsonb,jsonb),private.instructor_advances(uuid,uuid,uuid[]),
 private.payment_advance(uuid,uuid),private.instructor_balance_lock(uuid,uuid,uuid,text),private.apply_instructor_advance(),
 private.instructor_payment_links(uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
