CREATE OR REPLACE FUNCTION private.preparation_eligibility(org uuid, event uuid, target uuid, preparation uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare p core.event_payment_preparations;e core.events;d core.debts;
begin
 select * into e from core.events where org_id=org and id=event;
 if e.terms->>'package_usage'='eligibility_only' and ((e.terms->>'fee_minor')::bigint=0 or (preparation is null and private.event_package_eligible(org,event,target,e.terms))) then
  if preparation is not null then return 'VALIDATION_FAILED';end if;
  return null;
 end if;
 if preparation is null then
  if exists(select 1 from core.event_payment_preparations existing where existing.org_id=org and existing.event_id=event and private.p07_same_person(org,existing.person_id,target) and existing.state='prepared') then return 'ENTITLEMENT_UNAVAILABLE';end if;
  if (e.terms->>'full_payment_required')::bool and (e.terms->>'fee_minor')::bigint>0 then return 'ENTITLEMENT_UNAVAILABLE';end if;return null;
 end if;
 select * into p from core.event_payment_preparations where org_id=org and center_id=e.center_id and event_id=event and private.p07_same_person(org,person_id,target) and id=preparation;
 if not found then return 'NOT_FOUND';end if;
 if p.state<>'prepared' then return 'INVALID_STATE_TRANSITION';end if;
 select * into d from core.debts where org_id=org and id=p.debt_id;
 -- Recheck the current obligation against its explicitly linked allocations; no client-paid flag.
 if private.debt_remaining(org,d.id)>0 then return 'ENTITLEMENT_UNAVAILABLE';end if;
 return null;
end$function$;
