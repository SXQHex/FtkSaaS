-- XREQ-091 decision-free slice: real version numbers, non-archived "all", newest-first history.
begin;
create function private.product_version_number(org uuid,version_id uuid) returns bigint
language sql stable security invoker set search_path='' as $$
 -- Publication ordinal within the product; ties follow the effective-version reader order.
 select count(*) from core.product_versions x join core.product_versions v on v.org_id=org and v.id=version_id
 where x.org_id=org and x.product_id=v.product_id and (x.effective_at,x.created_at,x.id)<=(v.effective_at,v.created_at,v.id)
$$;
create or replace function private.product_management_page(r jsonb,org uuid,center uuid,actor uuid,account uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
#variable_conflict use_column
declare view_name text:=coalesce(r->>'view','products');newest bool:=coalesce(r->>'order','oldest_first')='newest_first';items jsonb;totals jsonb;result jsonb;at timestamptz:=clock_timestamp();is_starter bool:=private.current_plan_name(org)='starter';
begin
 if center is null or not private.is_manager(org,actor,center) then perform private.fail('FORBIDDEN');end if;
 if view_name not in ('products','versions','sales') or coalesce(r->>'order','oldest_first') not in ('oldest_first','newest_first')
  or coalesce(r->>'status','all') not in ('all','not_archived','on_sale','closed','archived') then perform private.fail('VALIDATION_FAILED');end if;
 if view_name<>'products' and r->>'product_id' is null then perform private.fail('VALIDATION_FAILED');end if;
 if r->>'product_id' is not null and not exists(select 1 from core.products p where p.org_id=org and p.center_id=center and p.id=(r->>'product_id')::uuid) then perform private.fail('NOT_FOUND');end if;
 if coalesce((r->>'include_timed_products')::bool,false) then perform private.require_feature(org,'F16');end if;
 with catalog as materialized(
  select p.* from core.products p join lateral(select v.id,v.kind from core.product_versions v where v.org_id=org and v.product_id=p.id and v.effective_at<=at order by v.effective_at desc,v.created_at desc,v.id desc limit 1) v on true
  where p.org_id=org and p.center_id=center and (not is_starter or private.starter_product_allowed(org,v.id)) and (v.kind='credits' or coalesce((r->>'include_timed_products')::bool,false))
 ), current_rights as materialized(
  select s.id,s.person_id,s.product_version_id from core.sales s join core.entitlement_accounts a on a.org_id=s.org_id and a.sale_id=s.id
  join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id join catalog p on p.id=v.product_id
  where s.org_id=org and s.center_id=center and (not is_starter or private.member_summary_enabled(org,array['finance_get_v1'],jsonb_build_object('org_id',org,'center_id',center,'person_id',private.p07_person_root(org,s.person_id)))) and s.state='active' and a.state='active' and s.valid_from<=at and s.valid_until>at
   and (v.kind='timed' or private.credit_available(org,s.id)+(select coalesce(sum(x.quantity),0) from core.entitlement_allocations x where x.org_id=org and x.sale_id=s.id and x.state='reserved')>0)
 ) select jsonb_build_object('on_sale',(select count(*) from catalog p where p.state='active'),'closed',(select count(*) from catalog p where p.state='inactive'),
  'archived',(select count(*) from catalog p where p.state='archived'),'active_right_holders',(select count(distinct private.p07_person_root(org,s.person_id)) from current_rights s),
  'last_30_days',coalesce((select jsonb_agg(jsonb_build_object('currency',q.currency,'sales',q.n,'net_minor',q.net::text) order by q.currency) from(
   select s.currency,count(*) n,sum(s.net_minor::numeric) net from core.sales s join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id join catalog p on p.id=v.product_id
   where s.org_id=org and s.center_id=center and (not is_starter or private.member_summary_enabled(org,array['finance_get_v1'],jsonb_build_object('org_id',org,'center_id',center,'person_id',private.p07_person_root(org,s.person_id)))) and s.created_at>=at-interval '30 days' and s.created_at<=at group by s.currency) q),'[]'::jsonb)) into totals;
 if view_name='products' then
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'version',p.version,'created_at',p.created_at,'state',p.state,'name',p.name,'version_id',v.id,'version_number',private.product_version_number(org,v.id),'terms',private.catalog_terms(org,p.id,v.id),
   'active_right_holders',(select count(distinct private.p07_person_root(org,s.person_id)) from core.sales s join core.entitlement_accounts a on a.org_id=s.org_id and a.sale_id=s.id join core.product_versions x on x.org_id=s.org_id and x.id=s.product_version_id
    where s.org_id=org and s.center_id=center and (not is_starter or private.member_summary_enabled(org,array['finance_get_v1'],jsonb_build_object('org_id',org,'center_id',center,'person_id',private.p07_person_root(org,s.person_id)))) and x.product_id=p.id and s.state='active' and a.state='active' and s.valid_from<=at and s.valid_until>at
     and (x.kind='timed' or private.credit_available(org,s.id)+(select coalesce(sum(z.quantity),0) from core.entitlement_allocations z where z.org_id=org and z.sale_id=s.id and z.state='reserved')>0))) order by p.created_at,p.id),'[]') into items
  from core.products p join lateral(select x.* from core.product_versions x where x.org_id=org and x.product_id=p.id and x.effective_at<=at order by x.effective_at desc,x.created_at desc,x.id desc limit 1) v on true
  where p.org_id=org and p.center_id=center and (not is_starter or private.starter_product_allowed(org,v.id)) and (r->>'product_id' is null or p.id=(r->>'product_id')::uuid)
   and (v.kind='credits' or coalesce((r->>'include_timed_products')::bool,false))
   and (coalesce(r->>'status','all')='all' or (r->>'status'='not_archived' and p.state<>'archived') or p.state=case r->>'status' when 'on_sale' then 'active' when 'closed' then 'inactive' when 'archived' then 'archived' end)
   and (r->>'query' is null or strpos(lower(p.name),lower(r->>'query'))>0);
 elsif view_name='versions' then
  select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'version',v.version,'version_number',private.product_version_number(org,v.id),'created_at',v.created_at,'product_id',v.product_id,'terms',private.catalog_terms(org,v.product_id,v.id)) order by case when newest then v.created_at end desc,case when newest then v.id end desc,v.created_at,v.id),'[]') into items
  from core.product_versions v where v.org_id=org and v.center_id=center and (not is_starter or private.starter_product_allowed(org,v.id)) and v.product_id=(r->>'product_id')::uuid
   and (v.kind='credits' or coalesce((r->>'include_timed_products')::bool,false)) and (r->>'query' is null or strpos(lower(v.published_name),lower(r->>'query'))>0);
 else
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'version',s.version,'created_at',s.created_at,'person_id',private.p07_person_root(org,s.person_id),
   'display_name',private.directory_person_name(org,center,actor,s.person_id),'product_version_id',v.id,'product_version_number',private.product_version_number(org,v.id),'product_name',v.published_name,'net_minor',s.net_minor::text,'currency',s.currency,'state',s.state) order by case when newest then s.created_at end desc,case when newest then s.id end desc,s.created_at,s.id),'[]') into items
  from core.sales s join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id where s.org_id=org and s.center_id=center and (not is_starter or private.member_summary_enabled(org,array['finance_get_v1'],jsonb_build_object('org_id',org,'center_id',center,'person_id',private.p07_person_root(org,s.person_id)))) and (not is_starter or private.starter_product_allowed(org,v.id)) and v.product_id=(r->>'product_id')::uuid
   and (v.kind='credits' or coalesce((r->>'include_timed_products')::bool,false)) and (r->>'query' is null or strpos(lower(v.published_name),lower(r->>'query'))>0);
 end if;
 result:=private.p06_page(items,r->'page',md5(jsonb_build_object('actor',actor,'account',account,'request',r-'request_id'-'page')::text),at);
 return result||jsonb_build_object('view',view_name,'totals',totals);
end$$;

revoke all on function private.product_version_number(uuid,uuid) from public,anon,authenticated;
grant execute on function private.product_version_number(uuid,uuid) to service_role;
commit;
