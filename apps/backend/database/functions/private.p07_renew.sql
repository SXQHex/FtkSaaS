CREATE OR REPLACE FUNCTION private.p07_renew(org uuid, sub_id uuid, operation_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare s core.saas_subscriptions;p core.saas_plan_versions;c core.saas_change_requests;at timestamptz:=clock_timestamp();
 period_start timestamptz;period_end timestamptz;step interval;cycles int:=0;due bigint;anchor int;
begin
 select * into s from core.saas_subscriptions where org_id=org and id=sub_id for update;
 select * into p from core.saas_plan_versions where id=s.plan_version_id;
 if not exists(select 1 from core.organizations where id=org and state='active') then return false;end if;
 select * into c from core.saas_change_requests where org_id=org and subscription_id=s.id and source_plan_id is not null
  and state='scheduled' and effective_at<=at for update;
 if c.id is not null then
  if c.source_plan_id<>s.plan_version_id or c.effective_at<>s.period_end or s.cancel_at_period_end
  then perform private.fail('INVALID_STATE_TRANSITION');end if;
  select * into p from core.saas_plan_versions where id=c.target_plan_id;
 end if;
 step:=case p.period when 'monthly' then interval '1 month' when 'yearly' then interval '1 year' else null end;
 if step is null or p.price_minor<=0 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 if s.state='pending_payment' or s.state='ended' or (s.cancel_at_period_end and s.period_end<=at) then
  period_start:=at;period_end:=at+step;cycles:=1;anchor:=extract(day from period_start at time zone 'UTC');
 elsif at<s.period_end then return false;
 else
  anchor:=private.p07_anchor_day(s);
  period_start:=s.period_end;period_end:=private.p07_next_boundary(period_start,step,anchor);cycles:=1;
  while period_end<=at loop period_start:=period_end;period_end:=private.p07_next_boundary(period_start,step,anchor);cycles:=cycles+1;if cycles>1200 then perform private.fail('POLICY_NOT_CONFIGURED');end if;end loop;
 end if;
 due:=cycles*p.price_minor;if private.p07_funds(org,p.currency)<due then return false;end if;
 perform private.p07_allocate(org,p.currency,s.id,operation_id,due);
 insert into private.p07_subscription_scope(subscription_id,period_start,anchor_day) values(s.id,period_start,anchor) on conflict(subscription_id) do update set period_start=excluded.period_start,anchor_day=excluded.anchor_day;
 update core.saas_subscriptions set plan_version_id=p.id,starts_at=period_start,period_end=period_end,grace_until=period_end+interval '7 days',
  state='active',cancel_at_period_end=false,version=version+1 where id=s.id;
 if c.id is not null then update core.saas_change_requests set state='applied',version=version+1 where id=c.id;end if;
 return true;
end$function$;
