CREATE OR REPLACE FUNCTION private.lesson_calculation_impl(org uuid, snapshot jsonb, corrections jsonb, estimate boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare gross numeric; floor_minor numeric:=coalesce((snapshot#>>'{terms,minimum_minor}')::numeric,0);
 p jsonb;c jsonb;terms jsonb:=snapshot->'terms';parts jsonb;override_terms jsonb;fixed numeric:=0;variable numeric:=0;base numeric;amount numeric;room numeric:=0;pool numeric:=0;total numeric;occurred boolean;currency text:=terms->>'currency';n bigint:=0;entry core.attendance_entries;new_result text;charge bool;percent_total numeric:=0;participant_pool numeric;sale_pool numeric:=0;units bigint:=0;
begin
 occurred:=coalesce((snapshot->>'performed')::bool,false);
 if not coalesce((snapshot->>'performed')::bool,false) or not occurred then return jsonb_build_object('total_minor','0');end if;
 for c in select x from jsonb_array_elements(terms->'components') x where x->>'kind'='session_fixed' loop fixed:=fixed+(c->>'amount_minor')::numeric;end loop;
 for p in select x from jsonb_array_elements(snapshot->'participants') x loop
  if estimate then
   if (p->>'trial')::bool then continue;end if;
  else
  select * into entry from core.attendance_entries a where a.org_id=org and a.reservation_id=(p->>'reservation_id')::uuid;
  select z->>'result' into new_result from jsonb_array_elements(corrections) z where z->>'reservation_id'=p->>'reservation_id';
  new_result:=coalesce(new_result,entry.result);
  charge:=private.lesson_consumes(org,entry.reservation_id,new_result,entry.policy_snapshot);
  if (p->>'trial')::bool or new_result='blocked' or not charge then continue;end if;
  end if;
  n:=n+1;units:=units+(p->>'quantity')::bigint;participant_pool:=null;
  select x->'components' into override_terms from jsonb_array_elements(coalesce(terms->'package_overrides','[]')) x where x->>'product_id'=p->>'product_id';
  parts:=coalesce(override_terms,terms->'components');
  if not exists(select 1 from jsonb_array_elements(parts) z where z->>'kind'<>'session_fixed' and (z->>'entitlement_kind' is null or z->>'entitlement_kind'=p->>'kind'))
   and not exists(select 1 from jsonb_array_elements(terms->'components') z where z->>'kind'='session_fixed') then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  for c in select x from jsonb_array_elements(parts) x where x->>'kind'<>'session_fixed' and (x->>'entitlement_kind' is null or x->>'entitlement_kind'=p->>'kind') loop
   if c->>'kind'='per_person' then variable:=variable+(c->>'amount_minor')::numeric;
   else
    if (p->>'negative')::bool then base:=(p->>'unit_minor')::numeric;
    elsif c#>>'{basis,mode}'='fixed_unit' then base:=(c#>>'{basis,unit_minor}')::numeric;
    else base:=(p->>'unit_minor')::numeric;end if;
    if base is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
    if ((p->>'negative')::bool or c#>>'{basis,mode}'='sale_unit') and p->>'currency' is distinct from currency then perform private.fail('CURRENCY_MISMATCH');end if;
    amount:=base*(p->>'quantity')::numeric*(c->>'rate_bps')::numeric/10000;variable:=variable+amount;percent_total:=percent_total+amount;participant_pool:=base;
   end if;
  end loop;
  if terms#>>'{room_fee,kind}'='percentage' and terms#>>'{room_fee,basis,mode}'='sale_unit' then
   if p->>'unit_minor' is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
   if p->>'currency' is distinct from currency then perform private.fail('CURRENCY_MISMATCH');end if;
  end if;
  if participant_pool is null and p->>'unit_minor' is not null and terms#>>'{room_fee,kind}'<>'free' and terms#>>'{room_fee,order}'='before_instructor_share' and p->>'currency' is distinct from currency then perform private.fail('CURRENCY_MISMATCH');end if;
  sale_pool:=sale_pool+coalesce((p->>'unit_minor')::numeric,0)*(p->>'quantity')::numeric;
  pool:=pool+coalesce(participant_pool,(p->>'unit_minor')::numeric,0)*(p->>'quantity')::numeric;
 end loop;
 if terms#>>'{room_fee,kind}'='fixed' then room:=(terms#>>'{room_fee,amount_minor}')::numeric;
 elsif terms#>>'{room_fee,kind}'='percentage' then
  if terms#>>'{room_fee,basis,mode}'='fixed_unit' then base:=(terms#>>'{room_fee,basis,unit_minor}')::numeric*units;else base:=sale_pool;end if;
  room:=base*(terms#>>'{room_fee,rate_bps}')::numeric/10000;
 end if;
 gross:=variable;
 if room>0 and terms#>>'{room_fee,order}'='before_instructor_share' then
  if pool<=0 and percent_total<>0 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  variable:=variable-case when pool>0 then room*percent_total/pool else 0 end;
 elsif room>0 then variable:=variable-room;end if;
 total:=fixed+variable;
 if floor_minor>0 then total:=greatest(total,floor_minor);end if;
 if total<0 or total>9223372036854775807 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 return jsonb_build_object('fixed_minor',fixed::text,'person_minor',round(gross-percent_total)::text,
  'percentage_minor',round(percent_total)::text,'room_deduction_minor',(round(gross)-round(variable))::text,
  'minimum_minor',floor_minor::text,'top_up_minor',(round(total)-round(fixed+variable))::text,
  'total_minor',round(total)::text);
end$function$;
