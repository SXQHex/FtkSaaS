begin;

-- Aggregate each signed movement once before it meets its parent debt.
create view private.debt_balance_facts with (security_invoker = true) as
select d.org_id, d.center_id, d.id, d.person_id, d.created_at, d.due_at, d.version, d.currency, d.sale_id,
       greatest(0::bigint, (d.amount_minor + coalesce(a.adjustment,0))::bigint
                           - coalesce(p.paid,0) + coalesce(c.claimed,0)) as remaining_minor
from core.debts d
left join (
 select org_id, center_id, debt_id,
        sum(case when direction = 'increase' then amount_minor else -amount_minor end) as adjustment
 from core.debt_adjustments group by org_id, center_id, debt_id
) a on (a.org_id,a.center_id,a.debt_id) = (d.org_id,d.center_id,d.id)
left join (
 select org_id, center_id, debt_id, sum(amount_minor)::bigint as paid
 from core.debt_allocations group by org_id, center_id, debt_id
) p on (p.org_id,p.center_id,p.debt_id) = (d.org_id,d.center_id,d.id)
left join (
 select org_id, center_id, source_debt_id,
        sum(case when kind = 'refund_claim_add' then amount_minor else -amount_minor end)::bigint as claimed
 from core.student_credit_movements
 where source_debt_id is not null and kind in ('refund_claim_add','correction_subtract')
 group by org_id, center_id, source_debt_id
) c on (c.org_id,c.center_id,c.source_debt_id) = (d.org_id,d.center_id,d.id);

revoke all on private.debt_balance_facts from public, anon, authenticated;
grant select on private.debt_balance_facts to service_role;

create or replace function private.debt_remaining(org uuid, debt uuid)
returns bigint language plpgsql stable security invoker set search_path = '' as $$
declare balance bigint;
begin
 -- The callers of this two-argument function can omit the center. Obtain it
 -- from the parent so each movement lookup uses all three foreign-key columns.
 select f.remaining_minor into balance from private.debt_balance_facts f
  where f.org_id = $1 and f.id = $2 and f.center_id = (
   select d.center_id from core.debts d where d.org_id = $1 and d.id = $2
  );
 return coalesce(balance,0::bigint);
end
$$;

do $migration$
declare
 definition text := pg_get_functiondef('private.finance_directory(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 old_debts text := $old$  select d.id,d.person_id,d.created_at,d.created_at,d.version,'debt',private.debt_remaining(org,d.id),d.currency,d.sale_id,null,d.due_at,'debts'
  from core.debts d where d.org_id=org and d.center_id=center$old$;
 new_debts text := $new$  select d.id,d.person_id,d.created_at,d.created_at,d.version,'debt',d.remaining_minor,d.currency,d.sale_id,null,d.due_at,'debts'
  from private.debt_balance_facts d where d.org_id=org and d.center_id=center$new$;
begin
 if cardinality(string_to_array(definition,old_debts)) <> 2 then
  raise exception 'Finance directory debt source changed';
 end if;
 execute replace(definition,old_debts,new_debts);
end
$migration$;

commit;
