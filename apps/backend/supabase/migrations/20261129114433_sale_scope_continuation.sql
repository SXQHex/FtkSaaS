begin;

create function pg_temp.change_rule(body text, target regprocedure, old_text text, new_text text)
returns text language plpgsql as $change$
begin
 if array_length(string_to_array(body,old_text),1) <> 2 then
  raise exception 'Unexpected definition of % at %', target,left(old_text,96);
 end if;
 return replace(body,old_text,new_text);
end $change$;

create function private.sale_discount_availability(org uuid,center uuid,actor uuid,price bigint) returns jsonb
language plpgsql stable set search_path='' as $$
declare upper_percent integer; floor_minor bigint;
begin
 if not exists(select 1 from core.permission_overrides p where p.org_id=org and p.center_id=center
   and p.person_id=actor and p.permission='sale.discount' and p.enabled) then return jsonb_build_object('status','permission_required');end if;
 select (p.value->>'value')::integer into upper_percent from private.policy_at(org,null,'sale_discount_percent_upper',clock_timestamp()) p;
 if upper_percent is null or upper_percent not between 0 and 100 then return jsonb_build_object('status','policy_required');end if;
 floor_minor:=ceil(price::numeric*(100-upper_percent)/100)::bigint;
 return jsonb_build_object('status',case when floor_minor<price then 'available' else 'no_discount' end,'minimum_net_minor',floor_minor::text);
end $$;

revoke all on function private.sale_discount_availability(uuid,uuid,uuid,bigint) from public, anon, authenticated;
grant execute on function private.sale_discount_availability(uuid,uuid,uuid,bigint) to service_role;

do $migration$
declare target regprocedure := 'private.reserve_negative(uuid,uuid,uuid,uuid,uuid[],integer)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$ select (p.value->>'value')::bigint into lim from private.policy_at(org,ses.center_id,'negative_default',clock_timestamp()) p;
$before$||chr(32)||$before$
 select (p.value->>'value')::bigint into upper_n from private.policy_at(org,ses.center_id,'negative_upper',clock_timestamp()) p;
$before$||chr(32)||$before$
 select coalesce((select limit_count from core.negative_limit_overrides where org_id=org and person_id=private.p07_person_root(org,target) and center_id=ses.center_id and discipline_id=ses.discipline_id),lim) into lim;
 if lim is null or (lim=0 and upper_n is null) then perform private.fail('ENTITLEMENT_UNAVAILABLE');end if;
 if upper_n is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 select coalesce(sum(quantity),0) into used from core.credit_deficits where org_id=org and private.p07_same_person(org,person_id,target) and center_id=ses.center_id and discipline_id=ses.discipline_id and state in ('reserved','consumed');
 if used+1>least(lim,upper_n) then perform private.fail('CREDIT_LIMIT_EXCEEDED');end if;
$before$,
$after$ v:=private.lesson_limits(org,ses.center_id,target,ses.discipline_id);
 lim:=(v->>'effective_limit')::bigint;upper_n:=(v->>'upper_limit')::bigint;
 if lim is null or (lim=0 and upper_n is null) then perform private.fail('ENTITLEMENT_UNAVAILABLE');end if;
 if upper_n is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 used:=(v->>'reserved_deficit')::bigint+(v->>'consumed_deficit')::bigint;
 if used+1>lim then perform private.fail('CREDIT_LIMIT_EXCEEDED');end if;
$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.p07_subscription_command(text,jsonb,uuid,uuid,uuid,uuid[])'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$if t.name<>'business' then
   if kept$before$,
