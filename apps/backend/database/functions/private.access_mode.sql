CREATE OR REPLACE FUNCTION private.access_mode(org uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.saas_subscriptions; o core.organizations;
begin
 select * into o from core.organizations where id=org;
 if not found or o.state<>'active' or o.platform_suspended then return 'closed';end if;
 select * into s from core.saas_subscriptions where org_id=org order by created_at desc,id desc limit 1;
 if not found or s.state='pending_payment' then return 'bootstrap';end if;
 if s.state in ('ended','suspended') then return 'closed';end if;
 if now()<s.period_end then return 'normal';end if;
 if s.cancel_at_period_end then return 'closed';end if;
 if now()<coalesce(s.grace_until,s.period_end+interval '7 days') then return 'grace';end if;
 return 'closed';
end$function$;
