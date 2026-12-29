CREATE OR REPLACE FUNCTION private.sale_discount_availability(org uuid, center uuid, actor uuid, price bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare upper_percent integer; floor_minor bigint;
begin
 if not private.is_manager(org,actor,center) or not exists(select 1 from core.permission_overrides p where p.org_id=org and p.center_id=center
   and p.person_id=actor and p.permission='sale.discount' and p.enabled) then return jsonb_build_object('status','permission_required');end if;
 select (p.value->>'value')::integer into upper_percent from private.policy_at(org,null,'sale_discount_percent_upper',clock_timestamp()) p;
 if upper_percent is null or upper_percent not between 0 and 100 then return jsonb_build_object('status','policy_required');end if;
 floor_minor:=ceil(price::numeric*(100-upper_percent)/100)::bigint;
 return jsonb_build_object('status',case when floor_minor<price then 'available' else 'no_discount' end,'minimum_net_minor',floor_minor::text);
end $function$;