$after$if t.name not in ('business','starter') then
   if kept$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.owner_downgrade_resources(jsonb,uuid,uuid,jsonb)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$ result:=private.p06_page(items$before$,
$after$ if family in ('rooms','disciplines','instructors') and jsonb_array_length(items)=1 then
  item:=jsonb_build_object('suggested_resource_id',items#>'{0,retained_resource,id}');
 else item:='{}'::jsonb;end if;
 result:=private.p06_page(items$after$);
 sql := pg_temp.change_rule(sql,target,
$before$return jsonb_set(result,'{items}',items);$before$,
$after$return jsonb_set(result,'{items}',items)||item;$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$  select s.resolved_request,s.resolved_center into r,center$before$,
$after$  if p_operation='sale_preview_v1' and r?'document_purchase_id' then
   select x.payload into entry from core.previews v join private.preview_payloads x on x.preview_id=v.id
   join private.purchase_documents purchase on purchase.org_id=v.org_id and purchase.preview_id=v.id
   where v.org_id=org and v.actor_account_id=actor.id and v.operation='sale_apply_v1' and v.state='current'
    and v.id=(r->>'document_purchase_id')::uuid and x.expires_at>clock_timestamp()
    and (center is null or purchase.center_id=center) and not exists(
     select 1 from private.purchase_document_uses used where used.purchase_preview_id=v.id);
   if entry is null then perform private.fail('NOT_FOUND');end if;
   if not r?'product_version_id' then
    if r-ARRAY['client_api_version','request_id','org_id','center_id','document_purchase_id']<>'{}'::jsonb then perform private.fail('VALIDATION_FAILED');end if;
    r:=entry||jsonb_build_object('request_id',r->'request_id','document_purchase_id',r->'document_purchase_id');center:=(r->>'center_id')::uuid;
   end if;
  end if;
  select s.resolved_request,s.resolved_center into r,center$after$);
 sql := pg_temp.change_rule(sql,target,
$before$  out:=out||terms;
  update core.previews set dependencies=terms->'dependencies',result=out-'token' where id=record_id;if not r?'document_purchase_id'$before$,
$after$  out:=out||terms||jsonb_build_object('discount',private.sale_discount_availability(org,center,person,pv.price_minor));
  update core.previews set dependencies=terms->'dependencies',result=out-'token'-'discount' where id=record_id;if not r?'document_purchase_id'$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.sale_change_inventory_page(jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[])'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$ context:=jsonb_build_object$before$,
$after$ select jsonb_build_object('registration_id',x#>'{entity,id}','center_id',x#>'{sale_change_record,center_id}','version',x#>'{versions,1,version}')
 into k from jsonb_array_elements(items) x where x#>>'{entity,type}'='event_registrations' order by x#>>'{sale_change_record,starts_at}',x#>>'{entity,id}' limit 1;
 context:=jsonb_build_object$after$);
 sql := pg_temp.change_rule(sql,target,
$before$jsonb_build_object('sale_change_context',context);$before$,
$after$jsonb_build_object('sale_change_context',context)||case when k is not null then jsonb_build_object('first_blocking_event_registration',k) else '{}'::jsonb end;$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.sale_discount_amount(uuid,uuid,uuid,uuid,text)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$declare price bigint;net bigint;lim bigint;v jsonb;$before$,
$after$declare price bigint;net bigint;v jsonb;$after$);
 sql := pg_temp.change_rule(sql,target,
$before$ if not exists(select 1 from core.permission_overrides p where p.org_id=org and p.center_id=center and p.person_id=actor and p.permission='sale.discount' and p.enabled) then perform private.fail('FORBIDDEN');end if;
 select p.value into v from private.policy_at(org,null,'sale_discount_percent_upper',clock_timestamp()) p;
 if v is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 lim:=(v->>'value')::bigint;
 if v->>'kind' is distinct from 'integer' or lim is null or lim<0 or lim>100 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 -- Numeric arithmetic avoids int64 overflow and does not round a forbidden
 -- fraction of a minor unit into an allowed discount.
 if net::numeric*100<price::numeric*(100-lim) then perform private.fail('FORBIDDEN');end if;
$before$,
$after$ v:=private.sale_discount_availability(org,center,actor,price);
 if v->>'status'='permission_required' then perform private.fail('FORBIDDEN');end if;
 if v->>'status'='policy_required' then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 if net<(v->>'minimum_net_minor')::bigint then perform private.fail('FORBIDDEN');end if;
$after$);
 execute sql;
end $migration$;

do $migration$
declare target regprocedure := 'private.starter_validate_scope(uuid,uuid,jsonb)'; sql text := pg_get_functiondef(target);
begin
 sql := pg_temp.change_rule(sql,target,
$before$ if (scope->>'room_id' is null and exists(select 1 from core.rooms where org_id=org and center_id=center and state='active')) or
 (scope->>'discipline_id' is null and exists(select 1 from core.center_disciplines where org_id=org and center_id=center and state='active')) or
 (scope->>'instructor_id' is null and exists(select 1 from core.role_assignments where org_id=org and scope_center_id=center and role='instructor' and state='active')) then perform private.fail('VALIDATION_FAILED');end if;
$before$,
$after$ if exists(select 1 from (values ('room_id','rooms'),('discipline_id','disciplines'),('instructor_id','instructors')) f(id_field,family)
  where scope->>f.id_field is null and jsonb_array_length(private.downgrade_resource_rows(org,center,f.family,null))>0)
  then perform private.fail('VALIDATION_FAILED');end if;
$after$);
 execute sql;
end $migration$;

drop function pg_temp.change_rule(text,regprocedure,text,text);

notify pgrst, 'reload schema';

commit;
