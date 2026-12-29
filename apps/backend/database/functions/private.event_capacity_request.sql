CREATE OR REPLACE FUNCTION private.event_capacity_request(org uuid, center uuid, r jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare error text;n bigint:=(r#>>'{capacity,nominal}')::bigint;m bigint:=(r#>>'{capacity,maximum}')::bigint;
begin
 if r#>>'{capacity,kind}'='unlimited' then
  if r#>>'{venue,kind}'='internal' then perform private.fail('VALIDATION_FAILED');end if;
 elsif n is null or m is null or n<0 or n>m then perform private.fail('VALIDATION_FAILED');end if;
 error:=private.event_capacity_error(org,center,r->'venue',m);
 if error is not null then perform private.fail(error);end if;
 if r#>>'{terms,package_usage}'='eligibility_only' and jsonb_array_length(r#>'{terms,allowed_product_version_ids}')=0 then perform private.fail('VALIDATION_FAILED');end if;
end$function$;
