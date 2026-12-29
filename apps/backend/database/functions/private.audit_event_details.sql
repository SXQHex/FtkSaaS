CREATE OR REPLACE FUNCTION private.audit_event_details(p_org uuid, p_event uuid, p_known jsonb, p_finance boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare e core.audit_events;facts jsonb;changes jsonb;fresh jsonb:='[]';amount jsonb;effects jsonb;h private.frontend_settings_history;named record;q jsonb;
begin
 select * into e from core.audit_events a where a.org_id=p_org and a.id=p_event;
 if e.id is null then return jsonb_build_object('diff',null,'amount',null,'effects',null);end if;
 facts:=e.diff->'facts';effects:=facts->'effects';q:=e.diff->'quote';
 select * into named from private.audit_named_subject(e.action,e.subject_table,e.subject_id,e.diff);
 if e.action in ('settings_update_v1','settings_reset_apply_v1') then
  select * into h from private.frontend_settings_history x where x.operation_id=e.operation_id;
  -- Contact and billing values and nested templates are named without their content.
  select coalesce(jsonb_agg(case when k ~ '(email|phone|address|billing|url|description|directions|security|consent)' or jsonb_typeof(coalesce(nullif(h.after_values->k,'null'),h.before_values->k)) in ('object','array')
    then jsonb_build_object('field',k,'old_value',null,'new_value',null)
    else jsonb_build_object('field',k,'old_value',h.before_values->k,'new_value',h.after_values->k) end order by k),'[]') into fresh
  from (select jsonb_object_keys(h.before_values) k union select jsonb_object_keys(h.after_values)) keys where h.before_values->k is distinct from h.after_values->k;
 elsif facts is not null then fresh:=coalesce(facts->'changes','[]');
 elsif jsonb_typeof(e.diff->'changes')='array' then fresh:=e.diff->'changes';
 else
  -- Worker records have no command around them; their single step is known.
  case e.action
  when 'seat_offer_issue_v1' then
   select jsonb_build_array(jsonb_build_object('field','state','old_value',null,'new_value','active'),jsonb_build_object('field','expires_at','old_value',null,'new_value',x.expires_at)) into fresh from core.seat_offers x where x.org_id=p_org and x.id=e.subject_id and e.subject_table='seat_offers';
  when 'seat_offer_expire_v1' then if e.subject_table='seat_offers' then fresh:=jsonb_build_array(jsonb_build_object('field','state','old_value','active','new_value','expired'));end if;
  when 'request_expire_v1' then fresh:=jsonb_build_array(jsonb_build_object('field','state','old_value',null,'new_value','expired'));
  when 'platform_organization_suspension_set_v1' then
   if jsonb_typeof(e.diff->'platform_suspended')='boolean' then fresh:=jsonb_build_array(jsonb_build_object('field','platform_suspended','old_value',not (e.diff->>'platform_suspended')::boolean,'new_value',e.diff->'platform_suspended'));end if;
  when 'subscription_upgrade_quote_v1' then
   select jsonb_build_array(jsonb_build_object('field','plan','old_value',a.name,'new_value',b.name),jsonb_build_object('field','plan_period','old_value',a.period,'new_value',b.period)) into fresh
   from core.saas_quotes x join core.saas_plan_versions a on a.id=x.from_plan_id join core.saas_plan_versions b on b.id=x.to_plan_id where e.subject_table='saas_quotes' and x.org_id=p_org and x.id=e.subject_id;
  when 'subscription_boundary_apply_v1' then
   select jsonb_build_array(jsonb_build_object('field','plan','old_value',(select p.name from core.saas_plan_versions p where p.id::text=e.diff->>'old_plan_id'),
    'new_value',(select p.name from core.saas_change_requests c join core.saas_plan_versions p on p.id=c.target_plan_id where c.org_id=p_org and c.id::text=e.diff->>'change_id'))) into fresh;
  when 'notification_preferences_set_v1' then
   -- Older rows kept only the choice they belong to and, for a while, its request.
   select jsonb_build_array(jsonb_build_object('field','channel','old_value',null,'new_value',x.channel),jsonb_build_object('field','purpose','old_value',null,'new_value',x.purpose))
    ||coalesce((select jsonb_build_array(jsonb_build_object('field','enabled','old_value',null,'new_value',c.request->'enabled')) from private.p06_contexts c where c.receipt_id=e.operation_id and c.org_id=e.org_id and jsonb_typeof(c.request->'enabled')='boolean'),'[]')
   into fresh from core.notification_preferences x where x.org_id=p_org and x.id=e.subject_id;
  else fresh:=private.audit_saved_changes(e);end case;
  fresh:=coalesce(fresh,'[]');
 end if;
 if e.diff?'student_credit_added_minor' then
  fresh:=fresh||jsonb_build_array(jsonb_build_object('field','credit_added_minor','old_value',null,'new_value',e.diff->'student_credit_added_minor'),jsonb_build_object('field','debt_reduction_minor','old_value',null,'new_value',e.diff->'remaining_removed_minor'),
   jsonb_build_object('field','currency','old_value',null,'new_value',e.diff->'currency'));
 end if;
 if q->>'calculated_minor' is not null then
  fresh:=fresh||coalesce((select jsonb_agg(jsonb_build_object('field',k.f,'old_value',null,'new_value',q->k.f) order by k.f) from (values ('debt_reduction_minor'),('credit_added_minor')) k(f) where q->>k.f is not null),'[]')
   ||case when e.action='sale_change_apply_v1' then jsonb_build_array(jsonb_build_object('field','refund_minor','old_value',null,'new_value',q->'calculated_minor')) else '[]' end;
  if e.action<>'sale_change_apply_v1' then amount:=jsonb_build_object('amount_minor',q->>'calculated_minor','currency',q->>'currency','method',null);end if;
 end if;
 fresh:=coalesce((select jsonb_agg(jsonb_build_object('field',split_part(x->>'field',':',1),'old_value',private.audit_shown_value(p_org,x->'old_value'),'new_value',private.audit_shown_value(p_org,x->'new_value'))
   ||case when x->>'field' like 'attendance\_result:%' then jsonb_build_object('label',(select p.display_name from core.people p where p.org_id=p_org and p.id=private.p07_person_root(p_org,split_part(x->>'field',':',2)::uuid)))
     when x->>'field' like 'permission:%' then jsonb_build_object('label',split_part(x->>'field',':',2)) else '{}' end order by n)
  from jsonb_array_elements(fresh) with ordinality z(x,n)),'[]');
 -- The published fields keep their place; a value read around the command
 -- replaces the older form of the same field.
 changes:=coalesce((select jsonb_agg(z.x order by z.place,z.part,z.n) from (
   select k.x,k.n,0 part,min(k.n) over (partition by k.x->>'field') place from jsonb_array_elements(coalesce(p_known->'changes','[]')) with ordinality k(x,n)
    where not exists(select 1 from jsonb_array_elements(fresh) y where y->>'field'=k.x->>'field')
   union all select f.x,f.n,1,coalesce((select min(k.n) from jsonb_array_elements(coalesce(p_known->'changes','[]')) with ordinality k(x,n) where k.x->>'field'=f.x->>'field'),2147483647)
    from jsonb_array_elements(fresh) with ordinality f(x,n)) z),'[]');
 if amount is null then case
  when e.action in ('sale_apply_v1','sale_renew_apply_v1','sale_change_apply_v1') then select jsonb_build_object('amount_minor',x.net_minor::text,'currency',x.currency,'method',null) into amount from core.sales x where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='cash_movements' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',x.currency,'method',x.payment->>'method') into amount from core.cash_movements x where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='debt_adjustments' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',d.currency,'method',null) into amount from core.debt_adjustments x join core.debts d on d.org_id=x.org_id and d.id=x.debt_id where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='student_credit_movements' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',x.currency,'method',null) into amount from core.student_credit_movements x where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='instructor_payments' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',x.currency,'method',x.payment_details->>'method') into amount from core.instructor_payments x where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='event_registrations' and e.action='event_register_v1' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',x.currency,'method',null) into amount from core.event_registrations x where x.org_id=p_org and x.id=e.subject_id and x.currency is not null;
  when e.action='event_registration_cancel_v1' then if (e.diff->>'student_credit_added_minor')::bigint>0 then amount:=jsonb_build_object('amount_minor',e.diff->>'student_credit_added_minor','currency',e.diff->>'currency','method',null);end if;
  when e.subject_table='saas_quotes' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',x.currency,'method',null) into amount from core.saas_quotes x where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='event_payment_preparations' then select jsonb_build_object('amount_minor',d.amount_minor::text,'currency',d.currency,'method',null) into amount from core.event_payment_preparations x join core.debts d on d.org_id=x.org_id and d.id=x.debt_id where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='saas_payment_verifications' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',x.currency,'method',null) into amount from core.saas_payment_verifications x where x.org_id=p_org and x.id=e.subject_id;
  when named.subject_table='settlement_requests' then select jsonb_build_object('amount_minor',x.proposal->>'amount_minor','currency',x.currency,'method',null) into amount from private.settlement_requests x where x.org_id=p_org and x.id=named.subject_id and x.proposal->>'amount_minor' is not null;
  else null;end case;end if;
 if e.subject_table='import_jobs' and e.action='import_apply_v1' or e.action='import_rows_process_v1' and e.diff->>'phase'='apply' then
  select jsonb_build_object('rows_applied',count(*) filter(where x.state='applied'),'rows_failed',count(*) filter(where x.state='failed'),'rows_skipped',count(*) filter(where x.state not in ('applied','failed'))) into effects
  from core.import_rows x join core.import_jobs j on j.org_id=x.org_id and j.id=x.job_id where x.org_id=p_org and x.center_id=j.center_id and x.job_id=e.subject_id having count(*)>0;
 end if;
 if not p_finance then
  -- Staff without finance.read keep the row; list prices are not payments.
  amount:=null;
  changes:=coalesce((select jsonb_agg(x order by n) from jsonb_array_elements(changes) with ordinality z(x,n) where x->>'field'='price_minor' or x->>'field' !~ '(minor|bps)$' and x->>'field'<>'payment_method'
    and (x->>'field'<>'currency' or exists(select 1 from jsonb_array_elements(changes) y where y->>'field'='price_minor'))),'[]');
 end if;
 return jsonb_build_object('diff',case when changes<>'[]' then jsonb_build_object('changes',changes) end,'amount',amount,'effects',effects);
end$function$;
