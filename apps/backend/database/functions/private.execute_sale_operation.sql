CREATE OR REPLACE FUNCTION private.execute_sale_operation(p_operation text, r jsonb, org uuid, center uuid, person uuid, actor_account uuid, record_id uuid, operation_id uuid, p_ids uuid[], p_aux jsonb, p_actor_auth_id uuid, p_session_id uuid)
 RETURNS private.operation_result
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
 idx int:=20;
 version_n bigint:=1;
 subject text:='organizations';
 out jsonb;
 entry jsonb;
 selected uuid;
 audit_delta jsonb;
 terms jsonb;
begin
 case p_operation
 when 'product_state_set_v1' then
  terms:=private.product_lifecycle(r,org,center);record_id:=(terms->>'id')::uuid;version_n:=(terms->>'version')::bigint;subject:='products';audit_delta:=terms->'audit';

 when 'product_publish_v1' then
  if r#>>'{draft,action}' in ('save','discard') then
   terms:=private.product_draft_write(r,org,center,record_id);
   record_id:=(terms->>'id')::uuid;version_n:=(terms->>'version')::bigint;subject:='product_drafts';audit_delta:=terms->'audit';
  else
  if r->>'expected_version' is not null and not exists(select 1 from core.products p where p.org_id=org and p.center_id=center and p.id=(r->>'product_id')::uuid and p.version=(r->>'expected_version')::bigint) then perform private.fail('VERSION_CONFLICT');end if;

  if coalesce((r#>>'{terms,freeze,enabled}')::bool,false) or coalesce((r#>>'{terms,freeze,extends_validity}')::bool,false) then perform private.require_feature(org,'F17');end if;
  if exists(select 1 from jsonb_array_elements(r#>'{terms,scopes}') x where x->>'center_id' is not null and x->>'center_id'<>center::text) then perform private.require_feature(org,'F18');end if;
  terms:=r->'terms';
  if terms->>'kind'='credits' and coalesce((terms->>'credits')::int,0)<=0 then perform private.fail('VALIDATION_FAILED');end if;
  if terms->>'kind'='timed' then perform private.require_feature(org,'F16');if terms->>'credits' is not null then perform private.fail('VALIDATION_FAILED');end if;end if;
  if jsonb_array_length(terms->'scopes')=0 then perform private.fail('VALIDATION_FAILED');end if;
  selected:=coalesce((r->>'product_id')::uuid,private.new_id(p_ids,11));
  if r->>'product_id' is null then insert into core.products(id,org_id,center_id,name,state) values(selected,org,center,terms->>'name','active');
  elsif not exists(select 1 from core.products where org_id=org and center_id=center and id=selected) then perform private.fail('NOT_FOUND');end if;
  insert into core.product_versions(id,org_id,center_id,product_id,published_name,kind,booking_mode,credits,price_minor,currency,refund_method,freeze_terms,quota,effective_at,refund_terms,version_note,suggested_validity_days)
   values(record_id,org,center,selected,terms->>'name',terms->>'kind',terms->>'booking_mode',(terms->>'credits')::int,(terms->>'price_minor')::bigint,terms->>'currency',terms#>>'{refund,method}',terms->'freeze',nullif(terms->'quota','null'),now(),terms->'refund',r->>'version_note',(terms->>'suggested_validity_days')::int);
  for entry in select * from jsonb_array_elements(terms->'scopes') loop
   if entry->>'center_id' is not null and not exists(select 1 from core.centers where org_id=org and id=(entry->>'center_id')::uuid) then perform private.fail('NOT_FOUND');end if;
   if entry->>'discipline_id' is not null and not exists(select 1 from core.disciplines where org_id=org and id=(entry->>'discipline_id')::uuid) then perform private.fail('NOT_FOUND');end if;
   insert into core.product_scopes(id,org_id,product_version_id,scope_kind,center_id,discipline_id,class_id,event_id,usage_targets,session_formats)
    values(private.new_id(p_ids,idx),org,record_id,entry->>'scope_kind',(entry->>'center_id')::uuid,(entry->>'discipline_id')::uuid,(entry->>'class_id')::uuid,(entry->>'event_id')::uuid,array(select jsonb_array_elements_text(entry->'usage_targets')),
     case when entry ? 'session_formats' then array(select distinct f from jsonb_array_elements_text(entry->'session_formats') f order by f) end);
   idx:=idx+1;
  end loop;
  if r->>'product_id' is not null then update core.products set name=terms->>'name',version=version+1 where org_id=org and id=selected;end if;
  if r#>>'{draft,action}'='publish' then
   -- The reviewed draft is consumed atomically with the version it became.
   delete from private.product_drafts x where x.org_id=org and x.center_id=center and x.id=(r#>>'{draft,id}')::uuid
    and x.version=(r#>>'{draft,expected_version}')::bigint and x.product_id is not distinct from (r->>'product_id')::uuid;
   if not found then perform private.fail(case when exists(select 1 from private.product_drafts x where x.org_id=org and x.center_id=center and x.id=(r#>>'{draft,id}')::uuid) then 'VERSION_CONFLICT' else 'NOT_FOUND' end);end if;
  end if;
  subject:='product_versions';
  end if;

 when 'collection_record_v1' then
  perform private.record_collection(r,org,center,record_id,operation_id,p_ids,idx);
  subject:='cash_movements';

 when 'entitlements_get_v1' then
  out:=private.purchased_rights(r,org,person,center);

 when 'products_list_v1' then out:=private.catalog_page(r,org,person,center);

 when 'credit_adjust_v1','entitlement_extend_v1' then
  terms:=private.p02_rights(p_operation,r,org,center,actor_account,person,operation_id,p_ids,p_aux);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';audit_delta:=terms->'audit';

 when 'freeze_preview_v1','freeze_apply_v1','freeze_end_preview_v1','freeze_end_apply_v1','freeze_cancel_preview_v1','freeze_cancel_apply_v1' then
  terms:=private.p02_freeze(p_operation,r,org,center,actor_account,person,operation_id,p_ids,p_aux);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';audit_delta:=terms->'audit';
  if terms#>>'{audit,request,reason}' is not null then r:=r||jsonb_build_object('reason',terms#>>'{audit,request,reason}');end if;

 when 'sale_terminate_preview_v1','sale_terminate_apply_v1','sale_change_preview_v1','sale_change_apply_v1','sale_renew_preview_v1','sale_renew_apply_v1' then
  terms:=private.p02_sale(p_operation,r,org,center,actor_account,person,operation_id,p_ids,p_aux,p_actor_auth_id,p_session_id);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';audit_delta:=terms->'audit';
  if terms#>>'{audit,request,reason}' is not null then r:=r||jsonb_build_object('reason',terms#>>'{audit,request,reason}');end if;

 when 'finance_get_v1','collection_correct_preview_v1','collection_correct_apply_v1','sale_refund_preview_v1','sale_refund_apply_v1','instructor_payment_record_v1','instructor_payment_correct_v1' then
  terms:=private.p03_finance(p_operation,r,org,center,actor_account,person,operation_id,p_ids,p_aux);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';version_n:=coalesce((terms->>'version')::bigint,1);audit_delta:=terms->'audit';
  if terms->>'reason' is not null then r:=r||jsonb_build_object('reason',terms->>'reason');end if;
 else perform private.fail('NOT_FOUND');
 end case;
 return row(out,record_id,version_n,subject,audit_delta,r,center,person)::private.operation_result;
end
$function$;
