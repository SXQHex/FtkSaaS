begin;

create function private.member_profile_summary(
 p_org uuid,p_center uuid,p_actor uuid,p_target uuid,p_summary jsonb
) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
 stamp timestamptz:=(p_summary->>'as_of')::timestamptz;
 members uuid[]:=private.p07_person_members(p_org,p_target);
 request jsonb:=jsonb_build_object('org_id',p_org,'center_id',p_center,'person_id',p_target);
 manages_center boolean:=private.is_org_reader(p_org,p_actor) or private.is_manager(p_org,p_actor,p_center);
 has_membership boolean:=exists(
  select from core.center_relationships r
  where r.org_id=p_org and r.center_id=p_center and r.person_id=any(members) and r.kind='student'
 );
 attendance jsonb;
 calendar_link jsonb;
 upcoming bigint;
 created timestamptz;
begin
 if p_summary#>>'{rights,status}'='available' then
  p_summary:=jsonb_set(p_summary,'{rights}',p_summary->'rights'||private.member_list_rights_display(
   p_org,p_center,p_target,stamp,p_summary->'rights'?'available_timed_packages'));
 end if;
 if p_summary#>>'{next_lesson,status}'='available' then
  select count(*) into upcoming
  from core.reservations r
  join core.sessions s on (s.org_id,s.center_id,s.id)=(r.org_id,r.center_id,r.session_id)
  where r.org_id=p_org and r.center_id=p_center and r.person_id=any(members)
   and r.state='active' and s.state='planned' and s.actual_started_at is null and s.starts_at>=stamp
   and private.session_readable(p_org,p_actor,s.id)
   and private.member_summary_enabled(p_org,array['session_get_v1'],request||jsonb_build_object('session_id',s.id))
   and (manages_center or private.schedule_staff(p_org,p_actor,p_center)
    or private.p07_same_person(p_org,r.person_id,p_actor) or private.session_assignee(p_org,p_actor,s.id));
  p_summary:=jsonb_set(p_summary,'{next_lesson,upcoming_count}',to_jsonb(upcoming::text));
 end if;

 if not (manages_center and has_membership) then
  attendance:='{"status":"restricted"}';
  calendar_link:='{"status":"restricted"}';
 else
  if not private.member_summary_enabled(p_org,array['attendance_get_v1'],request) then
   attendance:='{"status":"not_enabled"}';
  else
   select jsonb_build_object('status','available',
    'attended',(count(*) filter(where a.result='attended'))::text,
    'no_show',(count(*) filter(where a.result='no_show'))::text)
   into attendance
   from core.reservations r
   join core.sessions s on (s.org_id,s.center_id,s.id)=(r.org_id,r.center_id,r.session_id)
   join core.attendance_entries a on (a.org_id,a.center_id,a.reservation_id)=(r.org_id,r.center_id,r.id)
   where r.org_id=p_org and r.center_id=p_center and r.person_id=any(members)
    and r.state='completed' and s.state='occurred' and s.attendance_state='closed'
    and s.starts_at>=stamp-interval '2160 hours' and s.starts_at<stamp
    and a.result in ('attended','no_show')
    and private.member_summary_enabled(p_org,array['attendance_get_v1'],request||jsonb_build_object('session_id',s.id));
  end if;
  if not private.member_summary_enabled(p_org,array['calendar_link_create_v1'],request) then
   calendar_link:='{"status":"not_enabled"}';
  else
   -- Only metadata for active lesson subscriptions in this organization is projected.
   select max(c.created_at) into created
   from core.account_links l
   join private.personal_calendar_links c on (c.org_id,c.account_id)=(l.org_id,l.account_id)
   where l.org_id=p_org and l.person_id=any(members) and l.state='active' and l.verified_at is not null
    and c.state='active' and 'lessons'=any(c.kinds);
   calendar_link:=case when created is null then '{"status":"absent"}'::jsonb
    else jsonb_build_object('status','active','created_at',created) end;
  end if;
 end if;
 return p_summary||jsonb_build_object('attendance_90_days',attendance,'calendar_link',calendar_link);
end$$;

