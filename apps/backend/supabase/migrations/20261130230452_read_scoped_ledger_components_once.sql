begin;

create function private.posted_lesson_amount(kind text,amount numeric)
returns numeric language sql immutable security invoker set search_path='' as $$
 select case when $1 in ('grant','adjust_add') then $2
  when $1 in ('consume','adjust_subtract','settle_deficit') then -$2 else 0 end
$$;
revoke all on function private.posted_lesson_amount(text,numeric) from public,anon,authenticated;
grant execute on function private.posted_lesson_amount(text,numeric) to service_role;

CREATE OR REPLACE FUNCTION private.credit_effect(movement core.entitlement_movements)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE STRICT
 SET search_path TO ''
AS $function$
declare polarity integer:=1;visited uuid[]:='{}';
begin
 -- The caller already holds the posted row. Only a reversal needs its predecessor.
 while movement.kind='reverse' loop
  if movement.previous_id is null or movement.previous_id=movement.id or movement.previous_id=any(visited) then
   perform private.fail('INTEGRITY_VIOLATION');
  end if;
  visited:=array_append(visited,movement.id);
  select parent.* into movement from core.entitlement_movements parent
   where parent.org_id=movement.org_id and parent.id=movement.previous_id;
  if not found then perform private.fail('INTEGRITY_VIOLATION'); end if;
  polarity:=-polarity;
 end loop;
 return polarity*private.posted_lesson_amount(movement.kind,movement.quantity);
end
$function$;

create function private.posted_student_amount(kind text,amount numeric)
returns numeric language sql immutable security invoker set search_path='' as $$
 select case when $1 in ('surplus_add','refund_claim_add') then $2 else -$2 end
$$;
revoke all on function private.posted_student_amount(text,numeric) from public,anon,authenticated;
grant execute on function private.posted_student_amount(text,numeric) to service_role;

CREATE OR REPLACE FUNCTION private.student_credit_effect(movement core.student_credit_movements)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE STRICT
 SET search_path TO ''
AS $function$
declare polarity integer:=1;visited uuid[]:='{}';
begin
 -- The caller already holds the posted row. Only a reversal needs its predecessor.
 while movement.kind='reverse' loop
  if movement.previous_id is null or movement.previous_id=movement.id or movement.previous_id=any(visited) then
   perform private.fail('INTEGRITY_VIOLATION');
  end if;
  visited:=array_append(visited,movement.id);
  select parent.* into movement from core.student_credit_movements parent
   where parent.org_id=movement.org_id and parent.id=movement.previous_id;
  if not found then perform private.fail('INTEGRITY_VIOLATION'); end if;
  polarity:=-polarity;
 end loop;
 return polarity*private.posted_student_amount(movement.kind,movement.amount_minor);
end
$function$;

-- Ordinary postings of one kind are additive. Resolve each reversal against
-- its own predecessor before combining it with other entries.
create view private.student_credit_components with (security_invoker=true) as
 select m.org_id,m.center_id,m.person_id,m.currency,m.kind,max(m.created_at) as created_at,
  case when m.kind='reverse' then sum(private.student_credit_effect(m)) filter(where m.kind='reverse')
       else private.posted_student_amount(m.kind,sum(m.amount_minor)) end as amount
 from core.student_credit_movements m group by m.org_id,m.center_id,m.person_id,m.currency,m.kind;
revoke all on private.student_credit_components from public,anon,authenticated;
grant select on private.student_credit_components to service_role;

CREATE OR REPLACE FUNCTION private.student_credit_available(org uuid, center uuid, person uuid, currency text)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
select coalesce(sum(m.amount),0) from private.student_credit_components m
 where m.org_id=$1 and m.center_id=$2 and m.person_id=any((select private.p07_person_members($1,$3))::uuid[]) and m.currency=$4
$function$;

