CREATE OR REPLACE FUNCTION private.event_registration_payment(org uuid, center uuid, actor uuid, event uuid, registration uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare v core.event_registrations;debts jsonb;empty jsonb:=jsonb_build_object('amount_minor',null,'currency',null,'net_minor',null,'paid_minor',null,'remaining_minor',null,'credited_minor',null,'cancelled_minor',null,'debts','[]'::jsonb);result jsonb;
begin
 select * into v from core.event_registrations where org_id=org and center_id=center and event_id=event and id=registration;
 if v.id is null then perform private.fail('NOT_FOUND');end if;
 if not (private.is_manager(org,actor,center) or private.is_org_reader(org,actor) or private.staff_grant(org,actor,center,'event.manage') or private.event_assignee(org,actor,event) or private.p07_same_person(org,actor,v.person_id))
  or not (private.is_manager(org,actor,center) or private.is_org_reader(org,actor) or private.staff_grant(org,actor,center,'finance.collect') or private.p07_same_person(org,actor,v.person_id)) then return empty||'{"status":"restricted"}';end if;
 perform private.require_feature(org,'F29');
 if exists(select 1 from private.event_registration_debts(org,center,v.id) d where d.currency<>v.currency) then perform private.fail('INTEGRITY_VIOLATION');end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'version',d.version,'preparation_id',(
   select p.id from core.event_payment_preparations p where p.org_id=org and p.center_id=center and p.event_id=event and p.registration_id=v.id and p.debt_id=d.id and private.p07_same_person(org,p.person_id,v.person_id)),
  'currency',d.currency,'amount_minor',d.amount_minor::text,'net_minor',private.debt_net(org,d.id)::text,'paid_minor',private.debt_paid(org,d.id)::text,
  'remaining_minor',private.debt_remaining(org,d.id)::text,'credited_minor',private.debt_claimed(org,d.id)::text,
  'cancelled_minor',coalesce((select sum(case when a.direction='decrease' then a.amount_minor else -a.amount_minor end) from core.debt_adjustments a
   join core.operation_receipts o on o.org_id=a.org_id and o.id=a.operation_id where a.org_id=org and a.center_id=center and a.debt_id=d.id
    and o.operation in ('event_registration_cancel_v1','event_cancel_apply_v1')),0)::text) order by d.id),'[]') into debts
  from private.event_registration_debts(org,center,v.id) d;
 if jsonb_array_length(debts)=0 then
  if v.amount_minor<>0 then return empty||jsonb_build_object('status','missing','amount_minor',v.amount_minor::text,'currency',v.currency);end if;
  return empty||jsonb_build_object('status','no_cash_due','amount_minor','0','currency',v.currency,'net_minor','0','paid_minor','0','remaining_minor','0','credited_minor','0','cancelled_minor','0');
 end if;
 select jsonb_build_object('status','available','amount_minor',v.amount_minor::text,'currency',v.currency,'debts',debts,
  'net_minor',sum((d->>'net_minor')::numeric)::text,'paid_minor',sum((d->>'paid_minor')::numeric)::text,'remaining_minor',sum((d->>'remaining_minor')::numeric)::text,
  'credited_minor',sum((d->>'credited_minor')::numeric)::text,'cancelled_minor',sum((d->>'cancelled_minor')::numeric)::text) into result from jsonb_array_elements(debts) d;
 return result;
end$function$;
