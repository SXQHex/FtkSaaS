CREATE OR REPLACE FUNCTION private.subscription_billing(org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.saas_subscriptions;p core.saas_plan_versions;data jsonb;
begin
 select * into s from core.saas_subscriptions where org_id=org order by created_at desc,id desc limit 1;
 select * into p from core.saas_plan_versions where id=s.plan_version_id;
 data:=jsonb_build_object('current',private.subscription_plan_terms(p),
  'period_change_options',coalesce((select jsonb_agg(private.subscription_plan_terms(t) order by t.effective_at,t.id)
   from core.saas_plan_versions t where t.name=p.name and t.currency=p.currency and t.period<>p.period and t.effective_at<=statement_timestamp()
   and t.price_minor>0 and t.features=p.features and private.commercial_plan_limits(t.name)=private.commercial_plan_limits(p.name)),'[]'::jsonb),
  'pending_period_change',(select jsonb_build_object('id',c.id,'version',c.version,'target',private.subscription_plan_terms(t),'effective_at',c.effective_at)
   from core.saas_change_requests c join core.saas_plan_versions t on t.id=c.target_plan_id
   where c.org_id=org and c.subscription_id=s.id and c.source_plan_id is not null and c.state='scheduled'));
 return data;
end$function$;
