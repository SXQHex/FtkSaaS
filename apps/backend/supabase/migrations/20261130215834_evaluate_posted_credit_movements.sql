begin;

create function private.credit_effect(movement core.entitlement_movements) returns bigint
language plpgsql stable strict security invoker set search_path='' as $$
declare polarity integer:=1;visited uuid[]:='{}';
begin
 -- The caller already holds the posted row. Only a reversal needs its predecessor.
 while movement.kind='reverse' loop
  if movement.previous_id is null or movement.previous_id=movement.id or movement.previous_id=any(visited) then
   perform private.fail('INTEGRITY_VIOLATION');
  end if;
  visited:=array_append(visited,movement.id);
  select parent.* into movement from core.entitlement_movements parent
   where parent.org_id=movement.org_id and parent.id=movement.previous_id;
  if not found then perform private.fail('INTEGRITY_VIOLATION'); end if;
  polarity:=-polarity;
 end loop;
 return polarity*(case when movement.kind in ('grant','adjust_add') then movement.quantity
  when movement.kind in ('consume','adjust_subtract','settle_deficit') then -movement.quantity else 0 end);
end $$;
revoke all on function private.credit_effect(core.entitlement_movements) from public,anon,authenticated;
grant execute on function private.credit_effect(core.entitlement_movements) to service_role;

