CREATE OR REPLACE FUNCTION private.lesson_obligation(org uuid, reservation uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('reservation_id',v.id,'session_id',v.session_id,'person_id',v.person_id,'subscriber_number',private.subscriber_number(org,v.person_id),'existing_version',v.version,
 'source_sale_id',v.source_sale_id,
 'allocation_ids',coalesce((select jsonb_agg(a.id order by a.id) from core.entitlement_allocations a where a.org_id=org and a.reservation_id=v.id and a.state in('reserved','consumed')),'[]'::jsonb),
 'deficit_ids',coalesce((select jsonb_agg(a.id order by a.id) from core.credit_deficits a where a.org_id=org and a.reservation_id=v.id and a.state in('reserved','consumed')),'[]'::jsonb),
 'quantity',coalesce((select sum(a.quantity) from core.entitlement_allocations a where a.org_id=org and a.reservation_id=v.id and a.state in('reserved','consumed')),0)+coalesce((select sum(a.quantity) from core.credit_deficits a where a.org_id=org and a.reservation_id=v.id and a.state in('reserved','consumed')),0))
 from core.reservations v where v.org_id=org and v.id=reservation
$function$;
