CREATE OR REPLACE FUNCTION private.organization_sale_archive_source(target_request uuid, target_org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
declare p core.privacy_requests;scope jsonb;selected jsonb;fingerprint text; collections jsonb;
 sale_ids uuid[];account_ids uuid[];movement_ids uuid[];product_ids uuid[];version_ids uuid[];scope_ids uuid[];
 purchase_ids uuid[];used_sales uuid[];preview_ids uuid[];operation_ids uuid[];hold_ids uuid[];
begin
 select * into p from core.privacy_requests q where q.id=target_request and q.org_id=target_org
  and q.kind='organization_delete' and q.state in ('requested','running','partial')
  and q.scope=jsonb_build_object('kind','organization','org_id',target_org,'account_id',null,'all_data',true);
 if p.id is null or not exists(select 1 from core.organizations where id=target_org and state='deletion_pending')
 then perform private.fail('FORBIDDEN');end if;

 select array(select s.id from core.sales s where s.org_id=target_org order by s.id),
  array(select distinct s.product_version_id from core.sales s where s.org_id=target_org order by s.product_version_id)
 into sale_ids,version_ids;
 if cardinality(sale_ids)=0 then return jsonb_build_object('state','blocked','reason','sale_source_missing');end if;

 if exists(select 1 from core.sales s where s.org_id=target_org and s.id=any(sale_ids)
   and (s.state<>'terminated' or (s.previous_sale_id is not null and not s.previous_sale_id=any(sale_ids))
    or not exists(select 1 from core.entitlement_accounts a where a.org_id=s.org_id and a.sale_id=s.id
      and a.person_id=s.person_id and a.state='closed')
    or exists(select 1 from core.entitlement_accounts a where a.org_id=s.org_id and a.sale_id=s.id
      and (a.person_id<>s.person_id or a.state<>'closed'))
    or private.credit_available(target_org,s.id)<>0))
 then return jsonb_build_object('state','blocked','reason','open_sale_work');end if;

 -- Finance, service consumption and settlement are separate retention scopes.
 -- No sale proof may stand in for a retained or still-live dependency.
 collections:=private.organization_settled_student_sales(target_org,sale_ids);
 if collections->>'state'='blocked'
  or exists(select 1 from core.debts where org_id=target_org and sale_id=any(sale_ids)
   and not coalesce((collections#>'{selected,sale_debts}')?id::text,false))
  or exists(select 1 from core.student_credit_movements where org_id=target_org and source_sale_id=any(sale_ids))
  or exists(select 1 from core.entitlement_allocations where org_id=target_org and sale_id=any(sale_ids))
  or exists(select 1 from core.credit_deficits where org_id=target_org and settled_sale_id=any(sale_ids))
  or exists(select 1 from core.reservations where org_id=target_org and source_sale_id=any(sale_ids))
  or exists(select 1 from core.freezes where org_id=target_org and sale_id=any(sale_ids))
  or exists(select 1 from core.quota_buckets where org_id=target_org and sale_id=any(sale_ids))
  or exists(select 1 from private.p02_sale_settlements where org_id=target_org and sale_id=any(sale_ids))
  or exists(select 1 from private.p03_sale_refunds where org_id=target_org and sale_id=any(sale_ids))
  or exists(select 1 from private.settlement_credit_units where org_id=target_org and sale_id=any(sale_ids))
  or exists(select 1 from private.settlement_movements where org_id=target_org and source_sale_id=any(sale_ids))
 then return jsonb_build_object('state','blocked','reason','dependent_sale_work');end if;

 select array(select a.id from core.entitlement_accounts a where a.org_id=target_org and a.sale_id=any(sale_ids) order by a.id),
  array(select m.id from core.entitlement_movements m where m.org_id=target_org and m.sale_id=any(sale_ids) order by m.id),
  array(select distinct v.product_id from core.product_versions v where v.org_id=target_org and v.id=any(version_ids)
    and not exists(select 1 from core.product_versions sibling where sibling.org_id=target_org
     and sibling.product_id=v.product_id and not sibling.id=any(version_ids)) order by v.product_id),
  array(select s.id from core.product_scopes s where s.org_id=target_org and s.product_version_id=any(version_ids) order by s.id),
  array(select d.preview_id from private.purchase_documents d where d.org_id=target_org and d.product_version_id=any(version_ids) order by d.preview_id),
  array(select u.sale_id from private.purchase_document_uses u where u.sale_id=any(sale_ids) order by u.sale_id)
 into account_ids,movement_ids,product_ids,scope_ids,purchase_ids,used_sales;

 if exists(select 1 from core.entitlement_movements m join core.sales s on s.org_id=m.org_id and s.id=m.sale_id
    where m.id=any(movement_ids) and (m.person_id<>s.person_id
     or m.reservation_id is not null or m.event_registration_id is not null
     or (m.previous_id is not null and not m.previous_id=any(movement_ids))
     or m.kind not in ('grant','adjust_add','adjust_subtract')))
  or exists(select 1 from core.trial_offers where org_id=target_org and product_version_id=any(version_ids))
  or exists(select 1 from private.p04_trial_configuration where org_id=target_org and product_version_id=any(version_ids))
  or exists(select 1 from private.purchase_document_uses u
   where (u.purchase_preview_id=any(purchase_ids)) is distinct from (u.sale_id=any(used_sales)))
  or exists(select 1 from private.purchase_document_uses u join private.purchase_documents d on d.preview_id=u.purchase_preview_id
    join core.sales s on s.id=u.sale_id where u.sale_id=any(used_sales)
     and (s.org_id,s.center_id,s.person_id,s.product_version_id) is distinct from (d.org_id,d.center_id,d.person_id,d.product_version_id))
 then return jsonb_build_object('state','blocked','reason','dependent_sale_work');end if;

 select array(
  select v.id from core.previews v left join private.preview_payloads q on q.preview_id=v.id
  left join private.p06_previews t on t.preview_id=v.id
  where v.org_id=target_org and (v.id=any(purchase_ids)
    or (v.operation='sale_terminate_apply_v1'
     and coalesce(q.payload#>>'{request,sale_id}',t.request->>'sale_id') in (select id::text from unnest(sale_ids) id)))
   and v.state in ('applied','expired','invalidated')
  order by v.id
 ),array(select distinct m.operation_id from core.entitlement_movements m where m.id=any(movement_ids) order by m.operation_id)
 into preview_ids,operation_ids;
 if exists(select 1 from private.purchase_documents d where d.preview_id=any(purchase_ids)
   and (not d.preview_id=any(preview_ids) or jsonb_typeof(d.requirements)<>'array'))
  or exists(select 1 from core.previews v left join private.preview_payloads q on q.preview_id=v.id
   left join private.p06_previews t on t.preview_id=v.id
   where v.org_id=target_org and v.operation='sale_terminate_apply_v1'
   and exists(select 1 from unnest(sale_ids) id where id::text in (q.payload#>>'{request,sale_id}',t.request->>'sale_id'))
   and (not v.id=any(preview_ids) or (t.preview_id is not null and (
    t.org_id<>target_org or t.account_id<>v.actor_account_id or t.operation<>'sale_terminate_preview_v1'
    or t.request->>'org_id' is distinct from target_org::text
    or (q.preview_id is not null and q.payload#>>'{request,sale_id}' is distinct from t.request->>'sale_id')
   ))))
 then return jsonb_build_object('state','blocked','reason','dependent_sale_preview');end if;

 hold_ids:=array[target_request,target_org,p.requester_account_id]||sale_ids||account_ids||movement_ids||
  version_ids||product_ids||scope_ids||preview_ids||operation_ids
  ||array(select s.person_id from core.sales s where s.id=any(sale_ids))
  ||array(select s.center_id from core.sales s where s.id=any(sale_ids))
  ||array(select r.actor_account_id from core.operation_receipts r where r.id=any(operation_ids));
 if collections->>'state'='ready' then
  hold_ids:=hold_ids||array(select id::uuid from jsonb_each(collections->'selected') s
    cross join lateral jsonb_array_elements_text(s.value) id)
   ||array(select id::uuid from jsonb_array_elements_text(collections->'actors') id);
 end if;
 if exists(select 1 from core.retention_holds h where h.subject_id=any(hold_ids) and (h.org_id=target_org or h.org_id is null))
 then return jsonb_build_object('state','held');end if;

 select jsonb_build_object('request_id',target_request,'org_id',target_org,
  'sales',(select jsonb_agg(jsonb_build_object('sale_id',s.id,'person_id',s.person_id,'center_id',s.center_id,
    'product_version_id',s.product_version_id,'net_minor',s.net_minor::text,'currency',s.currency,
    'valid_from',s.valid_from,'valid_until',s.valid_until,'start_date',s.start_date,'end_date',s.end_date,
    'state',s.state,'terms_hash',s.terms_hash,'created_at',s.created_at,'previous_sale_id',s.previous_sale_id) order by s.id)
   from core.sales s where s.id=any(sale_ids)),
  'movements',(select coalesce(jsonb_agg(jsonb_build_object('movement_id',m.id,'sale_id',m.sale_id,
    'kind',m.kind,'quantity',m.quantity::text,'operation_id',m.operation_id,'created_at',m.created_at,'previous_id',m.previous_id)
   order by m.created_at,m.id),'[]'::jsonb) from core.entitlement_movements m where m.id=any(movement_ids)),
  'purchase_links',(select coalesce(jsonb_agg(jsonb_build_object('sale_id',u.sale_id,'purchase_preview_id',u.purchase_preview_id,
   'required_versions',coalesce((select jsonb_agg(x->>'version_id' order by x->>'version_id')
      from jsonb_array_elements(d.requirements) x),'[]'::jsonb)) order by u.sale_id),'[]'::jsonb)
   from private.purchase_document_uses u join private.purchase_documents d on d.preview_id=u.purchase_preview_id
   where u.sale_id=any(used_sales))
 ) into scope;

 selected:=jsonb_build_object('sales',sale_ids,'accounts',account_ids,'movements',movement_ids,'products',product_ids,
  'versions',version_ids,'scopes',scope_ids,'purchases',purchase_ids,'used_sales',used_sales,'previews',preview_ids);
 fingerprint:=encode(extensions.digest(jsonb_build_array(scope,selected,
  (select jsonb_agg(to_jsonb(s) order by s.id) from core.sales s where s.id=any(sale_ids)),
  (select jsonb_agg(to_jsonb(a) order by a.id) from core.entitlement_accounts a where a.id=any(account_ids)),
  (select jsonb_agg(to_jsonb(m) order by m.id) from core.entitlement_movements m where m.id=any(movement_ids)),
  (select jsonb_agg(to_jsonb(v) order by v.id) from core.product_versions v where v.id=any(version_ids)),
  (select jsonb_agg(to_jsonb(product) order by product.id) from core.products product where product.id=any(product_ids)),
  (select jsonb_agg(to_jsonb(s) order by s.id) from core.product_scopes s where s.id=any(scope_ids)),
  (select jsonb_agg(to_jsonb(d) order by d.preview_id) from private.purchase_documents d where d.preview_id=any(purchase_ids)),
  (select jsonb_agg(to_jsonb(v) order by v.id) from core.previews v where v.id=any(preview_ids)),
  (select jsonb_agg(to_jsonb(v) order by v.preview_id) from private.preview_payloads v where v.preview_id=any(preview_ids)),
  (select jsonb_agg(to_jsonb(v) order by v.preview_id) from private.p06_previews v where v.org_id=target_org and v.preview_id=any(preview_ids))
 )::text,'sha256'),'hex');
 if collections->>'state'='ready' then
  scope:=scope||jsonb_build_object('settled_collections',collections->'evidence');
  selected:=selected||(collections->'selected');
  fingerprint:=encode(extensions.digest(jsonb_build_array(fingerprint,scope,selected,collections->>'digest')::text,'sha256'),'hex');
 end if;
 return jsonb_build_object('state','ready','scope',scope,'source_fingerprint',fingerprint,'selected',selected);
end$function$;
