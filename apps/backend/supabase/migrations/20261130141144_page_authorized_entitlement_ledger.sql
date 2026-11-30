begin;

create function private.entitlement_ledger_item(m core.entitlement_movements)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
  'id',m.id,'created_at',m.created_at,'kind',m.kind,'quantity',m.quantity,
  'balance_delta',private.credit_effect(m.org_id,m.id),'previous_id',m.previous_id,
  'source',case when m.reservation_id is not null then jsonb_build_object('type','reservations','id',m.reservation_id)
    when m.event_registration_id is not null then jsonb_build_object('type','event_registrations','id',m.event_registration_id)
    else jsonb_build_object('type','sales','id',m.sale_id) end)
$$;

create or replace function private.purchased_rights_before_purchase_summary(r jsonb,org uuid,actor uuid,center uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 result jsonb;ledger jsonb; sale uuid:=(r->>'ledger_sale_id')::uuid;
 at_time timestamptz:=clock_timestamp(); bounds private.offset_page_cursor;
begin
 result:=private.purchased_rights_before_ledger(r,org,actor,center);
 if sale is null then
  if r?'ledger_page' then perform private.fail('VALIDATION_FAILED');end if;
  return result;
 end if;
 if not r?'ledger_page' then perform private.fail('VALIDATION_FAILED');end if;
 if not exists(select 1 from jsonb_array_elements(result) x where (x->>'sale_id')::uuid=sale) then
  perform private.fail('NOT_FOUND');
 end if;
 bounds:=private.offset_page_bounds(r->'ledger_page',md5(jsonb_build_object('actor',actor,'request',r-'request_id'-'ledger_page')::text));
 with movements as materialized (
  select m as movement, m.created_at, m.id,
   case when bounds.legacy then private.entitlement_ledger_item(m) end as legacy_item
  from core.entitlement_movements m where m.org_id=org and m.sale_id=sale
 ), selected as (
  select * from movements order by created_at,id limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from movements)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(coalesce(legacy_item,private.entitlement_ledger_item(movement)) order by created_at,id),'[]') from selected),
  bounds,size.n,
  -- Movements and their reversal ancestors are append-only. Ordered, fixed-width
  -- IDs identify every visible row, including changes past the current page.
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(uuid_send(id),''::bytea order by created_at,id),''::bytea)),'hex') from movements) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(legacy_item order by created_at,id),'[]')::text) from movements) end,
  at_time) into ledger from size;
 select jsonb_agg(case when (x->>'sale_id')::uuid=sale then x||jsonb_build_object('movements',ledger) else x end order by n)
 into result from jsonb_array_elements(result) with ordinality a(x,n);
 return result;
end$$;

revoke all on function private.entitlement_ledger_item(core.entitlement_movements) from public,anon,authenticated;
grant execute on function private.entitlement_ledger_item(core.entitlement_movements) to service_role;

commit;
