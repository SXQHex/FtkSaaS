CREATE OR REPLACE FUNCTION private.platform_directory(r jsonb, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
 view_name text:=r->>'view';
 org_filter uuid:=(r#>>'{scope,org_id}')::uuid;
 payment_filter uuid:=(r->>'payment_id')::uuid;
 as_of timestamptz:=statement_timestamp();
 take int:=coalesce((r#>>'{page,limit}')::int,50);
 scope_hash text:=encode(extensions.digest(jsonb_build_object('actor',actor,'request',r-'request_id'-'page')::text,'sha256'),'hex');
 cursor_data jsonb;after_at timestamptz;after_id uuid;items jsonb;next_cursor text;
begin
 if view_name not in ('organizations','owners','payments','verified_accounts','initial_plans','operators','invoices','plan_sales')
  or take not between 1 and 200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc'
  or (view_name='verified_accounts' and (r->>'account_email' is null or r?'scope' or r#>>'{page,cursor}' is not null))
  or (view_name<>'verified_accounts' and r?'account_email')
  or (view_name in ('initial_plans','operators','plan_sales') and r?'scope')
  or (view_name='invoices' and org_filter is null)
  or (view_name<>'payments' and (r?'payment_state' or r?'payment_id')) then perform private.fail('VALIDATION_FAILED');end if;
 if r#>>'{page,cursor}' is not null then
  begin
   cursor_data:=convert_from(decode(r#>>'{page,cursor}','hex'),'UTF8')::jsonb;
   after_at:=(cursor_data->>'at')::timestamptz;after_id:=(cursor_data->>'id')::uuid;
   as_of:=(cursor_data->>'as_of')::timestamptz;
   if cursor_data->>'scope' is distinct from scope_hash or after_id is null or after_at is null or as_of is null
    or not isfinite(after_at) or not isfinite(as_of) or as_of>statement_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;

 select coalesce(jsonb_agg(jsonb_build_object('at',q.at,'id',q.id,'item',q.item) order by q.at,q.id),'[]') into items
 from (
  select entries.* from (
   select o.created_at at,o.id,jsonb_build_object('kind','organization','id',o.id,'name',o.name,'version',o.version,
    'state',o.state,'platform_suspended',o.platform_suspended,'access_mode',private.access_mode(o.id),'subscription_state',s.state,'grace_until',s.grace_until) item
   from core.organizations o left join lateral (
    select x.state,x.grace_until from core.saas_subscriptions x where x.org_id=o.id order by x.created_at desc,x.id desc limit 1
   ) s on true
   where view_name='organizations' and (org_filter is null or o.id=org_filter)
   union all
   select o.created_at,o.id,jsonb_build_object('kind','owner','org_id',o.id,'person_id',p.id,'display_name',p.display_name,'account_id',account.id)
   from core.organizations o join core.people p on p.org_id=o.id and p.id=o.owner_person_id left join lateral (
    select a.id from core.account_links l join core.accounts a on a.id=l.account_id
    join auth.users u on u.id=a.auth_user_id
    where l.org_id=o.id and l.person_id=p.id and l.state='active' and l.verified_at is not null
    and a.state='active' and u.email_confirmed_at is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<statement_timestamp())
    order by a.id limit 1
   ) account on true
   where view_name='owners' and (org_filter is null or o.id=org_filter)
   union all
   select p.created_at,p.id,jsonb_build_object('kind','payment','id',p.id,'org_id',p.org_id,'amount_minor',p.amount_minor::text,
    'currency',p.currency,'state',p.state,'version',p.version,'reference',p.reference,'occurred_at',p.occurred_at,'verified_at',p.verified_at,'org_name',o.name,
    'quote_period',case when qc.quote_id is not null then jsonb_build_object('starts_at',qc.period_start,'ends_at',qc.period_end) end)
   from core.saas_payment_verifications p join core.organizations o on o.id=p.org_id
   left join private.p07_payment_quotes pq on pq.payment_id=p.id
   left join private.p07_quote_context qc on qc.quote_id=pq.quote_id
   where view_name='payments' and (org_filter is null or p.org_id=org_filter) and (payment_filter is null or p.id=payment_filter)
    and (r->>'payment_state' is null or p.state=r->>'payment_state')
   union all
   select p.created_at,p.id,jsonb_build_object('kind','initial_plan','id',p.id,'name',p.name,'period',p.period,'currency',p.currency)
   from (
    select distinct on (name,period,currency) id,created_at,name,period,currency
    from core.saas_plan_versions
    where view_name='initial_plans' and effective_at<=as_of and created_at<=as_of and private.plan_on_sale(name)
    order by name,period,currency,effective_at desc,created_at desc,id desc
   ) p
   union all
   select s.created_at,substr(encode(extensions.digest('plan-sale:'||s.plan,'sha256'),'hex'),1,32)::uuid,
    jsonb_build_object('kind','plan_sale','plan',s.plan,'on_sale',s.on_sale,'version',s.version)
   from private.plan_sales s where view_name='plan_sales'
   union all
   select m.created_at,substr(encode(extensions.digest('platform-operator:'||m.auth_user_id::text,'sha256'),'hex'),1,32)::uuid,
    jsonb_build_object('kind','operator','account_id',a.id,
    'display_name',private.account_display_label(p,n,u,true),'granted_at',m.created_at,
    'eligible',private.platform_identity_eligible(u,a.state))
   from private.platform_operators m join auth.users u on u.id=m.auth_user_id
   left join core.accounts a on a.auth_user_id=m.auth_user_id
   left join private.p07_profiles p on p.account_id=a.id
   left join private.account_identity_names n on n.account_id=a.id where view_name='operators'
   union all
   select x.created_at,x.id,private.platform_invoice_view(x)||jsonb_build_object('kind','invoice','checksum',x.checksum)
   from (
    select i.* from private.platform_invoices i
    where view_name='invoices' and i.org_id=org_filter
     and i.created_at<=as_of and (after_id is null or (i.created_at,i.id)>(after_at,after_id))
     and (i.published_at<=as_of or exists (
      select 1 from storage.objects o
      where o.bucket_id='ftksaas-invoices' and o.name=i.org_id||'/'||i.id and o.created_at<=as_of
     ))
    order by i.created_at,i.id limit take+1
   ) x
   union all
   select a.created_at,a.id,jsonb_build_object('kind','verified_account','account_id',a.id)
   from core.accounts a join auth.users u on u.id=a.auth_user_id
   where view_name='verified_accounts' and lower(u.email)=lower(btrim(r->>'account_email'))
    and a.state='active' and u.email_confirmed_at is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<statement_timestamp())
  ) entries
  where entries.at<=as_of and (after_id is null or (entries.at,entries.id)>(after_at,after_id))
  order by entries.at,entries.id limit take+1
 ) q;

 if view_name='verified_accounts' and jsonb_array_length(items)>1 then perform private.fail('ACCOUNT_LINK_CONFLICT');end if;
 if jsonb_array_length(items)>take then
  items:=items-take;
  next_cursor:=encode(convert_to(jsonb_build_object('scope',scope_hash,'at',items->-1->'at',
   'id',items->-1->'id','as_of',as_of)::text,'UTF8'),'hex');
 end if;
 select coalesce(jsonb_agg(x->'item' order by n),'[]') into items from jsonb_array_elements(items) with ordinality t(x,n);
 return jsonb_build_object('items',items,'next_cursor',next_cursor,'as_of',as_of);
end$function$;
