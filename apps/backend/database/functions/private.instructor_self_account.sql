CREATE OR REPLACE FUNCTION private.instructor_self_account(r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare view_name text:=r->>'view';lo timestamptz:=(r#>>'{interval,starts_at}')::timestamptz;hi timestamptz:=(r#>>'{interval,ends_at}')::timestamptz;
 lim int:=coalesce((r#>>'{page,limit}')::int,50);stamp timestamptz:=statement_timestamp();h text;cur jsonb;last_at timestamptz;last_id uuid;items jsonb;totals jsonb;token text;members uuid[];
begin
 if center is null or not private.center_accessible(org,center) then perform private.fail('NOT_FOUND');end if;
 if (r->>'person_id')::uuid is distinct from actor or not private.starter_instructor_active(org,center,actor) then perform private.fail('FORBIDDEN');end if;
 perform private.require_feature(org,'F20');
 members:=private.p07_person_members(org,actor);
 if view_name is null or view_name not in ('agreements','payments','earnings') or lim<1 or lim>200 then perform private.fail('VALIDATION_FAILED');end if;
 if r?'interval' and (lo is null or hi is null or not isfinite(lo) or not isfinite(hi) or lo>=hi) then perform private.fail('VALIDATION_FAILED');end if;
 if view_name='earnings' then
  -- The original endpoint still requires interval. Only this guarded native
  -- self reader may omit it; row versions, adjustments and payments stay native.
  select p->'items',p->>'next_cursor' into items,token from (select private.earnings_read(org,center,account,r) p) q;
  if coalesce((r->>'include_session_context')::bool,false) then
   select coalesce(jsonb_agg(item||case when context is not null then jsonb_build_object('session_context',context) else '{}'::jsonb end order by ordinal),'[]')
   into items from jsonb_array_elements(items) with ordinality page_row(item,ordinal)
   left join core.earnings er on er.org_id=org and er.center_id=center and er.id=(item->>'id')::uuid and er.person_id=any(members)
   cross join lateral (select private.instructor_earning_session_context(er) context) source;
  end if;
 else
 h:=encode(extensions.digest(jsonb_build_object('actor',actor,'account',account,'org',org,'center',center,'request',r-'request_id'-'page')::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'id' is null or cur->>'as_of' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;stamp:=(cur->>'as_of')::timestamptz;
   if not isfinite(last_at) or not isfinite(stamp) or stamp>statement_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 if view_name='agreements' then
  select coalesce(jsonb_agg(x.item order by x.at_time,x.id),'[]') into items from (
   select a.id,a.created_at at_time,private.digital_agreement_view(a)||jsonb_build_object('_at',a.created_at) item
   from core.instructor_agreements a where a.org_id=org and a.center_id=center and a.person_id=any(members) and a.created_at<=stamp
    and a.id=private.agreement_at(org,center,actor,a.discipline_id,a.format,stamp,stamp)
    and (last_id is null or (a.created_at,a.id)>(last_at,last_id)) order by a.created_at,a.id limit lim+1
  ) x;
 else
  select coalesce(jsonb_agg(x.item order by x.at_time,x.id),'[]') into items from (
   select p.id,p.occurred_at at_time,jsonb_build_object('id',p.id,'root_payment_id',coalesce(p.previous_id,p.id),
    'version',case when p.previous_id is null then private.p03_payment_version(org,p.id) else p.version end,'previous_id',p.previous_id,
    'direction',p.direction,'amount_minor',p.amount_minor::text,'currency',p.currency,'occurred_at',p.occurred_at,
    'method',p.payment_details->>'method','net_minor',private.p03_payment_net(org,coalesce(p.previous_id,p.id))::text,
    'advance_minor',private.payment_advance(org,coalesce(p.previous_id,p.id))::text,'_at',p.occurred_at) item
   from core.instructor_payments p where p.org_id=org and p.center_id=center and p.person_id=any(members) and p.created_at<=stamp
    and (lo is null or p.occurred_at>=lo) and (hi is null or p.occurred_at<hi)
    and (last_id is null or (p.occurred_at,p.id)>(last_at,last_id)) order by p.occurred_at,p.id limit lim+1
  ) x;
 end if;
 if jsonb_array_length(items)>lim then
  items:=items-lim;
  token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',items->-1->'id','as_of',stamp)::text,'utf8'),'hex');
 end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]') into items from jsonb_array_elements(items) with ordinality t(x,n);
 end if;
 -- Flow totals use each ledger's own timestamp. Remaining/overpaid are live
 -- balances of roots created in the selected accrual period, not earned-paid.
 with earned as (
  select e.currency,sum(case when e.direction='add' then e.amount_minor else -e.amount_minor end)::numeric amount
   from core.earnings e where e.org_id=org and e.center_id=center and e.person_id=any(members)
    and (lo is null or e.created_at>=lo) and (hi is null or e.created_at<hi) group by e.currency
 ), paid as (
  select p.currency,sum(case when p.direction='increase' then p.amount_minor else -p.amount_minor end)::numeric amount
   from core.instructor_payments p where p.org_id=org and p.center_id=center and p.person_id=any(members)
    and (lo is null or p.occurred_at>=lo) and (hi is null or p.occurred_at<hi) group by p.currency
 ), roots as (
  select n.currency,n.net_minor::numeric net,coalesce(sum(a.amount_minor),0)::numeric allocated
 from private.earning_chain_totals(org,array[center],members,lo,hi,null) n
 left join core.earning_allocations a on a.org_id=org and a.center_id=n.center_id and a.earning_id=n.earning_id
 group by n.earning_id,n.currency,n.net_minor
 ), balances as (
  select currency,sum(greatest(0,net-allocated)) remaining,sum(greatest(0,allocated-net)) overpaid from roots group by currency
 ), advances as(select * from private.instructor_advances(org,center,members)),
 currencies as (select currency from advances union select currency from earned union select currency from paid union select currency from balances)
 select coalesce(jsonb_agg(jsonb_build_object('currency',c.currency,'earned_minor',coalesce(e.amount,0)::text,'paid_minor',coalesce(p.amount,0)::text,
  'remaining_minor',coalesce(b.remaining,0)::text,'overpaid_minor',coalesce(b.overpaid,0)::text,'advance_minor',coalesce(av.advance,0)::text) order by c.currency),'[]') into totals
 from currencies c left join earned e using(currency) left join paid p using(currency) left join balances b using(currency) left join advances av using(currency);
 return jsonb_build_object('view',view_name,'items',items,'next_cursor',token,'as_of',stamp,'totals',totals);
end$function$;
