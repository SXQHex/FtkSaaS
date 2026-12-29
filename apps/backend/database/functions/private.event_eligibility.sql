CREATE OR REPLACE FUNCTION private.event_eligibility(org uuid, event uuid, target uuid, source uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare e core.events;s core.sales;capacity_error text;
begin
 select * into e from core.events where org_id=org and id=event;
 if not found then return 'NOT_FOUND';end if;
 if e.state<>'published' then return 'INVALID_STATE_TRANSITION';end if;
 if not exists(select 1 from private.person_center_relationships where org_id=org and center_id=e.center_id and private.p07_same_person(org,person_id,target) and kind='student' and state='active') then return 'OPEN_OPERATIONS_EXIST';end if;
 if exists(select 1 from core.event_assignments where org_id=org and event_id=event and private.p07_same_person(org,person_id,target) and duty='assistant') then return 'ASSISTANT_PARTICIPANT_CONFLICT';end if;
 if exists(select 1 from core.event_registrations where org_id=org and event_id=event and private.p07_same_person(org,person_id,target) and state='active') then return 'RESERVATION_EXISTS';end if;
 capacity_error:=private.event_capacity_error(org,e.center_id,e.venue,e.maximum);
 if capacity_error is not null then return capacity_error;end if;
 if (select count(*) from core.event_registrations where org_id=org and event_id=event and state='active')>=e.nominal then return 'CAPACITY_FULL';end if;
 if e.terms->>'package_usage'='eligibility_only' then
  if private.event_package_eligible(org,event,target,e.terms,source) then return null;end if;
  if source is not null or (e.terms->>'fee_minor')::bigint=0 then return 'ENTITLEMENT_UNAVAILABLE';end if;
 end if;
 if source is null then
  return null;
 end if;
 select * into s from core.sales where org_id=org and id=source and private.p07_same_person(org,person_id,target);
 if not found then return 'NOT_FOUND';end if;
 if not private.event_package_scope_matches(org,event,s.product_version_id) or not e.terms->'allowed_product_version_ids' @> to_jsonb(array[s.product_version_id::text]) then return 'CLASS_ACCESS_DENIED';end if;
 if private.available_for(org,s.id,e.starts_at)<1 then return 'ENTITLEMENT_UNAVAILABLE';end if;
 if coalesce((e.terms->>'full_payment_required')::bool,false) and exists(select 1 from core.debts d where d.org_id=org and d.sale_id=s.id and private.debt_remaining(org,d.id)>0) then return 'ENTITLEMENT_UNAVAILABLE';end if;
 return null;
end$function$;
