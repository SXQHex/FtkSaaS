CREATE OR REPLACE FUNCTION private.instructor_finance_directory(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb; items jsonb; closed_count bigint; stamp timestamptz:=statement_timestamp();
 bounds private.offset_page_cursor; members uuid[];
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;
 perform private.assert_center(p_org,p_center);perform private.require_feature(p_org,'F20');
 if not private.is_org_reader(p_org,p_actor) and not private.is_manager(p_org,p_actor,p_center) then perform private.fail('FORBIDDEN');end if;
 if r?'interval' and ((r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz) then perform private.fail('VALIDATION_FAILED');end if;
 if r->>'view' not in ('instructors','earnings','payments') then perform private.fail('VALIDATION_FAILED');end if;
 if r->>'person_id' is not null then
  if not exists(select 1 from core.people where org_id=p_org and id=(r->>'person_id')::uuid) then perform private.fail('NOT_FOUND');end if;
  members:=private.p07_person_members(p_org,(r->>'person_id')::uuid);
 end if;
 bounds:=private.offset_page_bounds(r->'page',encode(extensions.digest(jsonb_build_object('actor',p_actor,'account',p_account,'request',r-'page'-'request_id')::text,'sha256'),'hex'));
 with payment_rows as materialized (
  select p.* from core.instructor_payments p where r->>'view'='payments' and p.org_id=p_org and p.center_id=p_center
   and (members is null or p.person_id=any(members))
   and (not r?'interval' or p.occurred_at>=(r#>>'{interval,starts_at}')::timestamptz and p.occurred_at<(r#>>'{interval,ends_at}')::timestamptz)
 ), earning_rows as materialized (
  select e.* from core.earnings e where r->>'view'='earnings' and e.org_id=p_org and e.center_id=p_center
   and (members is null or e.person_id=any(members))
   and (not r?'interval' or e.created_at>=(r#>>'{interval,starts_at}')::timestamptz and e.created_at<(r#>>'{interval,ends_at}')::timestamptz)
 ), root_amounts as materialized (
  select n.earning_id,n.net_minor from private.earning_chain_totals(p_org,array[p_center],members,
   (r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz,null) n
  where r->>'view'='earnings'
 ), paid_amounts as (
  select a.earning_id,sum(a.amount_minor) paid from earning_rows e
  join core.earning_allocations a on a.org_id=p_org and a.center_id=p_center and a.earning_id=e.id
  group by a.earning_id
 ), names as materialized (
  select i.person_id,p.display_name,case when r->>'view'='earnings' then private.subscriber_number(p_org,i.person_id) end as subscriber from (select person_id from payment_rows union select person_id from earning_rows) i
  join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,i.person_id)
 ), corrections as (
  select a.previous_id,count(*) n from core.instructor_payments a join payment_rows b on b.previous_id is null and b.id=a.previous_id
  where a.org_id=p_org group by a.previous_id
 ), subjects as (
  select person_id from core.instructor_agreements where org_id=p_org and center_id=p_center
  union select person_id from core.earnings where org_id=p_org and center_id=p_center
  union select person_id from core.instructor_payments where org_id=p_org and center_id=p_center
  union select person_id from core.center_relationships where org_id=p_org and center_id=p_center and kind='instructor' and state='active'
 ), roots as (select distinct private.p07_person_root(p_org,person_id) id from subjects where members is null or person_id=any(members)),
 listed as materialized (
  select e.created_at at_time,e.id,item from earning_rows e join names p using(person_id)
  left join root_amounts n on n.earning_id=e.id left join paid_amounts a on a.earning_id=e.id
  left join core.sessions s on s.org_id=e.org_id and s.id=e.session_id left join core.classes c on c.org_id=s.org_id and c.id=s.class_id
  left join core.disciplines d on d.org_id=s.org_id and d.id=s.discipline_id
  left join core.event_assignments ea on ea.org_id=e.org_id and ea.id=e.event_assignment_id left join core.events ev on ev.org_id=ea.org_id and ev.id=ea.event_id
  left join core.instructor_agreements ag on ag.org_id=e.org_id and ag.id=e.agreement_id
  cross join lateral (select 'earning'::text kind,private.earning_view(e::core.earnings,p.subscriber,coalesce(a.paid,0),coalesce(n.net_minor,0),
    case when a.earning_id is null then '[]'::jsonb else private.p03_payment_views(p_org,e.id) end) earning,p.display_name,
   coalesce(c.name,d.name,ev.name) session_name,e.agreement_id,ag.version agreement_version,private.instructor_earning_session_context(e::core.earnings) session_context) item
  union all
  select p.occurred_at,p.id,item from payment_rows p join names n using(person_id) left join corrections a on a.previous_id=p.id
  cross join lateral (select 'payment'::text kind,p.id,p.person_id,n.display_name,coalesce(p.previous_id,p.id) root_payment_id,
   case when p.previous_id is null then 1+coalesce(a.n,0) else p.version end version,p.previous_id,p.direction,
   p.amount_minor::text amount_minor,p.currency,p.occurred_at,p.payment_details payment,p.reason,p.note,
   private.p03_payment_net(p_org,coalesce(p.previous_id,p.id))::text net_minor,
   private.payment_advance(p_org,coalesce(p.previous_id,p.id))::text advance_minor,
   private.instructor_payment_links(p_org,p_center,coalesce(p.previous_id,p.id)) allocations) item
  union all
  select p.created_at,p.id,item from roots z join core.people p on p.org_id=p_org and p.id=z.id
  cross join lateral (select private.p07_person_members(p_org,p.id) family offset 0) f
  cross join lateral (
   select coalesce(array_agg(a.id order by a.created_at,a.id),'{}') all_ids,
    coalesce(array_agg(a.id order by a.created_at,a.id) filter(where a.id=private.agreement_at(p_org,p_center,a.person_id,a.discipline_id,a.format,stamp)),'{}') current_ids
   from core.instructor_agreements a where a.org_id=p_org and a.center_id=p_center and a.person_id=any(f.family)
  ) ag
  cross join lateral (select 'instructor'::text kind,p.id person_id,p.display_name,
   private.instructor_finance_totals(r||jsonb_build_object('person_id',p.id),p_org,p_center) totals,
   ag.all_ids agreement_ids,ag.current_ids current_agreement_ids) item
  where r->>'view'='instructors'
 ), selected as (
  select * from listed x order by x.at_time,x.id limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from listed)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item) order by x.at_time,x.id),'[]') from selected x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)),''::bytea order by x.at_time,x.id),''::bytea)),'hex') from listed x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item) order by x.at_time,x.id),'[]')::text) from listed x) end,stamp)||jsonb_build_object('total_count',size.n)
 into data from size;
 closed_count:=private.closed_earning_session_count(p_org,p_center,(r->>'person_id')::uuid,r->'interval');
 if r->'include_closed_session_count'='true'::jsonb then
  if r->>'view'<>'instructors' then perform private.fail('VALIDATION_FAILED');end if;
  select coalesce(jsonb_agg(x||jsonb_build_object('closed_session_count',
   private.closed_earning_session_count(p_org,p_center,(x->>'person_id')::uuid,r->'interval')) order by n),'[]')
  into items from jsonb_array_elements(data->'items') with ordinality q(x,n);
  data:=jsonb_set(data,'{items}',items);
 end if;
 return jsonb_build_object('data',data||jsonb_build_object('view',r->'view','totals',private.instructor_finance_totals(r,p_org,p_center),'closed_session_count',closed_count),'primary_id',p_center,'subject','centers');
end
$function$;
