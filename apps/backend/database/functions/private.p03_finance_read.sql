CREATE OR REPLACE FUNCTION private.p03_finance_read(r jsonb, org uuid, center uuid, account uuid, person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare target uuid:=(r->>'person_id')::uuid;wanted_currency text:=r->>'currency';lim int:=coalesce((r#>>'{page,limit}')::int,50);sorting text:=coalesce(r#>>'{page,sort}','created_at_asc');
 scope text:=md5(jsonb_build_object('actor',account,'org',org,'center',center,'person',target,'currency',wanted_currency,'sort',sorting)::text);
 cur jsonb;last_at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();items jsonb;debts jsonb;token text;credit bigint; members uuid[]; own_person boolean;
begin
 if lim<1 or lim>200 or sorting not in ('created_at_asc','created_at_desc') then perform private.fail('VALIDATION_FAILED');end if;
 if not exists(select 1 from core.people where org_id=org and id=target) then perform private.fail('NOT_FOUND');end if;
 own_person:=coalesce(private.p07_same_person(org,target,person),false);
 if not own_person and not private.is_org_reader(org,person) and not private.person_finance_reader(org,person,center) then perform private.fail('FORBIDDEN');end if;
 members:=private.p07_person_members(org,target);
 if not own_person and center is not null and not exists(select 1 from private.person_center_relationships x where x.org_id=org and x.center_id=center and x.person_id=any(members)) then perform private.fail('NOT_FOUND');end if;
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from scope or cur->>'at' is null or cur->>'id' is null or cur->>'as_of' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if not isfinite(last_at) or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'due_at',d.due_at,'remaining_minor',d.remaining_minor::text,
 'center_id',d.center_id,'version',d.version,'net_minor',d.net_minor::text,'paid_minor',d.paid_minor::text,'claimed_minor',d.claimed_minor::text) order by d.due_at,d.id),'[]'::jsonb)
 into debts from core.debts target_debt
 cross join lateral (
  select f.* from private.debt_balance_facts f
  where (f.org_id,f.center_id,f.id)=(target_debt.org_id,target_debt.center_id,target_debt.id) offset 0
 ) d
 where target_debt.org_id=org and target_debt.person_id=any(members) and target_debt.currency=wanted_currency
  and (center is null or target_debt.center_id=center);
 select coalesce(sum(m.amount),0) into credit from private.student_credit_components m where m.org_id=org and m.person_id=any(members) and m.currency=wanted_currency and (center is null or m.center_id=center);
 select coalesce(jsonb_agg(q.data order by case when sorting='created_at_asc' then q.at end,case when sorting='created_at_desc' then q.at end desc,
 case when sorting='created_at_asc' then q.id end,case when sorting='created_at_desc' then q.id end desc),'[]'::jsonb) into items from(
 select c.created_at at,c.id,jsonb_build_object('id',c.id,'kind',c.kind,'amount_minor',c.amount_minor::text,'currency',c.currency,'occurred_at',c.occurred_at,
 'center_id',c.center_id,'previous_id',c.previous_id,'version',c.version,'payment',c.payment,'_at',c.created_at)
   ||case when c.kind='collection' then jsonb_build_object('current_payment',private.collection_current_payment(c,asof),'cancelled',exists(
    select 1 from private.collection_cancellations z where (z.org_id,z.center_id,z.collection_id)=(org,c.center_id,c.id) and z.created_at<=asof)) else '{}'::jsonb end
   data from core.cash_movements c
 where c.org_id=org and c.person_id=any(members) and c.currency=wanted_currency and (center is null or c.center_id=center) and c.created_at<=asof
 and (cur is null or (sorting='created_at_asc' and (c.created_at,c.id)>(last_at,last_id)) or (sorting='created_at_desc' and (c.created_at,c.id)<(last_at,last_id)))
 order by case when sorting='created_at_asc' then c.created_at end,case when sorting='created_at_desc' then c.created_at end desc,
 case when sorting='created_at_asc' then c.id end,case when sorting='created_at_desc' then c.id end desc limit lim+1) q;
 if jsonb_array_length(items)>lim then items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',scope,'at',items->-1->'_at','id',items->-1->'id','as_of',asof)::text,'utf8'),'hex');end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality t(x,n);
 return jsonb_build_object('person_id',target,'subscriber_number',private.subscriber_number(org,target),'currency',wanted_currency,'debts',debts,'credit_available_minor',credit::text,'movements',jsonb_build_object('items',items,'next_cursor',token,'as_of',asof));
end$function$;
