CREATE OR REPLACE FUNCTION private.starter_claim_instructor(org uuid, center uuid, target uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare sc jsonb;sub uuid;
begin
 perform 1 from core.organizations where id=org for update;
 perform private.assert_center(org,center);
 if not exists(select 1 from core.people where org_id=org and id=target and state='active') then perform private.fail('NOT_FOUND');end if;
 perform private.assert_starter_instructor_slot(org,target);
 sc:=private.starter_scope(org);
 if sc is not null and not coalesce(private.starter_selected(org,'instructor',target),false) then
  select id into sub from core.saas_subscriptions where org_id=org order by created_at desc,id desc limit 1;
  update private.p07_subscription_scope set starter_scope=jsonb_set(sc,'{instructor_id}',to_jsonb(target::text)) where subscription_id=sub;
 end if;
end$function$;
