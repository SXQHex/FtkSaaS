CREATE OR REPLACE FUNCTION private.audit_preview_details(op text, p_org uuid, p_center uuid, r jsonb, res jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare target text:=replace(op,'_preview_v1','_apply_v1');ref record;old_row jsonb;side jsonb;fresh jsonb;kept jsonb;extra jsonb:='[]';effects jsonb:='{}';amount jsonb;e jsonb:=coalesce(nullif(res->'effects','null'),'[]');
 q jsonb;sale uuid;extends boolean;n bigint;currency text;
begin
 select * into ref from private.audit_prior_reference(target,p_org,p_center,r) limit 1;
 old_row:=private.audit_row_state(p_org,ref.subject_table,ref.subject_id);
 side:=private.audit_side_state(target,p_org,p_center,r);
 case op
 when 'sale_preview_v1' then
  q:=res->'sale';
  fresh:=jsonb_build_object('package',(select x.published_name from core.product_versions x where x.org_id=p_org and x.id=(r->>'product_version_id')::uuid),
   'start_date',r->'start_date','end_date',r->'end_date','credits',q->'granted');
  old_row:=null;
  if q->>'debt_minor' is not null then amount:=jsonb_build_object('amount_minor',q->>'debt_minor','currency',q->>'currency','method',null);end if;
 when 'sale_renew_preview_v1','sale_change_preview_v1' then
  q:=res->'sale_lifecycle';
  fresh:=jsonb_build_object('package',(select x.published_name from core.product_versions x where x.org_id=p_org and x.id=coalesce(q->>'product_version_id',r->>'product_version_id',r->>'new_product_version_id')::uuid),
   'start_date',r->'start_date','end_date',r->'end_date');
  select jsonb_build_object('amount_minor',x->>'amount_minor','currency',x->>'currency','method',null) into amount from jsonb_array_elements(e) x where x->>'action'='create' and x#>>'{entity,type}'='sales' and x->>'amount_minor' is not null limit 1;
  q:=nullif(q->'refund','null');
  if q->>'calculated_minor' is not null then
   extra:=private.audit_new_value('refund_minor',q->'calculated_minor')||private.audit_new_value('debt_reduction_minor',q->'debt_reduction_minor')||private.audit_new_value('credit_added_minor',q->'credit_added_minor')||private.audit_new_value('currency',q->'currency');
  end if;
  if op='sale_change_preview_v1' then
   effects:=jsonb_build_object('reservations_cancelled',jsonb_array_length(coalesce(nullif(r->'cancel_reservation_ids','null'),'[]')),'reservations_kept',jsonb_array_length(coalesce(nullif(r->'keep_reservation_ids','null'),'[]')));
  end if;
 when 'sale_terminate_preview_v1' then
  fresh:='{"state":"terminated"}';kept:=private.audit_kept_values(old_row,array['package','start_date','end_date','remaining']);
  select jsonb_build_object('reservations_kept',count(*)) into effects from jsonb_array_elements(e) x where x#>>'{entity,type}'='reservations';
 when 'sale_refund_preview_v1' then
  kept:=private.audit_kept_values(old_row,array['package','start_date','end_date']);
  select sum((x->>'amount_minor')::bigint),min(x->>'currency') into n,currency from jsonb_array_elements(e) x;
  if n is not null then
   amount:=jsonb_build_object('amount_minor',n::text,'currency',currency,'method',null);
   select private.audit_new_value('debt_reduction_minor',to_jsonb(coalesce(sum((x->>'amount_minor')::bigint) filter(where x#>>'{entity,type}'='debts'),0)::text))
    ||private.audit_new_value('credit_added_minor',to_jsonb(coalesce(sum((x->>'amount_minor')::bigint) filter(where x#>>'{entity,type}'='people'),0)::text))||private.audit_new_value('currency',to_jsonb(currency)) into extra from jsonb_array_elements(e) x;
  end if;
 when 'freeze_preview_v1','freeze_end_preview_v1','freeze_cancel_preview_v1' then
  sale:=coalesce((r->>'sale_id')::uuid,(select x.sale_id from core.freezes x where x.org_id=p_org and x.id=(r->>'freeze_id')::uuid));
  select coalesce((p.freeze_terms->>'extends_validity')::boolean,false) into extends from core.sales s join core.product_versions p on p.org_id=s.org_id and p.id=s.product_version_id where s.org_id=p_org and s.id=sale;
  if op='freeze_preview_v1' then
   old_row:=side;
   fresh:=jsonb_build_object('freeze_start_date',r#>'{dates,start_date}','freeze_end_date',r#>'{dates,end_date}');
   n:=(r#>>'{dates,end_date}')::date-(r#>>'{dates,start_date}')::date;
  elsif op='freeze_end_preview_v1' then
   kept:=private.audit_kept_values(old_row,array['freeze_start_date']);
   fresh:=jsonb_build_object('freeze_end_date',r->'end_date');
   n:=(r->>'end_date')::date-(old_row->>'freeze_end_date')::date;
  else
   kept:=private.audit_kept_values(old_row,array['freeze_start_date','freeze_end_date']);
   fresh:='{"state":"cancelled"}';
   n:=(old_row->>'freeze_start_date')::date-(old_row->>'freeze_end_date')::date;
  end if;
  if extends then old_row:=old_row||jsonb_build_object('end_date',side->'end_date');fresh:=fresh||jsonb_build_object('end_date',(side->>'end_date')::date+n::int);end if;
  select jsonb_build_object('reservations_kept',count(*)) into effects from jsonb_array_elements(e) x where x#>>'{entity,type}'='reservations';
 when 'collection_correct_preview_v1' then
  old_row:=side;q:=res->'collection_action';
  -- A plain correction states its direction, an action names itself.
  extra:=private.audit_new_value('correction',coalesce(r->'action',r#>'{correction,direction}'));
  if r->>'action'='change_method' then
   fresh:=jsonb_build_object('payment_method',q#>'{new_payment,method}');
   amount:=jsonb_build_object('amount_minor',side->>'amount_minor','currency',side->>'currency','method',q#>>'{new_payment,method}');
  elsif r->>'action' is not null then
   fresh:='{"amount_minor":"0"}';
   amount:=jsonb_build_object('amount_minor',side->>'amount_minor','currency',side->>'currency','method',side->>'payment_method');
  else
   n:=(r#>>'{correction,amount_minor}')::bigint;
   fresh:=jsonb_build_object('amount_minor',((side->>'amount_minor')::bigint+case r#>>'{correction,direction}' when 'decrease' then -n else n end)::text);
   amount:=jsonb_build_object('amount_minor',n::text,'currency',r#>>'{correction,currency}','method',side->>'payment_method');
  end if;
  if amount->>'amount_minor' is null then amount:=null;end if;
 when 'reservation_impact_preview_v1' then
  q:=r->'change';extra:=private.audit_new_value('change_kind',q->'kind');
  case q->>'kind'
  when 'credit_adjust' then old_row:=side;fresh:=jsonb_build_object('remaining',(side->>'remaining')::numeric+case q->>'direction' when 'decrease' then -1 else 1 end*(q->>'quantity')::numeric);
  when 'entitlement_extend' then old_row:=side;fresh:=jsonb_build_object('end_date',q->'end_date');
  when 'negative_limit' then fresh:=jsonb_build_object('limit_count',q->'allowed_negative_credits');
   extra:=extra||private.audit_new_value('discipline',(select to_jsonb(d.name) from core.disciplines d where d.org_id=p_org and d.id=(q->>'discipline_id')::uuid));
  when 'policy' then
   extra:=extra||private.audit_new_value('policy_key',q->'key');
   old_row:=private.audit_row_state(p_org,'policy_versions',(select x.id from core.policy_versions x where x.org_id=p_org and x.key=q->>'key' and x.scope_center_id is not distinct from p_center
    and x.value->>'discipline_id' is not distinct from q#>>'{value,discipline_id}' and x.effective_at<=now() order by x.effective_at desc,x.created_at desc,x.id desc limit 1));
   select coalesce(jsonb_object_agg(case when k='value' then 'value' else 'value.'||k end,v),'{}')||jsonb_build_object('effective_at',(q->>'effective_at')::timestamptz) into fresh from jsonb_each(case when jsonb_typeof(q->'value')='object' then q->'value' else '{}' end) z(k,v) where k not in ('kind','discipline_id') and jsonb_typeof(v) in ('string','number','boolean');
  else null;end case;
  effects:=jsonb_build_object('reservations_affected',jsonb_array_length(coalesce(nullif(res->'affected','null'),'[]')));
 when 'program_preview_v1' then
  q:=r->'schedule';
  -- What the request leaves to the defaults is not a change it states.
  fresh:=jsonb_strip_nulls(jsonb_build_object('weekdays',(select string_agg(z.x,',' order by z.o) from jsonb_array_elements_text(q->'weekdays') with ordinality z(x,o)),'local_start',left(q->>'local_start',5),'duration_minutes',q->'duration_minutes','starts_on',q->'starts_on','ends_on',q->'ends_on','timezone',q->'timezone'));
  select private.audit_new_value('instructor',private.audit_people(array_agg(distinct (x->>'person_id')::uuid))) into extra from jsonb_array_elements(coalesce(nullif(q->'assignments','null'),'[]')) x where x->>'duty'='instructor';
  extra:=extra||private.audit_new_value('capacity',coalesce(q#>'{capacity,nominal}',q#>'{capacity,total}'));
  select jsonb_build_object('sessions_created',count(*) filter(where x->>'action'='create'),'sessions_changed',count(*) filter(where x->>'action'='adjust'),'sessions_cancelled',count(*) filter(where x->>'action'='cancel')) into effects from jsonb_array_elements(e) x where x#>>'{entity,type}'='sessions';
 when 'session_change_preview_v1' then
  select x into q from jsonb_array_elements(coalesce(nullif(res->'sessions','null'),'[]')) x where x->>'session_id'=r->>'session_id' limit 1;
  fresh:='{}';
  if q is not null and r#>'{patch,interval}' is not null then fresh:=fresh||jsonb_build_object('starts_at',(q#>>'{interval,starts_at}')::timestamptz,'ends_at',(q#>>'{interval,ends_at}')::timestamptz);end if;
  if r#>'{patch,capacity}' is not null then fresh:=fresh||jsonb_build_object('capacity',coalesce(r#>'{patch,capacity,nominal}',r#>'{patch,capacity,total}'));end if;
  if q is not null and r#>'{patch,resources}' is not null then
   fresh:=fresh||jsonb_build_object('room',(select string_agg(o.name,', ' order by o.name) from jsonb_array_elements(q->'resources') x join core.rooms o on o.org_id=p_org and o.id::text=x->>'id' where x->>'kind'='room'));end if;
  if q is not null and r#>'{patch,assignments}' is not null then
   fresh:=fresh||jsonb_build_object('instructor',(select private.audit_people(array_agg(distinct (x->>'person_id')::uuid)) from jsonb_array_elements(q->'assignments') x where x->>'duty'='instructor'),
    'assistant',(select private.audit_people(array_agg(distinct (x->>'person_id')::uuid)) from jsonb_array_elements(q->'assignments') x where x->>'duty'='assistant'));end if;
  if fresh->'starts_at' is null then kept:=private.audit_kept_values(old_row,array['starts_at','ends_at']);end if;
  select jsonb_build_object('sessions_changed',count(*),'members_notified',coalesce((res->>'notify_member_count')::bigint,0),
   'reservations_affected',(select count(*) from core.reservations v where v.org_id=p_org and v.center_id=p_center and v.state='active' and v.session_id in (select (y->>'session_id')::uuid from jsonb_array_elements(coalesce(nullif(res->'sessions','null'),'[]')) y)))
   into effects from jsonb_array_elements(e) x where x#>>'{entity,type}'='sessions';
 when 'session_cancel_preview_v1' then
  fresh:='{"state":"cancelled"}';kept:=private.audit_kept_values(old_row,array['starts_at','ends_at']);
  select jsonb_build_object('sessions_cancelled',count(*) filter(where x#>>'{entity,type}'='sessions'),'reservations_cancelled',count(*) filter(where x#>>'{entity,type}'='reservations'),
   'credits_returned',coalesce(sum((x->>'quantity')::bigint) filter(where x#>>'{entity,type}'='entitlement_allocations'),0)) into effects from jsonb_array_elements(e) x;
  -- The cancellation tells everyone who holds or waits for a place.
  with closing as (select (x#>>'{entity,id}')::uuid id from jsonb_array_elements(e) x where x#>>'{entity,type}'='sessions')
  select count(*) into n from (select v.person_id from core.reservations v join closing c on c.id=v.session_id where v.org_id=p_org and v.state='active'
   union select v.person_id from core.waitlist_entries v join closing c on c.id=v.session_id where v.org_id=p_org and v.state in ('waiting','offered')
   union select v.person_id from core.seat_offers v join closing c on c.id=v.session_id where v.org_id=p_org and v.state='active') x;
  effects:=effects||jsonb_build_object('members_notified',n);
 when 'attendance_correct_preview_v1' then
  select coalesce(jsonb_agg(jsonb_build_object('field','attendance_result:'||v.person_id,'old_value',a.result,'new_value',x->'result') order by k.n),'[]') into extra
  from jsonb_array_elements(r->'corrections') with ordinality k(x,n) join core.reservations v on v.org_id=p_org and v.id=(k.x->>'reservation_id')::uuid
  left join core.attendance_entries a on a.org_id=v.org_id and a.center_id=v.center_id and a.reservation_id=v.id;
  -- A right already in the corrected state does not move again.
  select jsonb_build_object('reservations_affected',jsonb_array_length(r->'corrections'),'credits_returned',coalesce(sum((x->>'quantity')::bigint) filter(where x->>'action'='release' and h.state is distinct from 'released'),0),
   'credits_consumed',coalesce(sum((x->>'quantity')::bigint) filter(where x->>'action'='consume' and h.state is distinct from 'consumed'),0)) into effects from jsonb_array_elements(e) x
   left join lateral (select coalesce((select a.state from core.entitlement_allocations a where a.org_id=p_org and a.reservation_id=(x#>>'{entity,id}')::uuid order by a.created_at desc,a.id desc limit 1),
    (select d.state from core.credit_deficits d where d.org_id=p_org and d.reservation_id=(x#>>'{entity,id}')::uuid order by d.created_at desc,d.id desc limit 1)) state) h on true
   where x#>>'{entity,type}'='reservations';
 when 'event_cancel_preview_v1' then
  fresh:='{"state":"cancelled"}';
  select sum((x->>'amount_minor')::bigint),min(x->>'currency') into n,currency from jsonb_array_elements(e) x where x#>>'{entity,type}'='debts';
  if n>0 then
   select private.audit_new_value('credit_added_minor',to_jsonb(coalesce(sum((x->>'amount_minor')::bigint) filter(where x->>'action'='create'),0)::text))
    ||private.audit_new_value('debt_reduction_minor',to_jsonb(coalesce(sum((x->>'amount_minor')::bigint) filter(where x->>'action'='adjust'),0)::text))||private.audit_new_value('currency',to_jsonb(currency)) into extra
   from jsonb_array_elements(e) x where x#>>'{entity,type}'='debts';
  end if;
  select jsonb_build_object('registrations_cancelled',coalesce((side->>'#registrations_cancelled')::bigint,0),'credits_returned',coalesce(sum((x->>'quantity')::bigint),0)) into effects from jsonb_array_elements(e) x where x#>>'{entity,type}'='entitlement_allocations';
 when 'event_registration_preview_v1' then
  old_row:=null;
  if r->>'sale_id' is not null then
   fresh:=jsonb_build_object('package',(select p.published_name from core.sales s join core.product_versions p on p.org_id=s.org_id and p.id=s.product_version_id where s.org_id=p_org and s.id=(r->>'sale_id')::uuid));
  else
   select jsonb_build_object('amount_minor',x.terms->>'fee_minor','currency',x.terms->>'currency','method',null) into amount from core.events x where x.org_id=p_org and x.id=(r->>'event_id')::uuid and x.terms->>'fee_minor' is not null;
  end if;
 when 'series_membership_preview_v1' then
  fresh:='{}';extra:=private.audit_new_value('person',private.audit_people(array[(r->>'person_id')::uuid]));
  if res->'series_membership' is not null then effects:=private.series_membership_effects(res->'series_membership',(r->>'notify_member')::boolean);end if;
 when 'role_revoke_preview_v1' then
  fresh:='{"state":"inactive"}';extra:=private.audit_kept_values(old_row,array['role']);
  effects:=jsonb_build_object('sessions_affected',jsonb_array_length(case when jsonb_typeof(res->'sessions')='array' then res->'sessions' else '[]' end));
 when 'person_merge_preview_v1' then
  old_row:=null;
  extra:=private.audit_new_value('merged_person',jsonb_build_object('merged',r->'source_id'))||private.audit_new_value('decision',coalesce(nullif(res#>'{merge_summary,decision}','null'),nullif(r->'decision','null'),'"merge"'));
 when 'document_publication_preview_v1' then
  old_row:=null;
  select jsonb_build_object('version_label',r->'version_label','document',r#>'{digital_content,name}','effective_at',r->'effective_at','renewed_acceptance',bool_or((x->>'renewed_acceptance')::boolean),'required_for',string_agg(distinct x->>'gate',', ')) into fresh
  from jsonb_array_elements(case when jsonb_typeof(r->'requirements')='array' then r->'requirements' else '[]' end) x;
 when 'import_preview_v1' then
  old_row:=null;q:=res->'import_summary';
  effects:=jsonb_build_object('rows_valid',coalesce(q->'valid_rows','0'),'rows_invalid',coalesce(q->'invalid_rows','0'),'rows_skipped',coalesce(q->'replayed_rows','0'));
 else null;
 end case;
 return jsonb_build_object('changes',private.audit_state_diff(private.audit_known_state(old_row,fresh),fresh)||coalesce(kept,'[]')||coalesce(extra,'[]'),
  'amount',amount,'effects',nullif(effects,'{}'),'reason',coalesce(private.audit_request_reason(r),nullif(btrim(res#>>'{merge_summary,reason}'),'')),
  'blockers',jsonb_build_object('count',jsonb_array_length(coalesce(nullif(res->'blockers','null'),'[]')),
   'codes',(select coalesce(jsonb_agg(distinct x->>'code'),'[]') from jsonb_array_elements(coalesce(nullif(res->'blockers','null'),'[]')) x where x->>'code' is not null)));
end$function$;
