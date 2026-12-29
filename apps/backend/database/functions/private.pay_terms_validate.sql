CREATE OR REPLACE FUNCTION private.pay_terms_validate(org uuid, terms jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare x jsonb;kinds text[];model text:=terms->>'model';
begin
 perform private.pay_components_validate(terms->'components');
 if (terms->>'minimum_minor')::numeric>9223372036854775807
  or ((terms->>'minimum_minor')::numeric>0 and not exists (
   select from jsonb_array_elements(terms->'components') c where c->>'kind' in ('per_person','percentage')
   union all select from jsonb_array_elements(terms->'package_overrides') o where jsonb_array_length(o->'components')>0
  )) then perform private.fail('VALIDATION_FAILED');end if;
 if terms#>>'{room_fee,amount_minor}' is not null and (terms#>>'{room_fee,amount_minor}')::numeric>9223372036854775807 then perform private.fail('VALIDATION_FAILED');end if;
 if terms#>>'{room_fee,basis,unit_minor}' is not null and (terms#>>'{room_fee,basis,unit_minor}')::numeric>9223372036854775807 then perform private.fail('VALIDATION_FAILED');end if;
 if terms#>>'{room_fee,kind}'='free' and (terms#>>'{room_fee,amount_minor}' is not null or terms#>>'{room_fee,rate_bps}' is not null or terms#>>'{room_fee,basis,mode}' is not null) then perform private.fail('VALIDATION_FAILED');end if;
 if terms#>>'{room_fee,kind}'='fixed' and (terms#>>'{room_fee,rate_bps}' is not null or terms#>>'{room_fee,basis,mode}' is not null) then perform private.fail('VALIDATION_FAILED');end if;
 if terms#>>'{room_fee,kind}'='percentage' and terms#>>'{room_fee,amount_minor}' is not null then perform private.fail('VALIDATION_FAILED');end if;
 select array_agg(distinct e->>'kind' order by e->>'kind') into kinds from jsonb_array_elements(terms->'components') e;
 if (model='session_fixed' and kinds<>array['session_fixed']) or (model='per_person' and kinds<>array['per_person'])
 or (model='percentage' and kinds<>array['percentage']) or (model='fixed_plus_person' and kinds<>array['per_person','session_fixed']) then perform private.fail('VALIDATION_FAILED');end if;
 if exists(select 1 from jsonb_array_elements(coalesce(terms->'package_overrides','[]')) e group by e->>'product_id' having count(*)>1) then perform private.fail('VALIDATION_FAILED');end if;
 for x in select e from jsonb_array_elements(coalesce(terms->'package_overrides','[]')) e loop
  if not exists(select 1 from core.products p where p.org_id=org and p.id=(x->>'product_id')::uuid) then perform private.fail('NOT_FOUND');end if;
  perform private.pay_components_validate(x->'components',true);
 end loop;
 if terms#>>'{room_fee,kind}'='fixed' and terms#>>'{room_fee,amount_minor}' is null then perform private.fail('VALIDATION_FAILED');end if;
 if terms#>>'{room_fee,kind}'='percentage' and (terms#>>'{room_fee,rate_bps}' is null or terms#>>'{room_fee,basis,mode}' is null
 or (terms#>>'{room_fee,basis,mode}'='fixed_unit' and terms#>>'{room_fee,basis,unit_minor}' is null)) then perform private.fail('VALIDATION_FAILED');end if;
end$function$;
