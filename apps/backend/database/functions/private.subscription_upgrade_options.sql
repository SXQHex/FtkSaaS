CREATE OR REPLACE FUNCTION private.subscription_upgrade_options(org uuid, person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.saas_subscriptions;p core.saas_plan_versions;result jsonb;
begin
 if person is distinct from (select owner_person_id from core.organizations where id=org) then return '[]'::jsonb;end if;
 select * into s from core.saas_subscriptions where org_id=org order by created_at desc,id desc limit 1;
 if s.id is null or s.starts_at is null or s.period_end is null or s.state in ('pending_payment','ended')
  or (s.cancel_at_period_end and s.period_end<=statement_timestamp())
  or exists(select 1 from core.saas_change_requests where org_id=org and state='scheduled' and source_plan_id is not null) then return '[]'::jsonb;end if;
 select * into p from core.saas_plan_versions where id=s.plan_version_id;
 select coalesce(jsonb_agg(jsonb_build_object('plan',t.name,'target',private.subscription_plan_terms(t)) order by private.p07_plan_rank(t.name),t.effective_at,t.id),'[]'::jsonb) into result
 from core.saas_plan_versions t where t.effective_at<=statement_timestamp() and t.period=p.period and t.currency=p.currency and t.price_minor>0 and t.price_minor>=p.price_minor
  and private.p07_plan_rank(t.name)>private.p07_plan_rank(p.name) and private.plan_on_sale(t.name);
 return result;
end$function$;
