CREATE OR REPLACE FUNCTION private.settlement_validate(org uuid, a uuid, b uuid, currency_name text, proposal jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare line jsonb;m private.settlement_movements;al private.settlement_allocations;rec private.settlement_records;
 side text;lines jsonb;total numeric;expected numeric:=(proposal->>'amount_minor')::numeric;selected jsonb:='[]';seen text[]:=array[]::text[];
begin
 if expected<=0 or expected>9223372036854775807 then perform private.fail('VALIDATION_FAILED');end if;
 if proposal->>'kind'='correction' then
  select * into rec from private.settlement_records x where x.org_id=org and x.id=(proposal->>'original_record_id')::uuid;
  if rec.id is null then perform private.fail('NOT_FOUND');end if;
  if rec.kind='correction' then perform private.fail('VALIDATION_FAILED');end if;
  if rec.version<>(proposal->>'expected_version')::bigint then perform private.fail('PREVIEW_STALE');end if;
  if rec.currency<>currency_name or not exists(select 1 from private.settlement_requests q where q.org_id=org and q.id=rec.request_id and q.from_center_id=a and q.to_center_id=b) then perform private.fail('VALIDATION_FAILED');end if;
  for line in select e from jsonb_array_elements(proposal->'allocations') e loop
   if line->>'allocation_id'=any(seen) then perform private.fail('VALIDATION_FAILED');end if;seen:=array_append(seen,line->>'allocation_id');
   select * into al from private.settlement_allocations x where x.org_id=org and x.record_id=rec.id and x.id=(line->>'allocation_id')::uuid;
   if al.id is null then perform private.fail('NOT_FOUND');end if;
   if al.version<>(line->>'expected_version')::bigint or (line->>'amount_minor')::numeric>al.unreversed_minor then perform private.fail('PREVIEW_STALE');end if;
   if (line->>'amount_minor')::numeric<=0 then perform private.fail('VALIDATION_FAILED');end if;
   select * into m from private.settlement_movements x where x.org_id=org and x.id=al.movement_id;
   selected:=selected||jsonb_build_array(jsonb_build_object('movement_version',m.version,'allocation_id',al.id,'version',al.version,'side',al.side,'movement_id',al.movement_id,'amount_minor',line->>'amount_minor'));
  end loop;
  if rec.kind='payment' then
   select sum((e->>'amount_minor')::numeric) into total from jsonb_array_elements(selected) e;
   if total is distinct from expected then perform private.fail('VALIDATION_FAILED');end if;
  else
   foreach side in array array['debit','credit'] loop
    select sum((e->>'amount_minor')::numeric) into total from jsonb_array_elements(selected) e where e->>'side'=side;
    if total is distinct from expected then perform private.fail('VALIDATION_FAILED');end if;
   end loop;
  end if;
 else
  foreach side in array case when proposal->>'kind'='payment' then array['payment'] else array['debit','credit'] end loop
   lines:=case when side='payment' then proposal->'lines' when side='debit' then proposal->'debit_lines' else proposal->'credit_lines' end;
   total:=0;
   for line in select e from jsonb_array_elements(lines) e loop
    if line->>'movement_id'=any(seen) then perform private.fail('VALIDATION_FAILED');end if;seen:=array_append(seen,line->>'movement_id');
    select * into m from private.settlement_movements x where x.org_id=org and x.id=(line->>'movement_id')::uuid;
    if m.id is null then perform private.fail('NOT_FOUND');end if;
    if m.currency<>currency_name then perform private.fail('CURRENCY_MISMATCH');end if;
    if m.debtor_center_id<>(case when side='credit' then b else a end) or m.creditor_center_id<>(case when side='credit' then a else b end) then perform private.fail('VALIDATION_FAILED');end if;
    if m.version<>(line->>'expected_version')::bigint or (line->>'amount_minor')::numeric>m.open_minor then perform private.fail('PREVIEW_STALE');end if;
    if (line->>'amount_minor')::numeric<=0 then perform private.fail('VALIDATION_FAILED');end if;
    total:=total+(line->>'amount_minor')::numeric;
    selected:=selected||jsonb_build_array(jsonb_build_object('movement_id',m.id,'version',m.version,'side',side,'amount_minor',line->>'amount_minor'));
   end loop;
   if total<>expected then perform private.fail('VALIDATION_FAILED');end if;
  end loop;
  if proposal->>'kind'='payment' and (proposal->>'occurred_at')::timestamptz>clock_timestamp()+interval '5 minutes' then perform private.fail('VALIDATION_FAILED');end if;
 end if;
 return selected;
end$function$;
