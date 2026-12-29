CREATE OR REPLACE FUNCTION private.sale_discount_amount(org uuid, center uuid, actor uuid, product_version uuid, requested text)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare price bigint;net bigint;v jsonb;
begin
 select p.price_minor into price from core.product_versions p where p.org_id=org and p.center_id=center and p.id=product_version;
 if not exists(select 1 from core.product_versions v join core.products p on p.org_id=v.org_id and p.id=v.product_id where v.org_id=org and v.id=product_version and p.state='active') then perform private.fail('FORBIDDEN');end if;
 if price is null then perform private.fail('NOT_FOUND');end if;
 net:=coalesce(requested::bigint,price);
 if net=price then return net;end if;
 if net<0 or net>price then perform private.fail('VALIDATION_FAILED');end if;
 v:=private.sale_discount_availability(org,center,actor,price);
 if v->>'status'='permission_required' then perform private.fail('FORBIDDEN');end if;
 if v->>'status'='policy_required' then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 if net<(v->>'minimum_net_minor')::bigint then perform private.fail('FORBIDDEN');end if;
 return net;
end$function$;