revoke all on function private.member_profile_summary(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.member_profile_summary(uuid,uuid,uuid,uuid,jsonb) to service_role;

create function private.member_profile_payment_page(
 p_org uuid,p_center uuid,p_actor uuid,p_target uuid,p_page jsonb
) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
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
  or ((private.is_org_reader(p_org,p_actor) or private.is_manager(p_org,p_actor,p_center))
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
end$$;

revoke all on function private.member_profile_payment_page(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.member_profile_payment_page(uuid,uuid,uuid,uuid,jsonb) to service_role;

create or replace function private.reservation_source_summary(org uuid,center uuid,actor uuid,reservation uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
#variable_conflict use_column
declare v core.reservations;summary jsonb;lesson_credit jsonb;
begin
 select x.* into v from core.reservations x where x.org_id=org and x.center_id=center and x.id=reservation;
 if v.id is null then perform private.fail('NOT_FOUND');end if;
 summary:=private.booking_sale_summary(org,center,actor,v.person_id,v.source_sale_id,true);
 if summary->>'status'='available' and summary->>'kind'='credits' then
  select jsonb_build_object('state',x.state,'quantity',x.quantity::text) into lesson_credit
  from core.entitlement_allocations x
  where x.org_id=org and x.sale_id=v.source_sale_id and x.reservation_id=v.id and x.quantity>0
   and x.state in ('reserved','consumed','released')
  order by x.created_at desc,x.id desc limit 1;
  if lesson_credit is not null then
   summary:=summary||jsonb_build_object('lesson_credit',lesson_credit);
  end if;
 end if;
 return summary;
end$$;

create or replace function private.entitlement_ledger_item(m core.entitlement_movements)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',m.id,'created_at',m.created_at,'kind',m.kind,'quantity',m.quantity,
  'balance_delta',private.credit_effect(m),'previous_id',m.previous_id,
  'source',case when m.reservation_id is not null then jsonb_build_object('type','reservations','id',m.reservation_id)
   when m.event_registration_id is not null then jsonb_build_object('type','event_registrations','id',m.event_registration_id)
   else jsonb_build_object('type','sales','id',m.sale_id) end)
 ||case when m.reservation_id is not null and m.kind in ('consume','reverse') and exists(
  select from core.operation_receipts o where o.org_id=m.org_id and o.id=m.operation_id
   and o.operation in ('attendance_close_v1','attendance_correct_apply_v1')
 ) then '{"posted_by_attendance":true}'::jsonb else '{}'::jsonb end
$$;

do $migration$
declare
 body text:=pg_get_functiondef('private.person_detail_read(jsonb,uuid,uuid,uuid,boolean,boolean)'::regprocedure);
 projection constant text:=$old$  result:=result||jsonb_build_object('member_summary',private.member_page_summary(org,center,person,target));$old$;
 output constant text:=$old$ return result;$old$;
 lesson text:=pg_get_functiondef('private.lesson_dispatch(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure);
 negative_output constant text:=$old$  return jsonb_build_object('data',result,'primary_id',r->'person_id','subject','negative_limit_overrides');$old$;
begin
 if cardinality(string_to_array(body,projection))<>2 or cardinality(string_to_array(body,output))<>2
  or cardinality(string_to_array(lesson,negative_output))<>2 then
  raise exception 'Unexpected member profile read definitions';
 end if;
 body:=replace(body,projection,$new$  result:=result||jsonb_build_object('member_summary',
   case when r->'include_profile_details'='true'::jsonb then
    private.member_profile_summary(org,center,person,target,private.member_page_summary(org,center,person,target))
   else private.member_page_summary(org,center,person,target) end);$new$);
 execute replace(body,output,$new$ if r?'profile_payment_page' then
  result:=result||jsonb_build_object('profile_payments',private.member_profile_payment_page(org,center,person,target,r->'profile_payment_page'));
 end if;
 return result;$new$);
 execute replace(lesson,negative_output,$new$  if r->'include_unit_values'='true'::jsonb and private.is_manager(org,person,center)
   and private.member_summary_enabled(org,array['negcredit_valuation_set_v1'],r) then
   result:=result||jsonb_build_object('unit_values',(
    select coalesce(jsonb_agg(jsonb_build_object('format',f.format,'currency',v.value->'currency',
     'amount_minor',v.value->'amount_minor') order by f.format),'[]')
    from (values('group'),('private')) f(format)
    cross join lateral private.valuation_at(org,center,(r->>'discipline_id')::uuid,f.format,statement_timestamp()) v
    where v.id is not null
   ));
  end if;
$new$||negative_output);
end$migration$;

commit;
