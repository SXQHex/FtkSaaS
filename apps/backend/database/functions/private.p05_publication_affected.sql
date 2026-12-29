CREATE OR REPLACE FUNCTION private.p05_publication_affected(r jsonb, org uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with bookings as(
 select v.id,v.version,v.person_id,v.center_id,'reservations'::text typ,jsonb_build_object('center_id',v.center_id,'session_id',v.session_id,'product_version_id',(select s.product_version_id from core.entitlement_allocations a join core.sales s on s.org_id=a.org_id and s.id=a.sale_id where a.org_id=org and a.reservation_id=v.id and a.state in ('reserved','consumed') order by a.created_at desc,a.id desc limit 1)) facts from core.reservations v where v.org_id=org and (v.state='active' or v.state='completed' and exists(select 1 from core.sessions s where s.org_id=org and s.id=v.session_id and s.ends_at>statement_timestamp()))
 union all select v.id,v.version,v.person_id,v.center_id,'event_registrations',jsonb_build_object('center_id',v.center_id,'event_id',v.event_id,'product_version_id',(select s.product_version_id from core.entitlement_allocations a join core.sales s on s.org_id=a.org_id and s.id=a.sale_id where a.org_id=org and a.event_registration_id=v.id and a.state in ('reserved','consumed') order by a.created_at desc,a.id desc limit 1)) from core.event_registrations v where v.org_id=org and (v.state='active' or v.state='completed' and exists(select 1 from core.events e where e.org_id=org and e.id=v.event_id and e.ends_at>statement_timestamp())))
 select coalesce(jsonb_agg(jsonb_build_object('subject',jsonb_build_object('type',b.typ,'id',b.id),'version',b.version,'person_id',b.person_id,'center_id',b.center_id) order by b.typ,b.id),'[]'::jsonb) from bookings b
 where (r#>>'{scope,kind}'='organization' or b.center_id=(r#>>'{scope,center_id}')::uuid)
 and exists(select 1 from jsonb_array_elements(r->'requirements') q where q->>'gate'='attendance' and private.p05_scope_matches(q->'scope',b.facts)
 and ((q->>'renewed_acceptance')::bool or not exists(select 1 from core.document_acceptances a join core.document_versions v on v.org_id=a.org_id and v.id=a.document_version_id where a.org_id=org and a.person_id=b.person_id and v.document_id=(r->>'document_id')::uuid and a.context->>'gate'='attendance')))
$function$;