CREATE OR REPLACE FUNCTION private.credit_effect(org uuid, movement uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare posted core.entitlement_movements;
begin
 select m.* into posted from core.entitlement_movements m where m.org_id=$1 and m.id=$2;
 if not found then perform private.fail('INTEGRITY_VIOLATION'); end if;
 return private.credit_effect(posted);
end
$function$;

create function private.student_credit_effect(movement core.student_credit_movements) returns bigint
language plpgsql stable strict security invoker set search_path='' as $$
declare polarity integer:=1;visited uuid[]:='{}';
begin
 -- The caller already holds the posted row. Only a reversal needs its predecessor.
 while movement.kind='reverse' loop
  if movement.previous_id is null or movement.previous_id=movement.id or movement.previous_id=any(visited) then
   perform private.fail('INTEGRITY_VIOLATION');
  end if;
  visited:=array_append(visited,movement.id);
  select parent.* into movement from core.student_credit_movements parent
   where parent.org_id=movement.org_id and parent.id=movement.previous_id;
  if not found then perform private.fail('INTEGRITY_VIOLATION'); end if;
  polarity:=-polarity;
 end loop;
 return polarity*(case when movement.kind in ('surplus_add','refund_claim_add') then movement.amount_minor else -movement.amount_minor end);
end $$;
revoke all on function private.student_credit_effect(core.student_credit_movements) from public,anon,authenticated;
grant execute on function private.student_credit_effect(core.student_credit_movements) to service_role;

CREATE OR REPLACE FUNCTION private.student_credit_effect(org uuid, movement uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare posted core.student_credit_movements;
begin
 select m.* into posted from core.student_credit_movements m where m.org_id=$1 and m.id=$2;
 if not found then perform private.fail('INTEGRITY_VIOLATION'); end if;
 return private.student_credit_effect(posted);
end
$function$;

CREATE OR REPLACE FUNCTION private.credit_available(org uuid, sale uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce((select sum(private.credit_effect(m)) from core.entitlement_movements m where m.org_id=org and m.sale_id=sale),0)
 -coalesce((select sum(a.quantity) from core.entitlement_allocations a where a.org_id=org and a.sale_id=sale and a.state='reserved'),0)
$function$;

CREATE OR REPLACE FUNCTION private.entitlement_ledger_item(m core.entitlement_movements)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object(
  'id',m.id,'created_at',m.created_at,'kind',m.kind,'quantity',m.quantity,
  'balance_delta',private.credit_effect(m),'previous_id',m.previous_id,
  'source',case when m.reservation_id is not null then jsonb_build_object('type','reservations','id',m.reservation_id)
    when m.event_registration_id is not null then jsonb_build_object('type','event_registrations','id',m.event_registration_id)
    else jsonb_build_object('type','sales','id',m.sale_id) end)
$function$;

do $migration$
declare
 source text:=pg_get_functiondef('private.purchased_rights_before_ledger'::regproc);
 prior text;
begin
 prior:=$prior$private.credit_effect(org,m.id)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected purchased_rights_before_ledger definition';
 end if;
 source:=replace(source,prior,$updated$private.credit_effect(m)$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.reservation_source_summary'::regproc);
 prior text;
begin
 prior:=$prior$private.credit_effect(org,x.id)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected reservation_source_summary definition';
 end if;
 source:=replace(source,prior,$updated$private.credit_effect(x)$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.finance_directory'::regproc);
 prior text;
begin
 prior:=$prior$private.student_credit_effect(org,m.id)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected finance_directory definition';
 end if;
 source:=replace(source,prior,$updated$private.student_credit_effect(m)$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p03_collection_effects'::regproc);
 prior text;
begin
 prior:=$prior$private.student_credit_effect(org,m.id)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_collection_effects definition';
 end if;
 source:=replace(source,prior,$updated$private.student_credit_effect(m)$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p03_finance'::regproc);
 prior text;
begin
 prior:=$prior$private.student_credit_effect(org,m.id)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p03_finance definition';
 end if;
 source:=replace(source,prior,$updated$private.student_credit_effect(m)$updated$);
 execute source;
end $migration$;

CREATE OR REPLACE FUNCTION private.student_credit_available(org uuid, center uuid, person uuid, currency text)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
select coalesce(sum(private.student_credit_effect(m)),0) from core.student_credit_movements m
 where m.org_id=$1 and m.center_id=$2 and m.person_id=any((select private.p07_person_members($1,$3))::uuid[]) and m.currency=$4
$function$;

CREATE OR REPLACE FUNCTION private.p03_finance_read(r jsonb, org uuid, center uuid, account uuid, person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare target uuid:=(r->>'person_id')::uuid;wanted_currency text:=r->>'currency';lim int:=coalesce((r#>>'{page,limit}')::int,50);sorting text:=coalesce(r#>>'{page,sort}','created_at_asc');
 scope text:=md5(jsonb_build_object('actor',account,'org',org,'center',center,'person',target,'currency',wanted_currency,'sort',sorting)::text);
 cur jsonb;last_at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();items jsonb;debts jsonb;token text;credit bigint; members uuid[];
begin
 if lim<1 or lim>200 or sorting not in ('created_at_asc','created_at_desc') then perform private.fail('VALIDATION_FAILED');end if;
 if not exists(select 1 from core.people where org_id=org and id=target) then perform private.fail('NOT_FOUND');end if;
 if not private.p07_same_person(org,target,person) and not private.is_org_reader(org,person) and not (center is not null and (private.is_manager(org,person,center))) then perform private.fail('FORBIDDEN');end if;
 members:=private.p07_person_members(org,target);
 if not private.p07_same_person(org,target,person) and center is not null and not exists(select 1 from private.person_center_relationships x where x.org_id=org and x.center_id=center and x.person_id=any(members)) then perform private.fail('NOT_FOUND');end if;
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from scope or cur->>'at' is null or cur->>'id' is null or cur->>'as_of' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if not isfinite(last_at) or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'due_at',d.due_at,'remaining_minor',private.debt_remaining(org,d.id)::text,
 'center_id',d.center_id,'version',d.version,'net_minor',private.debt_net(org,d.id)::text,'paid_minor',private.debt_paid(org,d.id)::text,'claimed_minor',private.debt_claimed(org,d.id)::text) order by d.due_at,d.id),'[]'::jsonb)
 into debts from core.debts d where d.org_id=org and d.person_id=any(members) and d.currency=wanted_currency and (center is null or d.center_id=center);
 select coalesce(sum(private.student_credit_effect(m)),0) into credit from core.student_credit_movements m where m.org_id=org and m.person_id=any(members) and m.currency=wanted_currency and (center is null or m.center_id=center);
 select coalesce(jsonb_agg(q.data order by case when sorting='created_at_asc' then q.at end,case when sorting='created_at_desc' then q.at end desc,
 case when sorting='created_at_asc' then q.id end,case when sorting='created_at_desc' then q.id end desc),'[]'::jsonb) into items from(
 select c.created_at at,c.id,jsonb_build_object('id',c.id,'kind',c.kind,'amount_minor',c.amount_minor::text,'currency',c.currency,'occurred_at',c.occurred_at,
 'center_id',c.center_id,'previous_id',c.previous_id,'version',c.version,'payment',c.payment,'_at',c.created_at) data from core.cash_movements c
 where c.org_id=org and c.person_id=any(members) and c.currency=wanted_currency and (center is null or c.center_id=center) and c.created_at<=asof
 and (cur is null or (sorting='created_at_asc' and (c.created_at,c.id)>(last_at,last_id)) or (sorting='created_at_desc' and (c.created_at,c.id)<(last_at,last_id)))
 order by case when sorting='created_at_asc' then c.created_at end,case when sorting='created_at_desc' then c.created_at end desc,
 case when sorting='created_at_asc' then c.id end,case when sorting='created_at_desc' then c.id end desc limit lim+1) q;
 if jsonb_array_length(items)>lim then items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',scope,'at',items->-1->'_at','id',items->-1->'id','as_of',asof)::text,'utf8'),'hex');end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality t(x,n);
 return jsonb_build_object('person_id',target,'subscriber_number',private.subscriber_number(org,target),'currency',wanted_currency,'debts',debts,'credit_available_minor',credit::text,'movements',jsonb_build_object('items',items,'next_cursor',token,'as_of',asof));
end$function$;

commit;
