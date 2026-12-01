begin;

create function private.signed_cash_movement(kind text, amount numeric)
returns numeric language sql immutable strict security invoker set search_path='' as $$
 select case when $1 in ('collection','correction_in') then $2 else -$2 end
$$;
revoke all on function private.signed_cash_movement(text,numeric) from public,anon,authenticated;
grant execute on function private.signed_cash_movement(text,numeric) to service_role;

create or replace function private.p03_cash_net(org uuid,cash uuid)
returns bigint language sql stable security invoker set search_path='' as $$
 select coalesce(sum(private.signed_cash_movement(c.kind,c.amount_minor)),0)
 from core.cash_movements c where c.org_id=org and (c.id=cash or c.previous_id=cash)
$$;

do $patch$
declare
 directory text:=pg_get_functiondef('private.finance_directory(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 member text:=pg_get_functiondef('private.member_page_summary(uuid,uuid,uuid,uuid)'::regprocedure);
 old_cash text:=$old$case when kind='correction_out' then -amount else amount end$old$;
 old_debt text:=$old$from(select d.currency,sum(private.debt_remaining(org,d.id)) remaining from core.debts d
    where d.org_id=org and d.center_id=center and d.person_id=any(members) group by d.currency) x where x.remaining>0;$old$;
 new_debt text:=$new$from (
    select d.currency,sum(balance.remaining_minor) remaining from core.debts d
    cross join lateral (
     select f.remaining_minor from private.debt_balance_facts f
     where (f.org_id,f.center_id,f.id)=(d.org_id,d.center_id,d.id) offset 0
    ) balance
    where d.org_id=org and d.center_id=center and d.person_id=any(members)
    group by d.currency
   ) x where x.remaining>0;$new$;
begin
 if cardinality(string_to_array(directory,old_cash))<>2 or cardinality(string_to_array(member,old_debt))<>2 then
  raise exception 'Unexpected finance reader definition';
 end if;
 -- The directory counts postings by their own date. Reports group by the original collection.
 execute replace(directory,old_cash,'private.signed_cash_movement(kind,amount)');
 execute replace(member,old_debt,new_debt);
end$patch$;

commit;
