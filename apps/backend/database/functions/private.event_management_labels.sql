CREATE OR REPLACE FUNCTION private.event_management_labels(p_event jsonb, p_org uuid, p_center uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare room_record core.rooms; registration_labels jsonb;
 org_reader boolean:=private.is_org_reader(p_org,p_actor);
 center_manager boolean:=p_center is not null and private.is_manager(p_org,p_actor,p_center);
begin
 if p_event#>>'{venue,kind}'='internal' and p_center is not null and private.program_editor(p_org,p_actor,p_center) then
  select * into room_record from core.rooms room where room.org_id=p_org and room.center_id=p_center
   and room.id=(p_event#>>'{venue,room_id}')::uuid;
  if found then
   p_event:=p_event||jsonb_build_object('venue_room_name',room_record.name,
    'venue_active_room_name',case when room_record.state='active' and private.starter_selected(p_org,'room',room_record.id)
     then room_record.name end);
  end if;
 end if;
 if p_event?'duties' then
  p_event:=jsonb_set(p_event,'{duties}',private.page_person_names(p_event->'duties',p_org,null,p_actor,false));
 end if;
 if p_event?'registrations' and (org_reader or center_manager) then
  select coalesce(jsonb_agg(visible.item||jsonb_strip_nulls(jsonb_build_object('package_name',product.published_name))
    order by visible.position),'[]'::jsonb) into registration_labels
  from jsonb_array_elements(p_event->'registrations') with ordinality visible(item,position)
  left join core.event_registrations registration on registration.org_id=p_org
   and registration.center_id=p_center and registration.event_id=(p_event->>'id')::uuid
   and registration.id=(visible.item->>'id')::uuid
  left join lateral (
   select case when count(*)=1 then (array_agg(candidate.sale_id))[1] end sale_id
   from (
    select distinct allocation.sale_id
    from core.entitlement_allocations allocation
    where allocation.org_id=registration.org_id and allocation.event_registration_id=registration.id
    limit 2
   ) candidate
  ) legacy on registration.package_sale_id is null
  left join core.sales sale on sale.org_id=registration.org_id
   and sale.id=coalesce(registration.package_sale_id,legacy.sale_id)
   and private.p07_same_person(p_org,sale.person_id,registration.person_id)
   and private.center_accessible(p_org,sale.center_id)
   and (org_reader or (
    private.person_operational_access(p_org,p_actor,p_center,registration.person_id)
    and private.is_manager(p_org,p_actor,sale.center_id)
    and private.person_operational_access(p_org,p_actor,sale.center_id,sale.person_id)
   ))
  left join core.product_versions product on product.org_id=sale.org_id and product.id=sale.product_version_id;
  p_event:=jsonb_set(p_event,'{registrations}',registration_labels);
 end if;
 return p_event;
end$function$;
