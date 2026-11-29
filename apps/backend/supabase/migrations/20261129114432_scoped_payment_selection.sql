begin;

create function pg_temp.change_rule(body text, target regprocedure, old_text text, new_text text)
returns text language plpgsql as $change$
begin
 if array_length(string_to_array(body,old_text),1) <> 2 then
  raise exception 'Unexpected definition of % at %', target,left(old_text,96);
 end if;
 return replace(body,old_text,new_text);
end $change$;

do $migration$
declare target regprocedure := 'private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$ report_centers uuid[];$before$,
$after$ report_centers uuid[];
 selected_debts uuid[]; debt_to_pay uuid; payment_order refcursor;$after$);
 sql := pg_temp.change_rule(sql,target,
$before$  if r->>'debt_ids' is not null then
   for entry in select value from jsonb_array_elements(r->'debt_ids') loop
    select * into debt from core.debts where org_id=org and center_id=center and private.p07_same_person(org,person_id,target) and id=(entry#>>'{}')::uuid;
    if not found then perform private.fail('NOT_FOUND');end if;
    if debt.currency<>r->>'currency' then perform private.fail('CURRENCY_MISMATCH');end if;
   end loop;
  end if;
$before$,
$after$  if r->>'debt_ids' is not null then
   if jsonb_array_length(r->'debt_ids')<>(select count(distinct x::uuid) from jsonb_array_elements_text(r->'debt_ids') x)
    then perform private.fail('VALIDATION_FAILED');end if;
   selected_debts:='{}'::uuid[];
   for debt in select d.* from core.debts d where d.org_id=org and d.center_id=center and private.p07_same_person(org,d.person_id,target)
    and d.id in(select x::uuid from jsonb_array_elements_text(r->'debt_ids') x) order by d.due_at,d.created_at,d.id for update loop
    if debt.currency<>r->>'currency' then perform private.fail('CURRENCY_MISMATCH');end if;
    if exists(select 1 from core.event_payment_preparations prep where prep.org_id=org and prep.debt_id=debt.id and prep.state='withdrawn') then perform private.fail('INVALID_STATE_TRANSITION');end if;
    selected_debts:=array_append(selected_debts,debt.id);
   end loop;
   if cardinality(selected_debts)<>jsonb_array_length(r->'debt_ids') then perform private.fail('NOT_FOUND');end if;
   open payment_order for select unnest(selected_debts);
  else
   -- Automatic allocation can stop fetching and locking as soon as the money is spent.
   open payment_order for select d.id from core.debts d where d.org_id=org and d.center_id=center and private.p07_same_person(org,d.person_id,target)
    and d.currency=r->>'currency' order by d.due_at,d.created_at,d.id for update;
  end if;
$after$);
 sql := pg_temp.change_rule(sql,target,
$before$  for row_record in select * from core.debts d where d.org_id=org and d.center_id=center and private.p07_same_person(org,d.person_id,target) and d.currency=r->>'currency'
   and (r->>'debt_ids' is null or d.id=any(array(select x::uuid from jsonb_array_elements_text(r->'debt_ids') x))) order by due_at,created_at,id for update loop
   part:=least(remaining,private.debt_remaining(org,row_record.id));if part<=0 then continue;end if;
   insert into core.debt_allocations(id,org_id,center_id,debt_id,cash_movement_id,amount_minor) values(private.new_id(p_ids,idx),org,center,row_record.id,record_id,part);idx:=idx+1;
   remaining:=remaining-part;
   update core.debts set state=case when private.debt_remaining(org,row_record.id)=0 then 'settled' else 'open' end,version=version+1 where id=row_record.id;
   exit when remaining=0;
  end loop;
$before$,
$after$  loop
   fetch payment_order into debt_to_pay;exit when not found;
   part:=least(remaining,private.debt_remaining(org,debt_to_pay));if part<=0 then continue;end if;
   insert into core.debt_allocations(id,org_id,center_id,debt_id,cash_movement_id,amount_minor) values(private.new_id(p_ids,idx),org,center,debt_to_pay,record_id,part);idx:=idx+1;
   remaining:=remaining-part;
   update core.debts set state=case when private.debt_remaining(org,debt_to_pay)=0 then 'settled' else 'open' end,version=version+1 where id=debt_to_pay;
   exit when remaining=0;
  end loop;
  close payment_order;
$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.p03_finance(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$declare req jsonb:=r;$before$,
$after$declare earned_ids uuid[]; earning_to_pay uuid; req jsonb:=r;$after$);
 sql := pg_temp.change_rule(sql,target,
$before$   if (select count(*) from core.earnings z where z.org_id=org and z.id in(select x::uuid from jsonb_array_elements_text(r->'earning_ids') x))<>jsonb_array_length(r->'earning_ids') then perform private.fail('NOT_FOUND');end if;
   if jsonb_array_length(r->'earning_ids')=0 or jsonb_array_length(r->'earning_ids')<>(select count(distinct x) from jsonb_array_elements_text(r->'earning_ids') x) then perform private.fail('VALIDATION_FAILED');end if;
$before$,
$after$   if jsonb_typeof(r->'earning_ids') is distinct from 'array' or jsonb_array_length(r->'earning_ids')=0
    or jsonb_array_length(r->'earning_ids')<>(select count(distinct x::uuid) from jsonb_array_elements_text(r->'earning_ids') x)
    then perform private.fail('VALIDATION_FAILED');end if;
$after$);
 sql := pg_temp.change_rule(sql,target,
$before$   for e in select z.* from core.earnings z where z.org_id=org and z.id in(
    select candidate.value::uuid from jsonb_array_elements_text(coalesce(r->'earning_ids',
     (select jsonb_agg(distinct x.earning_id) from core.earning_allocations x where x.org_id=org and x.payment_id=root))) as candidate(value))
    order by z.created_at,z.id for update loop
    if e.center_id<>center or e.person_id<>target then perform private.fail('NOT_FOUND');end if;
    if e.currency<>coalesce(r->>'currency',p.currency) then perform private.fail('CURRENCY_MISMATCH');end if;
    if e.previous_id is not null or e.direction<>'add' then perform private.fail('VALIDATION_FAILED');end if;
$before$,
$after$   foreach earning_to_pay in array earned_ids loop
$after$);
 sql := pg_temp.change_rule(sql,target,
$before$  insert into core.instructor_payments(id,org_id,center_id,person_id$before$,
$after$  if direction<>'decrease' then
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
  insert into core.instructor_payments(id,org_id,center_id,person_id$after$);
 sql := pg_temp.change_rule(sql,target,
$before$    part:=least(remaining,greatest(0,private.p03_earning_net(org,e.id)-(select coalesce(sum(x.amount_minor),0) from core.earning_allocations x where x.org_id=org and x.earning_id=e.id)));
    if part<=0 then continue;end if;
    insert into core.earning_allocations(id,org_id,center_id,payment_id,earning_id,amount_minor) values(private.new_id(ids,idx),org,center,pid,e.id,part);idx:=idx+1;remaining:=remaining-part;
$before$,
$after$    part:=least(remaining,greatest(0,private.p03_earning_net(org,earning_to_pay)-(select coalesce(sum(x.amount_minor),0) from core.earning_allocations x where x.org_id=org and x.earning_id=earning_to_pay)));
    if part<=0 then continue;end if;
    insert into core.earning_allocations(id,org_id,center_id,payment_id,earning_id,amount_minor) values(private.new_id(ids,idx),org,center,pid,earning_to_pay,part);idx:=idx+1;remaining:=remaining-part;
$after$);
 execute sql;
end $migration$;

drop function pg_temp.change_rule(text,regprocedure,text,text);

notify pgrst, 'reload schema';

commit;
