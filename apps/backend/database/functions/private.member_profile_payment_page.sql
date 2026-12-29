CREATE OR REPLACE FUNCTION private.member_profile_payment_page(p_org uuid, p_center uuid, p_actor uuid, p_target uuid, p_page jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
 members uuid[]:=private.p07_person_members(p_org,p_target);
 request jsonb:=jsonb_build_object('org_id',p_org,'center_id',p_center,'person_id',p_target);
 page_limit int:=coalesce((p_page->>'limit')::int,20);
 scope text:=encode(extensions.digest(jsonb_build_array(p_org,p_center,p_actor,p_target,'profile_payments')::text,'sha256'),'hex');
 stamp timestamptz:=statement_timestamp();
 cursor_data jsonb;
 last_at timestamptz;
 last_key text;
 page_rows jsonb;
 currencies jsonb;
 next_cursor text;
 events_enabled boolean;
begin
 if p_center is null or page_limit not between 1 and 50 then perform private.fail('VALIDATION_FAILED');end if;
 if not private.center_accessible(p_org,p_center) then perform private.fail('NOT_FOUND');end if;
 if not (private.p07_same_person(p_org,p_actor,p_target)
  or ((private.is_org_reader(p_org,p_actor) or private.person_finance_reader(p_org,p_actor,p_center))
   and exists(select from core.center_relationships r
    where r.org_id=p_org and r.center_id=p_center and r.person_id=any(members))))
 then return '{"status":"restricted"}';end if;
 if not private.member_summary_enabled(p_org,array['finance_get_v1'],request) then
  return '{"status":"not_enabled"}';
 end if;
 if p_page->>'cursor' is not null then
  begin
   cursor_data:=convert_from(decode(p_page->>'cursor','hex'),'UTF8')::jsonb;
   last_at:=(cursor_data->>'at')::timestamptz;
   last_key:=cursor_data->>'key';
   stamp:=(cursor_data->>'as_of')::timestamptz;
   if cursor_data->>'scope' is distinct from scope or last_at is null or not isfinite(last_at)
    or last_key is null or stamp is null or not isfinite(stamp) or stamp>statement_timestamp()
   then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 events_enabled:=private.member_summary_enabled(p_org,array['event_get_v1'],request);

 with cash as materialized (
  select c.id,c.kind,c.amount_minor,c.currency,c.occurred_at,c.payment
  from core.cash_movements c
  where c.org_id=p_org and c.center_id=p_center and c.person_id=any(members)
   and c.created_at<=stamp and (last_at is null or c.occurred_at<=last_at)
 ), event_parts as materialized (
  select c.id cash_id,a.id,a.amount_minor,c.currency,c.occurred_at,c.payment,e.name
  from cash c
  join core.debt_allocations a on a.org_id=p_org and a.center_id=p_center and a.cash_movement_id=c.id
  join core.debts d on (d.org_id,d.center_id,d.id)=(a.org_id,a.center_id,a.debt_id)
  left join core.event_registrations v on (v.org_id,v.center_id,v.id)=(d.org_id,d.center_id,d.event_registration_id)
  left join core.event_payment_preparations p on (p.org_id,p.center_id,p.debt_id)=(d.org_id,d.center_id,d.id)
  join core.events e on (e.org_id,e.center_id,e.id)=(d.org_id,d.center_id,coalesce(v.event_id,p.event_id))
  where events_enabled and c.kind='collection' and a.created_at<=stamp
   and d.person_id=any(members) and d.currency=c.currency and a.amount_minor>0
 ), charges as (
  select c.id,c.kind,c.amount_minor-coalesce(e.amount,0) as amount,c.currency,c.occurred_at,c.payment,null::text as label,'cash:'||c.id as key
  from cash c
  left join (select cash_id,sum(amount_minor) as amount from event_parts group by cash_id) e on e.cash_id=c.id
  where e.amount is null or c.amount_minor>e.amount
  union all
  select s.id,'package_sale',s.net_minor,s.currency,s.created_at,null,v.published_name,'sale:'||s.id
  from core.sales s
  join core.product_versions v on (v.org_id,v.id)=(s.org_id,s.product_version_id)
  where s.org_id=p_org and s.center_id=p_center and s.person_id=any(members) and s.created_at<=stamp
  union all
  select e.id,'event_payment',e.amount_minor,e.currency,e.occurred_at,e.payment,e.name,'event:'||e.id
  from event_parts e
 ), limited as (
  select q.* from charges q where last_at is null or (q.occurred_at,q.key)<(last_at,last_key)
  order by q.occurred_at desc,q.key desc limit page_limit+1
 )
 select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',q.id,'kind',q.kind,
  'amount_minor',q.amount::text,'currency',q.currency,'occurred_at',q.occurred_at,
  'payment',q.payment,'label',q.label,'key',q.key)) order by q.occurred_at desc,q.key desc),'[]')
 into page_rows from limited q;

 if jsonb_array_length(page_rows)>page_limit then
  next_cursor:=encode(convert_to(jsonb_build_object('scope',scope,'at',page_rows->(page_limit-1)->'occurred_at',
   'key',page_rows->(page_limit-1)->'key','as_of',stamp)::text,'UTF8'),'hex');
  page_rows:=page_rows-page_limit;
 end if;
 select coalesce(jsonb_agg(x-'key' order by n),'[]') into page_rows
 from jsonb_array_elements(page_rows) with ordinality t(x,n);
 select coalesce(jsonb_agg(currency order by currency),'[]') into currencies from (
  select c.currency from core.cash_movements c where c.org_id=p_org and c.center_id=p_center and c.person_id=any(members)
  union select d.currency from core.debts d where d.org_id=p_org and d.center_id=p_center and d.person_id=any(members)
  union select c.currency from core.student_credit_movements c where c.org_id=p_org and c.center_id=p_center and c.person_id=any(members)
  union select s.currency from core.sales s where s.org_id=p_org and s.center_id=p_center and s.person_id=any(members)
 ) values_in_scope;
 return jsonb_build_object('status','available','items',page_rows,'currencies',currencies,'next_cursor',next_cursor,'as_of',stamp);
end$function$;