CREATE OR REPLACE FUNCTION private.credit_available(org uuid, sale uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with posted as (
 select case when m.kind='reverse' then sum(private.credit_effect(m)) filter(where m.kind='reverse')
             else private.posted_lesson_amount(m.kind,sum(m.quantity)) end amount
 from core.entitlement_movements m where m.org_id=$1 and m.sale_id=$2 group by m.kind
)
select coalesce((select sum(amount) from posted),0) -
 coalesce((select sum(a.quantity) from core.entitlement_allocations a where a.org_id=$1 and a.sale_id=$2 and a.state='reserved'),0)
$function$;

create or replace view private.debt_balance_facts with (security_invoker = true) as
select d.org_id, d.center_id, d.id, d.person_id, d.created_at, d.due_at, d.version, d.currency, d.sale_id,
       greatest(0::bigint, (d.amount_minor + coalesce(a.adjustment,0))::bigint
                           - coalesce(p.paid,0) + coalesce(c.claimed,0)) as remaining_minor,
       (d.amount_minor+coalesce(a.adjustment,0))::bigint as net_minor,
       coalesce(p.paid,0)::bigint as paid_minor,coalesce(c.claimed,0)::bigint as claimed_minor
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

do $migration$
declare
 source text:=pg_get_functiondef('private.p03_finance_read'::regproc);
 prior text;
begin
 prior:=$prior$private.debt_remaining(org,d.id)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance_read definition';
 end if;
 source:=replace(source,prior,$updated$d.remaining_minor$updated$);
 prior:=$prior$private.debt_net(org,d.id)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance_read definition';
 end if;
 source:=replace(source,prior,$updated$d.net_minor$updated$);
 prior:=$prior$private.debt_paid(org,d.id)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance_read definition';
 end if;
 source:=replace(source,prior,$updated$d.paid_minor$updated$);
 prior:=$prior$private.debt_claimed(org,d.id)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance_read definition';
 end if;
 source:=replace(source,prior,$updated$d.claimed_minor$updated$);
 prior:=$prior$into debts from core.debts d$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance_read definition';
 end if;
 source:=replace(source,prior,$updated$into debts from private.debt_balance_facts d$updated$);
 prior:=$prior$sum(private.student_credit_effect(m)),0) into credit from core.student_credit_movements m$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance_read definition';
 end if;
 source:=replace(source,prior,$updated$sum(m.amount),0) into credit from private.student_credit_components m$updated$);
 prior:=$prior$ members uuid[];$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance_read definition';
 end if;
 source:=replace(source,prior,$updated$ members uuid[]; own_person boolean;$updated$);
 prior:=$prior$ if not private.p07_same_person(org,target,person) and not private.is_org_reader$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance_read definition';
 end if;
 source:=replace(source,prior,$updated$ own_person:=coalesce(private.p07_same_person(org,target,person),false);
 if not own_person and not private.is_org_reader$updated$);
 prior:=$prior$ if not private.p07_same_person(org,target,person) and center is not null$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance_read definition';
 end if;
 source:=replace(source,prior,$updated$ if not own_person and center is not null$updated$);
 prior:=$prior$into debts from private.debt_balance_facts d where d.org_id=org and d.person_id=any(members) and d.currency=wanted_currency and (center is null or d.center_id=center);$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance_read definition';
 end if;
 source:=replace(source,prior,$updated$into debts from core.debts target_debt
 cross join lateral (
  select f.* from private.debt_balance_facts f
  where (f.org_id,f.center_id,f.id)=(target_debt.org_id,target_debt.center_id,target_debt.id) offset 0
 ) d
 where target_debt.org_id=org and target_debt.person_id=any(members) and target_debt.currency=wanted_currency
  and (center is null or target_debt.center_id=center);$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.finance_directory'::regproc);
 prior text;
begin
 prior:=$prior$sum(private.student_credit_effect(m)) amount
  from core.student_credit_movements m$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected finance_directory definition';
 end if;
 source:=replace(source,prior,$updated$sum(m.amount) amount
  from private.student_credit_components m$updated$);
 execute source;
end $migration$;

create index entitlement_reserved_by_sale on core.entitlement_allocations(org_id,sale_id)
 include (quantity) where state='reserved';

commit;
