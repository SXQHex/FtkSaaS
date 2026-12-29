CREATE OR REPLACE FUNCTION private.event_directory(r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare lo timestamptz:=(r#>>'{interval,starts_at}')::timestamptz;hi timestamptz:=(r#>>'{interval,ends_at}')::timestamptz;
 lim int:=coalesce((r#>>'{page,limit}')::int,50);status_name text:=coalesce(r->>'status','all');summary_requested bool:=coalesce((r->>'include_summary')::bool,false);
 h text;cur jsonb;last_at timestamptz;last_id uuid;items jsonb;has_more boolean;token text;summary jsonb;stamp timestamptz:=statement_timestamp();
begin
 if actor is null then perform private.fail('NOT_FOUND');end if;
 perform private.require_feature(org,'F29');
 if lo is null or hi is null or not isfinite(lo) or not isfinite(hi) or lo>=hi or lim<1 or lim>200
  or coalesce(r#>>'{page,sort}','starts_at_asc')<>'starts_at_asc' or status_name not in ('all','published','draft','occurred','cancelled')
  or (r?'query' and length(btrim(r->>'query'))=0) then perform private.fail('VALIDATION_FAILED');end if;
 if summary_requested then
  if center is null then perform private.fail('VALIDATION_FAILED');end if;
  if not (private.is_org_reader(org,actor) or private.is_manager(org,actor,center)) then perform private.fail('FORBIDDEN');end if;
  if not private.member_summary_enabled(org,array['finance_get_v1'],jsonb_build_object('org_id',org,'center_id',center,'person_id',actor)) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 end if;
 h:=encode(extensions.digest(jsonb_build_object('actor',actor,'account',account,'org',org,'center',center,'request',r-'request_id'-'page','sort','starts_at_asc')::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'id' is null or cur->>'as_of' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;stamp:=(cur->>'as_of')::timestamptz;
   if not isfinite(last_at) or not isfinite(stamp) or stamp>statement_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 with visible as materialized (
  select e.id,e.center_id,e.starts_at from private.event_directory_scope(r,org,center,actor) e where (status_name='all' or e.state=status_name)
   and (last_id is null or (e.starts_at,e.id)>(last_at,last_id)) order by e.starts_at,e.id limit lim+1
 ), page as materialized (select * from visible order by starts_at,id limit lim), held as (
  select v.event_id,count(*) as total from page e join core.event_registrations v
   on v.org_id=org and v.center_id=e.center_id and v.event_id=e.id and v.state='active'
  where summary_requested group by v.event_id
 )
 select coalesce(jsonb_agg(private.event_view(org,e.id)||case when summary_requested then
  jsonb_build_object('active_registration_count',coalesce(h.total,0)) else '{}'::jsonb end order by e.starts_at,e.id),'[]'),
  (select count(*)>lim from visible) into items,has_more from page e left join held h on h.event_id=e.id;
 if has_more then
  token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1#>'{interval,starts_at}','id',items->-1->'id','as_of',stamp)::text,'utf8'),'hex');
 end if;
 if summary_requested then
  with scoped as materialized(select * from private.event_directory_scope(r,org,center,actor)),
  registrations as materialized(select v.* from core.event_registrations v join scoped e on e.id=v.event_id where v.org_id=org and v.center_id=center and e.state='published'),
  debt_rows as materialized(select v.id registration_id,d.* from registrations v cross join lateral private.event_registration_debts(org,center,v.id) d),
  pending as (select currency,sum(private.debt_remaining(org,id)) amount,count(distinct registration_id) n from debt_rows where private.debt_remaining(org,id)>0 group by currency)
  select jsonb_build_object('published',(select count(*) from scoped where state='published'),'draft',(select count(*) from scoped where state='draft'),
   'occurred',(select count(*) from scoped where state='occurred'),'cancelled',(select count(*) from scoped where state='cancelled'),
   'published_active_registrations',(select count(*) from registrations where state='active'),
   'unresolved_payment_registrations',(select count(*) from registrations v where v.amount_minor>0 and not exists(select 1 from debt_rows d where d.registration_id=v.id)),
   'pending_payments',coalesce((select jsonb_agg(jsonb_build_object('currency',currency,'remaining_minor',amount::text,'registration_count',n) order by currency) from pending),'[]'::jsonb)) into summary;
 end if;
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',stamp)||case when summary_requested then jsonb_build_object('summary',summary) else '{}'::jsonb end;
end$function$;
