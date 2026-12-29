CREATE OR REPLACE FUNCTION private.starter_replay_guard(op text, org uuid, reference uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare target uuid;product uuid;
begin
 if private.current_plan_name(org) is distinct from 'starter' then return;end if;
 if op='center_create_v1' then perform private.assert_center(org,reference);
 elsif op='room_save_v1' then perform private.starter_assert_selected(org,'room',reference);
 elsif op='discipline_save_v1' then perform private.starter_assert_selected(org,'discipline',reference);
 elsif op='student_activate_v1' then select person_id into target from private.person_center_relationships where org_id=org and id=reference;perform private.starter_assert_selected(org,'student',target);
 elsif op='class_save_v1' then select discipline_id into target from core.classes where org_id=org and id=reference;perform private.starter_assert_selected(org,'discipline',target);
 elsif op='product_state_set_v1' then
  select v.id into product from core.product_versions v where v.org_id=org and v.product_id=reference order by v.effective_at desc,v.created_at desc,v.id desc limit 1;
  if not coalesce(private.starter_product_allowed(org,product),false) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
elsif op='product_publish_v1' then if exists(select 1 from core.product_versions v where v.org_id=org and v.id=reference) and not private.starter_product_allowed(org,reference) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 end if;
end$function$;
