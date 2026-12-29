CREATE OR REPLACE FUNCTION private.p02_refund_quote(org uuid, sale_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.sales;p core.product_versions;consumed bigint;granted bigint;unused bigint;calculated bigint:=0;part bigint;remaining bigint;credit bigint:=0;decrease bigint:=0;d core.debts;local_day date;elapsed int;frozen int;details jsonb:='[]';
begin
 select * into s from core.sales where org_id=org and id=sale_id;
 select * into p from core.product_versions where org_id=org and id=s.product_version_id;
 select coalesce(sum(quantity),0) into consumed from core.entitlement_allocations where org_id=org and sale_id=s.id and state='consumed';
 select coalesce(sum(case when kind in ('grant','adjust_add') then quantity when kind='adjust_subtract' then -quantity else 0 end),0) into granted from core.entitlement_movements em where em.org_id=org and em.sale_id=s.id
 and not (em.kind='adjust_subtract' and exists(select 1 from core.operation_receipts rr where rr.org_id=org and rr.id=em.operation_id and rr.operation in ('sale_terminate_apply_v1','sale_change_apply_v1')));
 if p.refund_method='credit_ratio' then
  if p.kind<>'credits' or p.credits<=0 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  unused:=greatest(0,least(p.credits-consumed,granted-consumed));calculated:=round(s.net_minor::numeric*unused/p.credits)::bigint;
 elsif p.refund_method='used_at_unit_price' then
  if p.refund_terms->>'used_unit_minor' is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  calculated:=greatest(0,s.net_minor::numeric-consumed*(p.refund_terms->>'used_unit_minor')::numeric)::bigint;
 elsif p.refund_method='time_ratio' then
  if s.paid_days<=0 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  local_day:=(clock_timestamp() at time zone s.timezone)::date;
  select coalesce(sum(greatest(0,least(local_day,(coalesce(f.actual_end,f.planned_end) at time zone s.timezone)::date)-greatest(s.start_date,(f.starts_at at time zone s.timezone)::date))),0)::int into frozen from core.freezes f where f.org_id=org and f.sale_id=s.id and f.state<>'cancelled';
  elapsed:=greatest(0,least(s.paid_days,local_day-s.start_date-frozen));unused:=s.paid_days-elapsed;
  calculated:=round(s.net_minor::numeric*unused/s.paid_days)::bigint;
 elsif p.refund_method<>'none' then perform private.fail('POLICY_NOT_CONFIGURED');end if;

 calculated:=greatest(0,calculated-coalesce((select (x.quote->>'calculated_minor')::bigint from private.p02_sale_settlements x where x.org_id=org and x.sale_id=s.id),0)
 -coalesce((select (x.quote->>'calculated_minor')::bigint from private.p03_sale_refunds x where x.org_id=org and x.sale_id=s.id),0));

 if exists(select 1 from private.p02_sale_settlements x where x.org_id=org and x.sale_id=s.id)
 or exists(select 1 from private.p03_sale_refunds x where x.org_id=org and x.sale_id=s.id) then calculated:=0;end if;
 remaining:=calculated;
 for d in select * from core.debts where org_id=org and sale_id=s.id order by created_at,id loop
  part:=least(remaining,greatest(0,private.debt_net(org,d.id)));
  if part>0 then
   decrease:=decrease+part;credit:=credit+greatest(0,private.debt_paid(org,d.id)-(private.debt_net(org,d.id)-part)-private.debt_claimed(org,d.id));
   details:=details||jsonb_build_array(jsonb_build_object('debt_id',d.id,'reduction_minor',part::text));remaining:=remaining-part;
  end if;
 end loop;
 return jsonb_build_object('method',p.refund_method,'calculated_minor',calculated::text,'debt_reduction_minor',decrease::text,'credit_added_minor',credit::text,'currency',s.currency,'consumed',consumed,'unused',coalesce(unused,0),'paid_days',s.paid_days,'debts',details);
end$function$;
