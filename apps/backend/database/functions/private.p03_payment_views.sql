CREATE OR REPLACE FUNCTION private.p03_payment_views(org uuid, earning uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'version',private.p03_payment_version(org,p.id),'amount_minor',p.amount_minor::text,
 'net_minor',private.p03_payment_net(org,p.id)::text,'currency',p.currency,'occurred_at',p.occurred_at,'method',p.payment_details->>'method',
 'corrections',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'previous_id',q.previous_id,'direction',q.direction,'amount_minor',q.amount_minor::text,'occurred_at',q.occurred_at,'reason',q.reason,'method',q.payment_details->>'method') order by q.created_at,q.id)
 from core.instructor_payments q where q.org_id=org and q.previous_id=p.id),'[]'::jsonb)) order by p.created_at,p.id),'[]'::jsonb)
 from core.instructor_payments p where p.org_id=org and p.previous_id is null and exists(select 1 from core.earning_allocations a where a.org_id=org and a.payment_id=p.id and a.earning_id=earning)
$function$;
