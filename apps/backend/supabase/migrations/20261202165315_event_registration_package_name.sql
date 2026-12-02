begin;

alter table core.event_registrations add column package_sale_id uuid;
alter table core.event_registrations
 add constraint event_registration_package_sale_fk foreign key (org_id,package_sale_id)
 references core.sales(org_id,id) on delete set null (package_sale_id);
create index event_registration_package_sale on core.event_registrations(org_id,package_sale_id)
 where package_sale_id is not null;

-- The same candidate set decides eligibility and the registration's optional source.
create function private.event_eligible_package_sales(org uuid,event uuid,target uuid,p_terms jsonb,source uuid)
returns setof uuid language sql stable security invoker set search_path='' as $$
 select s.id from core.sales s join core.events e on e.org_id=s.org_id and e.id=event
 where s.org_id=org and s.person_id=target and (source is null or s.id=source)
 and p_terms->'allowed_product_version_ids' @> to_jsonb(array[s.product_version_id::text])
 and private.event_package_scope_matches(org,event,s.product_version_id)
 and private.event_package_scope_matches(org,event,s.product_version_id,'lesson')
 and private.sale_active_at(s,e.starts_at)
 and (not coalesce((p_terms->>'full_payment_required')::bool,false) or not exists(
  select from core.debts d where d.org_id=org and d.sale_id=s.id and private.debt_remaining(org,d.id)>0
 ))
$$;

create or replace function private.event_package_eligible(org uuid,event uuid,target uuid,p_terms jsonb,source uuid default null)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select from private.event_eligible_package_sales(org,event,target,p_terms,source))
$$;

do $migration$
declare
 body text:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 anchor constant text:=$old$   insert into core.event_registrations(id,org_id,center_id,event_id,person_id,amount_minor,currency,terms_hash,state,attendance_result,terms_snapshot)
   values(record_id,org,center,e.id,target,amount,terms->>'currency',encode(extensions.digest(terms::text,'sha256'),'hex'),'active','unmarked',terms);$old$;
begin
 if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Event package registration anchor changed';end if;
 execute replace(body,anchor,$new$   insert into core.event_registrations(id,org_id,center_id,event_id,person_id,amount_minor,currency,terms_hash,state,attendance_result,terms_snapshot,package_sale_id)
   values(record_id,org,center,e.id,target,amount,terms->>'currency',encode(extensions.digest(terms::text,'sha256'),'hex'),'active','unmarked',terms,
    coalesce((r->>'sale_id')::uuid,case when terms->>'package_usage'='eligibility_only' then (
     select case when count(*)=1 then (array_agg(candidate.sale_id))[1] end
     from (select sale_id from private.event_eligible_package_sales(org,e.id,target,terms,null) sale_id limit 2) candidate
    ) end));$new$);
end$migration$;

create or replace function private.event_management_labels(p_event jsonb,p_org uuid,p_center uuid,p_actor uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare room_record core.rooms; registration_labels jsonb;
 org_reader boolean:=private.is_org_reader(p_org,p_actor);
 center_manager boolean:=p_center is not null and private.is_manager(p_org,p_actor,p_center);
begin
 if p_event#>>'{venue,kind}'='internal' and center_manager then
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
end$$;

revoke all on function private.event_eligible_package_sales(uuid,uuid,uuid,jsonb,uuid) from public,anon,authenticated;
grant execute on function private.event_eligible_package_sales(uuid,uuid,uuid,jsonb,uuid) to service_role;

commit;
