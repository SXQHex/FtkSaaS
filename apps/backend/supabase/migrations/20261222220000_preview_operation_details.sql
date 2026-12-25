-- XREQ-098 third slice: a preview row says what it would change in every state,
-- the cards count the same rows their filter lists, automation runs explain
-- themselves and an audit export leaves its own record.
begin;

-- p06_previews is a short-lived copy of the request and is erased after the
-- preview expires. The shown values live with the preview itself: people by id,
-- no token, contact, note or document content.
alter table core.previews add column record jsonb;
create index previews_record_scope on core.previews(org_id,(record->>'center_id'),created_at) where record is not null;

-- Values of the record as it stands before the change, in the fields the new
-- side names.
create function private.audit_known_state(p_old jsonb,p_new jsonb) returns jsonb language sql immutable security invoker set search_path='' as $$
 select coalesce(jsonb_object_agg(k,p_old->k),'{}') from jsonb_object_keys(coalesce(p_new,'{}')) k where p_old?k
$$;

create function private.audit_new_value(p_field text,p_value jsonb) returns jsonb language sql immutable security invoker set search_path='' as $$
 select case when nullif(p_value,'null') is null then '[]' else jsonb_build_array(jsonb_build_object('field',p_field,'old_value',null,'new_value',p_value)) end
$$;

-- A value the decision is about although it stays as it is.
create function private.audit_kept_values(p_row jsonb,p_fields text[]) returns jsonb language sql immutable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('field',f,'old_value',p_row->f,'new_value',p_row->f) order by n),'[]')
 from unnest(p_fields) with ordinality z(f,n) where nullif(p_row->f,'null') is not null
$$;

-- What a preview would change. Read inside the preview's own transaction, so
-- the old values are the ones the person decided on.
create function private.audit_preview_details(op text,p_org uuid,p_center uuid,r jsonb,res jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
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
  fresh:=jsonb_strip_nulls(jsonb_build_object('weekdays',(select string_agg(z.x,',' order by z.o) from jsonb_array_elements_text(q->'weekdays') with ordinality z(x,o)),'local_start',left(q->>'local_start',5),'duration_minutes',q->'duration_minutes','starts_on',q->'starts_on','ends_on',q->'ends_on'));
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
  select count(*) into n from (select v.person_id from core.reservations v where v.org_id=p_org and v.session_id=(r->>'session_id')::uuid and v.state='active'
   union select v.person_id from core.waitlist_entries v where v.org_id=p_org and v.session_id=(r->>'session_id')::uuid and v.state in ('waiting','offered')
   union select v.person_id from core.seat_offers v where v.org_id=p_org and v.session_id=(r->>'session_id')::uuid and v.state='active') x;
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
  'amount',amount,'effects',nullif(effects,'{}'),'reason',nullif(btrim(coalesce(r->>'reason',res#>>'{merge_summary,reason}')),''),
  'blockers',jsonb_build_object('count',jsonb_array_length(coalesce(nullif(res->'blockers','null'),'[]')),
   'codes',(select coalesce(jsonb_agg(distinct x->>'code'),'[]') from jsonb_array_elements(coalesce(nullif(res->'blockers','null'),'[]')) x where x->>'code' is not null)));
end$$;

create function private.audit_preview_record(op text,p_org uuid,p_center uuid,r jsonb,res jsonb) returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('operation',op,'center_id',p_center,'expires_at',res->'expires_at','subject_table',s.subject_table,'subject_id',s.subject_id,'details',private.audit_preview_details(op,p_org,p_center,r,res))
 from (values(1)) one(n) left join lateral private.audit_attempt_subject(op,r) s on true
$$;

CREATE OR REPLACE FUNCTION private.p06_capture(op text, r jsonb, org uuid, account uuid, receipt uuid, subject text, out_data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare preview jsonb;applied uuid;
begin
 if not private.p06_trackable(op) then return;end if;
 if r ? 'operation_key' then
  insert into private.p06_contexts values(receipt,org,account,op,private.p06_scrub(case when op='lesson_request_create_v1' then r-'student_note' else r end),subject) on conflict(receipt_id) do nothing;
  -- An approval also names a preview, but only the applying command settles it.
  applied:=coalesce(r#>>'{preview,id}',r#>>'{impact_approval,id}',r#>>'{impact_approval,preview,id}')::uuid;
  if applied is not null and op not like '%\_approve\_v1' escape '\' then
   update core.previews set record=record||jsonb_build_object('applied_operation_id',receipt) where id=applied and org_id=org and actor_account_id=account and state='applied' and record is not null;
  end if;
 end if;
 if op like '%\_preview\_v1' escape '\' and op<>'import_preview_v1' then
  preview:=case when out_data ? 'preview' then out_data->'preview' else out_data end;
  if preview ? 'token' and preview ? 'expires_at' and exists(select 1 from core.previews where id=(preview->>'id')::uuid and actor_account_id=account and org_id=org) then
   insert into private.p06_previews values((preview->>'id')::uuid,org,account,op,private.p06_scrub(r),preview,(preview->>'expires_at')::timestamptz) on conflict(preview_id) do nothing;
   update core.previews set record=private.audit_preview_record(op,org,(r->>'center_id')::uuid,r,preview||case when out_data ? 'affected' then jsonb_build_object('affected',out_data->'affected') else '{}' end) where id=(preview->>'id')::uuid and org_id=org and record is null;
  end if;
 end if;
end$function$;

do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.p06_worker_execute(text,jsonb,uuid[])'::regprocedure);
 a:='''import_preview_v1'',c.request,preview,(preview->>''expires_at'')::timestamptz);';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 import preview anchor';end if;
 execute replace(b,a,a||'update core.previews set record=private.audit_preview_record(''import_preview_v1'',org,c.center_id,c.request,preview) where id=pid;');
end
$patch$;

-- Stored values in the words a reader may see: current names, no money without
-- finance.read. The same rules as an audit record's changes.
create function private.audit_shown_changes(p_org uuid,p_changes jsonb,p_finance boolean) returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('field',split_part(x->>'field',':',1),'old_value',private.audit_shown_value(p_org,x->'old_value'),'new_value',private.audit_shown_value(p_org,x->'new_value'))
   ||case when x->>'field' like 'attendance\_result:%' then jsonb_build_object('label',(select p.display_name from core.people p where p.org_id=p_org and p.id=private.p07_person_root(p_org,split_part(x->>'field',':',2)::uuid))) else '{}' end order by n),'[]')
 from jsonb_array_elements(coalesce(nullif(p_changes,'null'),'[]')) with ordinality z(x,n)
 where p_finance or x->>'field' !~ '(minor|bps)$' and x->>'field' not in ('payment_method','currency')
$$;

create function private.audit_preview_shown(p_org uuid,p_record jsonb,p_finance boolean) returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('diff',case when k.v<>'[]' then jsonb_build_object('changes',k.v) end,'amount',case when p_finance then nullif(s.d->'amount','null') end,'effects',nullif(s.d->'effects','null'),'reason',nullif(s.d->'reason','null'),
  'blockers',nullif(s.d->'blockers','null'),'applied_operation_id',p_record->'applied_operation_id')
 from (select p_record->'details' d) s cross join lateral (select private.audit_shown_changes(p_org,s.d->'changes',p_finance) v) k
$$;

-- A settings reset keeps its own preview, which names the fields it resets.
create index frontend_settings_previews_scope on private.frontend_settings_previews(scope_key,expires_at);
create function private.audit_settings_previews(p_org uuid,p_center uuid,p_since timestamptz) returns table(id uuid,created_at timestamptz,state text,expires_at timestamptz,account_id uuid,scope text,record jsonb)
language sql stable security invoker set search_path='' as $$
 select p.id,p.expires_at-interval '15 minutes',case when p.applied then 'applied' else 'current' end,p.expires_at,p.actor_account_id,split_part(p.scope_key,':',1),
  jsonb_build_object('settings_sections',(select coalesce(jsonb_agg(distinct f->>'group' order by f->>'group'),'[]') from jsonb_array_elements(private.frontend_settings_fields()) f where f->>'scope'=split_part(p.scope_key,':',1) and p.fields?(f->>'key')),
   'details',jsonb_build_object('changes',(select coalesce(jsonb_agg(jsonb_build_object('field',k,'old_value',null,'new_value',null) order by k),'[]') from jsonb_array_elements_text(p.fields) k),'amount',null,'effects',null,'reason',null,'blockers','{"count":0,"codes":[]}'::jsonb),
   'applied_operation_id',case when p.applied then (select c.receipt_id from private.p06_contexts c where c.org_id=p_org and c.account_id=p.actor_account_id and c.operation='settings_reset_apply_v1' and c.request#>>'{preview,id}'=p.id::text limit 1) end)
 from private.frontend_settings_previews p where p.scope_key in ('center:'||p_org||':'||p_center,'organization:'||p_org) and p.expires_at>p_since
$$;

CREATE OR REPLACE FUNCTION private.tracking_directory(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid, p_auth uuid, p_session uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb;summary jsonb;stamp timestamptz:=statement_timestamp();bounds private.offset_page_cursor;descending boolean;manager boolean;starter boolean;shown text;
 recent timestamptz:=statement_timestamp()-interval '30 days';org_reader boolean;center_viewer boolean;staff_reader boolean;finance boolean;import_viewer boolean:=false;import_writer boolean;actions text[];pattern text;code_query text;starts timestamptz;ends timestamptz;
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;perform private.assert_center(p_org,p_center);
 starts:=(r#>>'{interval,starts_at}')::timestamptz;ends:=(r#>>'{interval,ends_at}')::timestamptz;
 if r?'interval' and starts>=ends then perform private.fail('VALIDATION_FAILED');end if;
 if r?'query_actions' then
  if r->>'query' is null or jsonb_typeof(r->'query_actions')<>'array' then perform private.fail('VALIDATION_FAILED');end if;
  select array_agg(x) into actions from jsonb_array_elements_text(r->'query_actions') x;
 end if;
 pattern:='%'||(r->>'query')||'%';
 -- The short code a row is shown with is the end of its id.
 code_query:=lower(regexp_replace(btrim(r->>'query'),'^(#|op-)','','i'));
 if code_query !~ '^[0-9a-f]{4,32}$' then code_query:=null;end if;
 descending:=private.audit_page_sort(r->'page')='created_at_desc';
 manager:=private.is_manager(p_org,p_actor,p_center);
 org_reader:=private.is_org_reader(p_org,p_actor);
 -- Managers of the center and organization readers see every row of the center,
 -- staff with report.read the rows their grants cover, everyone else their own.
 center_viewer:=manager or org_reader;
 staff_reader:=not center_viewer and private.p06_granted(p_org,p_actor,p_center,'report.read');
 finance:=center_viewer or private.p06_granted(p_org,p_actor,p_center,'finance.read');
 if staff_reader then import_viewer:=private.tracking_import_viewer(p_org,p_center,p_actor,false);end if;
 import_writer:=private.tracking_import_viewer(p_org,p_center,p_actor,true);
 starter:=private.current_plan_name(p_org) is not distinct from 'starter';
 -- The summary counts the whole directory unless the caller asks only for its own kind.
 shown:=case when r->>'summary_scope'='kind' then coalesce(r->>'kind','all') else 'all' end;
 bounds:=private.offset_page_bounds((r->'page')-'sort',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,
  'request',case when descending then r-'page'-'request_id'||jsonb_build_object('sort','created_at_desc') else r-'page'-'request_id' end)::text,'sha256'),'hex'));
 with receipts as materialized (
  select q.id,q.created_at,q.state,q.result_expires_at,q.business_reference,c.operation,c.request,c.subject,c.account_id,
   a.id event_id,a.actor_person_id
  from private.p06_contexts c join core.operation_receipts q on q.id=c.receipt_id and q.org_id=c.org_id
  left join lateral (select e.id,e.actor_person_id from core.audit_events e where e.org_id=c.org_id and e.operation_id=c.receipt_id order by e.id limit 1) a on true
  where shown in ('all','operation') and c.org_id=p_org and (center_viewer or staff_reader or c.account_id=p_account)
   and private.audit_operation_visibility(c.operation) is distinct from 'hidden'
   and (not r?'interval' or q.created_at>=starts and q.created_at<ends)
 ), events as materialized (
  select x.* from private.audit_visible_events(p_org,p_center,p_actor,(select array_agg(q.event_id) from receipts q where q.event_id is not null)) x
 ), previews as materialized (
  -- The short-lived request copy is erased after expiry; the preview's record stays
  -- listed as long as a receipt does. Without that copy only its own viewers read it.
  select p.id,p.created_at,p.state,(p.record->>'expires_at')::timestamptz expires_at,p.record->>'operation' operation,c.request,p.actor_account_id account_id,
   p.record->>'subject_table' subject_table,(p.record->>'subject_id')::uuid subject_id,'center'::text scope,p.record
  from core.previews p left join private.p06_previews c on c.org_id=p.org_id and c.preview_id=p.id
  where shown in ('all','preview') and p.org_id=p_org and p.record is not null and p.record->>'center_id'=p_center::text and p.created_at>recent
   and (center_viewer or staff_reader or p.actor_account_id=p_account) and private.audit_operation_visibility(p.record->>'operation') is distinct from 'hidden'
   and (not r?'interval' or p.created_at>=starts and p.created_at<ends)
  union all
  select p.id,p.created_at,p.state,c.expires_at,c.operation,c.request,c.account_id,s.subject_table,s.subject_id,'center',null::jsonb
  from private.p06_previews c join core.previews p on p.org_id=c.org_id and p.id=c.preview_id and p.record is null
  left join lateral private.audit_attempt_subject(c.operation,c.request) s on true
  where shown in ('all','preview') and c.org_id=p_org and c.request->>'center_id'=p_center::text and (center_viewer or staff_reader or c.account_id=p_account)
   and private.audit_operation_visibility(c.operation) is distinct from 'hidden'
   and (not r?'interval' or p.created_at>=starts and p.created_at<ends)
  union all
  select x.id,x.created_at,x.state,x.expires_at,'settings_reset_preview_v1',null,x.account_id,case when x.scope='center' then 'centers' else 'organizations' end,case when x.scope='center' then p_center else p_org end,x.scope,x.record
  from private.audit_settings_previews(p_org,p_center,recent) x
  where shown in ('all','preview') and (x.scope='center' and center_viewer or x.scope='organization' and org_reader)
   and (not r?'interval' or x.created_at>=starts and x.created_at<ends)
 ), preview_scopes as materialized (
  select s.subject_table,s.subject_id,x.relation,x.gate from (select distinct p.subject_table,p.subject_id from previews p where p.subject_id is not null) s
  cross join lateral private.audit_subject_scope(p_org,p_center,s.subject_table,s.subject_id) x
 ), base as materialized (
  -- granted rows follow from the viewer's own scope; the rest are the caller's own
  -- records and still pass the original command's live authorization.
  select 'operation'::text kind,q.id,q.operation,q.request,q.account_id=p_account own,v.event_id is not null granted,
   coalesce(v.subject_table,q.subject) subject_table,coalesce(v.subject_id,q.business_reference) subject_id,coalesce(v.scope,'center') scope,coalesce(v.deleted,false) deleted,v.settings_sections,
   q.event_id audit_event_id,q.account_id,coalesce(q.actor_person_id,private.tracking_actor_person(p_org,q.account_id)) person_id
  from receipts q left join events v on v.event_id=q.event_id
  where v.event_id is not null or q.account_id=p_account and q.request->>'center_id'=p_center::text
  union all
  select 'preview',p.id,p.operation,p.request,p.account_id=p_account,case when p.operation='settings_reset_preview_v1' then true
    else center_viewer or staff_reader and private.audit_scope_readable(s.relation,s.gate,false,false,finance,import_viewer) and (finance or p.operation not like 'sale\_%') end,
   p.subject_table,p.subject_id,p.scope,false,p.record->'settings_sections',null,p.account_id,private.tracking_actor_person(p_org,p.account_id)
  from previews p left join preview_scopes s on s.subject_table=p.subject_table and s.subject_id=p.subject_id
  union all
  select 'job',q.id,c.operation,null,c.account_id=p_account,center_viewer or staff_reader and import_viewer and c.operation='import_rows_process_v1',
   case when c.operation='report_build_v1' then 'report_jobs' else 'import_jobs' end,q.id,'center',false,null,null,c.account_id,coalesce(c.person_id,private.tracking_actor_person(p_org,c.account_id))
  from private.p06_jobs c join core.outbox_jobs q on q.org_id=c.org_id and q.id=c.job_id
  where shown in ('all','job') and c.org_id=p_org and c.center_id=p_center and (center_viewer or staff_reader or c.account_id=p_account)
   and (not r?'interval' or q.created_at>=starts and q.created_at<ends)
 ), named as materialized (
  -- A search reads the shown names; other pages name only the rows they return.
  select b.* from base b where (b.granted or b.own) and case when r->>'query' is null then true else
   b.operation ilike pattern or b.operation=any(actions) or b.id::text=r->>'query' or b.subject_id::text=r->>'query'
   or code_query is not null and replace(b.id::text,'-','') like '%'||code_query
   or exists(select 1 from core.people p where p.org_id=p_org and p.id=private.p07_person_root(p_org,b.person_id) and p.display_name ilike pattern)
   or exists(select 1 from private.audit_subject_label(p_org,b.subject_table,b.subject_id) l left join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,l.person_id)
    where l.title ilike pattern or p.display_name ilike pattern) end
 ), candidates as materialized (
  select b.kind,b.id,b.operation,b.request,private.tracking_authorization_scope(b.operation,b.request,manager,starter) scope from named b where not b.granted and b.kind in ('operation','preview') and b.request is not null
 ), scopes as materialized (
  select distinct on (operation,scope) operation,scope,request from candidates order by operation,scope,id
 ), decisions as materialized (
  select operation,scope,private.tracking_original_allowed(operation,request,p_auth,p_session,ids) allowed from scopes
 ), authorized as materialized (
  select b.* from named b where b.granted
  union all
  select b.* from named b join candidates c on c.kind=b.kind and c.id=b.id join decisions d on d.operation=c.operation and d.scope=c.scope and d.allowed
  union all
  select b.* from named b where not b.granted and b.kind='job' and private.import_discovery_job_allowed(jsonb_build_object('job_id',b.id),p_org,p_center,p_actor,p_account)
 ), entries as (
  select q.id,q.created_at,'operation'::text kind,q.operation,
   case when q.result_expires_at<=stamp then 'result_expired' else q.state end state,q.state native_state,
   q.result_expires_at expires_at,null::bigint progress_count,null::bigint total_count,null::text safe_error_code,
   null::timestamptz next_attempt_at,case when q.business_reference is not null and q.result_expires_at>stamp then jsonb_build_object('type',q.subject,'id',q.business_reference) end result_reference,
   null::private.p06_jobs job,'{}'::jsonb details
  from receipts q where q.id in (select a.id from authorized a where a.kind='operation')
  union all
  select p.id,p.created_at,'preview',p.operation,case when p.state='current' and p.expires_at<=stamp then 'expired' else p.state end,p.state,
   p.expires_at,null,null,null,null,null,null,
   case when p.operation='import_preview_v1' then coalesce((select jsonb_build_object('import_source',s||jsonb_build_object('rerun_available',import_writer and p.account_id=p_account and (s->>'rerun_available')::boolean))
    from private.tracking_import_source(p_org,p_center,p.account_id,p.request) s),'{}') else '{}' end
  from previews p where p.id in (select a.id from authorized a where a.kind='preview')
  union all
  select q.id,q.created_at,'job',c.operation,q.state,q.state,null,c.progress_count,c.total_count,c.safe_error_code,
   case when q.state in ('pending','retry_wait') then q.next_attempt_at end,c.result_reference,c,
   jsonb_build_object('attempts',q.attempts,'max_attempts',3)
   ||case when c.failure_reason is not null then jsonb_build_object('failure_reason',c.failure_reason) else '{}' end
   ||case when c.operation='import_rows_process_v1' then coalesce((select jsonb_build_object('import_source',s||jsonb_build_object('rerun_available',import_writer and c.account_id=p_account and (s->>'rerun_available')::boolean))
     ||case when s->>'file_name' is not null then jsonb_build_object('file_name',s->'file_name') else '{}' end from private.tracking_import_source(p_org,p_center,c.account_id,c.request) s),'{}') else '{}' end
  from private.p06_jobs c join core.outbox_jobs q on q.org_id=c.org_id and q.id=c.job_id
  where c.org_id=p_org and c.job_id in (select a.id from authorized a where a.kind='job')
  union all
  -- Automation runs of this center, as its managers see them on the automation page.
  select x.id,x.created_at,'automation_run','automation_run_v1',x.item->>'state',x.item->>'state',null,
   ((x.item->>'succeeded_count')::bigint+(x.item->>'failed_count')::bigint+(x.item->>'cancelled_count')::bigint),(x.item->>'job_count')::bigint,null,null,
   jsonb_build_object('type','automations','id',x.item->'automation_id'),null,jsonb_build_object('automation_run',x.item)
  from (select g.id,g.created_at,private.automation_run_view(g) item from private.automation_job_runs g
   where shown in ('all','automation_run') and center_viewer and g.org_id=p_org and g.center_id=p_center and private.center_accessible(p_org,g.center_id) and g.created_at<=stamp
    and (not r?'interval' or g.created_at>=starts and g.created_at<ends)
   offset 0) x -- keeps the run view evaluated once per run
  where (x.item->>'job_count')::int>0 and (r->>'query' is null or 'automation_run_v1' ilike pattern or 'automation_run_v1'=any(actions) or x.id::text=r->>'query'
   or code_query is not null and replace(x.id::text,'-','') like '%'||code_query or x.item->>'automation_name' ilike pattern or x.item->>'initiator_display_name' ilike pattern)
 ), visible as materialized (
  -- A card counts and lists the same rows.
  select z.*,array_remove(array[
   case when z.kind='preview' and z.state='current' or z.kind='job' and (z.extra#>>'{import_result,outcome}' in ('partial','not_applied') or z.extra->>'retry_mode'='report_export' or z.operation='import_rows_process_v1' and z.state='failed')
    or z.kind='automation_run' and z.state in ('failed','partial') then 'attention' end,
   case when z.kind='job' and z.state in ('pending','running') or z.kind='automation_run' and z.state='in_progress' then 'running' end,
   case when z.kind='job' and z.state='retry_wait' then 'retry' end,
   case when z.kind in ('operation','job','automation_run') and z.native_state='succeeded' or z.kind='preview' and z.native_state='applied' then 'completed' end],null) cards
  from (select e.*,case when e.kind='job' then private.tracking_job_result(e.job,e.state,p_actor) else '{}'::jsonb end extra from entries e) z
 ), listed as materialized (
  select v.created_at,v.id,v.kind,item,v.extra||v.details extra,v.native_state,v.state shown_state,v.result_reference shown_reference,
   row_number() over(order by case when descending then v.created_at end desc,case when descending then v.id end desc,case when descending then v.kind end desc,v.created_at,v.id,v.kind) position
  from visible v cross join lateral (select v.kind,v.id,v.created_at,v.operation,v.state,v.expires_at,v.progress_count,v.total_count,v.safe_error_code,v.next_attempt_at,v.result_reference) item
  where (coalesce(r->>'kind','all')='all' or v.kind=r->>'kind') and (r->>'state' is null or v.state=r->>'state') and (r->>'card' is null or r->>'card'=any(v.cards))
 ), selected as materialized (
  select * from listed x order by x.position limit bounds.page_limit offset bounds.page_offset
 ), described as (
  select x.position,to_jsonb(x.item)||x.extra||jsonb_build_object('recorded_state',x.native_state,'own',coalesce(b.own,false),'audit_event_id',b.audit_event_id,'scope',coalesce(b.scope,'center'),
    'subject',case when x.kind='automation_run' then x.shown_reference when f.subject_id is not null then jsonb_build_object('type',f.subject_table,'id',f.subject_id) end,
    'subject_title',case when x.kind='automation_run' then x.extra#>>'{automation_run,automation_name}' else l.title end,'subject_person_display',sp.display_name,'subject_deleted',coalesce(b.deleted,false),
    'subject_context',case when x.kind<>'automation_run' then private.audit_subject_context(p_org,b.subject_table,b.subject_id) end,
    'actor_display',case when x.kind='automation_run' then x.extra#>>'{automation_run,initiator_display_name}' else ap.display_name end,
    'actor_state',case when x.kind='automation_run' then case when x.extra#>>'{automation_run,initiator_person_id}' is null then 'system' else 'active' end else private.audit_actor_state(b.account_id,b.person_id) end,
    -- Reading another person's work never allows running it.
    'can_apply',x.kind='preview' and b.own and x.shown_state='current' and b.request is not null and (not b.granted or private.tracking_original_allowed(b.operation,b.request,p_auth,p_session,ids)),
    'can_retry',case when x.kind='job' then b.own and (x.extra->>'retry_mode'='report_export' or x.shown_state='failed' and coalesce((x.extra#>>'{import_source,rerun_available}')::boolean,false))
     when x.kind='automation_run' then manager and (x.extra#>>'{automation_run,retry_available_count}')::int>0 else false end)||jsonb_build_object('settings_sections',b.settings_sections)||coalesce(audited.details,previewed.details,'{"diff":null,"amount":null,"effects":null,"reason":null}') item
  from selected x left join authorized b on b.kind=x.kind and b.id=x.id
  -- Offers and settlement requests keep the published subject their audit record names.
  left join lateral (select b.subject_table,b.subject_id where b.subject_table not in ('settlement_requests','instructor_offers')
   union all select e.subject_table,e.subject_id from core.audit_events e where b.subject_table in ('settlement_requests','instructor_offers') and e.org_id=p_org and e.id=b.audit_event_id) f on true
  left join lateral private.audit_subject_label(p_org,b.subject_table,b.subject_id) l on b.subject_id is not null
  left join lateral (select private.audit_event_details(p_org,e.id,case when k.v is not null then jsonb_build_object('changes',k.v) end,finance)||jsonb_build_object('reason',coalesce(e.reason,e.diff#>>'{request,reason}')) details
   from core.audit_events e cross join lateral (select private.audit_detail_changes(p_org,e.action,e.subject_table,e.subject_id,e.diff) v) k where e.org_id=p_org and e.id=b.audit_event_id) audited on true
  left join lateral (select private.audit_preview_shown(p_org,p.record,finance) details from previews p where x.kind='preview' and p.id=x.id) previewed on true
  left join core.people sp on sp.org_id=p_org and sp.id=private.p07_person_root(p_org,l.person_id)
  left join core.people ap on ap.org_id=p_org and ap.id=private.p07_person_root(p_org,b.person_id)
 ), size as (select count(*) n from listed)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(x.item order by x.position),'[]') from described x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)||pg_catalog.jsonb_send(x.extra)),''::bytea order by x.position),''::bytea)),'hex') from listed x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item)||x.extra order by x.position),'[]')::text) from listed x) end,stamp)||jsonb_build_object('total_count',size.n),
 (select jsonb_build_object('total',count(*),'previews',count(*) filter(where kind='preview'),'operations',count(*) filter(where kind='operation'),'jobs',count(*) filter(where kind='job'),
  'attention',count(*) filter(where kind='preview' and state='current'),'running',count(*) filter(where kind='job' and state in ('pending','running')),
  'retry',count(*) filter(where kind='job' and state='retry_wait'),'completed',count(*) filter(where kind in ('operation','job') and native_state='succeeded' or kind='preview' and native_state='applied'),
  'automation_runs',count(*) filter(where kind='automation_run'),
  'cards',jsonb_build_object('attention',count(*) filter(where 'attention'=any(cards)),'running',count(*) filter(where 'running'=any(cards)),'retry',count(*) filter(where 'retry'=any(cards)),'completed',count(*) filter(where 'completed'=any(cards))),
  'needs_attention',jsonb_build_object(
   'total',count(*) filter(where kind='preview' and state='current' or kind='job' and (extra#>>'{import_result,outcome}' in ('partial','not_applied') or extra->>'retry_mode'='report_export')
    or kind='automation_run' and state in ('failed','partial')),
   'previews',count(*) filter(where kind='preview' and state='current'),
   'partial_imports',count(*) filter(where kind='job' and extra#>>'{import_result,outcome}' in ('partial','not_applied')),
   'report_retries',count(*) filter(where kind='job' and extra->>'retry_mode'='report_export'),
   'automation_runs',count(*) filter(where kind='automation_run' and state in ('failed','partial')))) from visible)
 into data,summary from size;
 return data||jsonb_build_object('summary',summary);
end
$function$;

-- A run says which action it took and why its people were not reached.
do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.automation_run_view(private.automation_job_runs)'::regprocedure);
 a:='''email_accepted_count'',s.accepted,';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 run view anchor';end if;
 -- An automation edited after the run no longer proves which action ran; its results do.
 b:=replace(b,a,'''action_kind'',case when a.version=r.automation_version then a.action->>''kind'' else s.action_kind end,''failure_reasons'',s.reasons,'||a);
 a:='count(*) filter (where (z.i->>''retry_available'')::boolean) retry,';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 run count anchor';end if;
 b:=replace(b,a,a||'
   min(case z.i#>>''{result_reference,type}'' when ''crm_activities'' then ''create_followup'' when ''notifications'' then ''send_reminder'' end) action_kind,
   (select coalesce(jsonb_agg(jsonb_build_object(''code'',nullif(f.code,''''),''count'',f.n) order by f.n desc,f.code),''[]'') from (select g.code,count(*) n from unnest(array_agg(coalesce(z.i->>''safe_error_code'','''')) filter (where z.i->>''state'' in (''failed'',''cancelled''))) g(code) group by g.code) f) reasons,');
 execute b;
end
$patch$;

create function private.audit_changes_text(p_changes jsonb) returns text language sql immutable security invoker set search_path='' as $$
 select string_agg((x->>'field')||coalesce(' ('||(x->>'label')||')','')||case when nullif(x->'old_value','null') is null and nullif(x->'new_value','null') is null then '' else ': '||coalesce(x->>'old_value','')||' → '||coalesce(x->>'new_value','') end,'; ' order by n)
 from jsonb_array_elements(coalesce(nullif(p_changes,'null'),'[]')) with ordinality z(x,n)
$$;

create or replace function private.audit_center_csv(items jsonb,p_org uuid,p_center uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare csv text;byte_limit bigint;
begin
 select max_export_bytes into byte_limit from private.p06_configuration where org_id=p_org;
 if not found then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 -- New columns follow the published ones. Device and location are never written.
 select 'id,created_at,module,action,actor_display,subject_type,subject_id,subject_title,result,operation_state,subject_person_display,reason,record_code,changes,error_code'||E'\r\n'||
  coalesce(string_agg(concat_ws(',',
   private.p06_csv_cell(x->>'id'),private.p06_csv_cell(x->>'created_at'),private.p06_csv_cell(x->>'module'),
   private.p06_csv_cell(x->>'action'),private.p06_csv_cell(x->>'actor_display'),
   private.p06_csv_cell(x#>>'{subject,type}'),private.p06_csv_cell(x#>>'{subject,id}'),
   private.p06_csv_cell(x->>'subject_title'),private.p06_csv_cell(x->>'result'),
   private.p06_csv_cell(x->>'operation_state'),private.p06_csv_cell(x->>'subject_person_display'),private.p06_csv_cell(x->>'reason'),
   private.p06_csv_cell(x->>'record_code'),private.p06_csv_cell(private.audit_changes_text(x#>'{diff,changes}')),private.p06_csv_cell(x->>'error_code')),E'\r\n' order by n)||E'\r\n','') into csv
 from jsonb_array_elements(items) with ordinality visible(x,n);
 if octet_length(csv)>byte_limit then perform private.fail_plan_limit('max_export_bytes',octet_length(csv),byte_limit);end if;
 return jsonb_build_object('filename','audit-'||p_center||'.csv','mime','text/csv','csv',csv,
  'row_count',jsonb_array_length(items),'as_of',statement_timestamp());
end$$;

do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 a:='when r->''export_csv''=''true''::jsonb then array[''recorded''] when r->>''outcome''=''all''';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 export outcome anchor';end if;
 b:=replace(b,a,'when r->>''outcome''=''all''');
 a:='to_jsonb(x.item)-''subject_person_display''-''actor_session''-''record_code''-''settings_sections''-''error_code''-''failure_reason''-''request_fields'' order by';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 export row anchor';end if;
 b:=replace(b,a,'to_jsonb(x.item)-''actor_session''||case when (to_jsonb(x.item)->>''result'')=''recorded'' then jsonb_build_object(''diff'',private.audit_event_details(p_org,x.id,to_jsonb(x.item)->''diff'',finance)->''diff'') else ''{}'' end order by');
 execute b;
end
$patch$;

-- Taking the audit log out of the system is itself an audited act. The export
-- reads first, so a file never lists its own record.
-- Reception answers a member who asks whether the negative limit is set, so staff
-- with report.read read that decision. Members and instructors still do not.
do $patch$
declare b text;a text:='''negative_limit_overrides'',''merge_approvals'',''report_jobs''';
begin
 b:=pg_get_functiondef('private.audit_subject_scope(uuid,uuid,text,uuid)'::regprocedure);
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 negative limit anchor';end if;
 execute replace(b,a,'''merge_approvals'',''report_jobs''');
end
$patch$;

-- An export's record is part of the organization's own history and does not stop its erasure.
do $patch$
declare b text;a text:='when ''availability_save_v1'' then ''availability_rules''';
begin
 b:=pg_get_functiondef('private.organization_directory_operation_subject(text)'::regprocedure);
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 directory subject anchor';end if;
 execute replace(b,a,'when ''audit_center_export_v1'' then ''centers'' '||a);
end
$patch$;

create function private.audit_export_record(r jsonb,p_org uuid,p_center uuid,p_person uuid,p_account uuid,p_operation uuid,p_event uuid,p_rows int) returns void
language plpgsql security invoker set search_path='' as $$
begin
 insert into core.operation_receipts(id,org_id,actor_account_id,actor_fingerprint,operation,key_hash,payload_hash,state,result_expires_at,business_reference)
 values(p_operation,p_org,p_account,p_account::text,'audit_center_export_v1',encode(extensions.digest(p_operation::text,'sha256'),'hex'),encode(extensions.digest((r-'request_id')::text,'sha256'),'hex'),'succeeded',now()+interval '30 days',p_center);
 insert into private.p06_contexts values(p_operation,p_org,p_account,'audit_center_export_v1',private.p06_scrub(r),'centers');
 insert into core.audit_events(id,org_id,actor_account_id,actor_person_id,action,subject_table,subject_id,operation_id,diff,created_at)
 values(p_event,p_org,p_account,p_person,'audit_center_export_v1','centers',p_center,p_operation,jsonb_build_object('facts',jsonb_build_object('effects',jsonb_build_object('rows_exported',p_rows),
  'changes',private.audit_state_diff(null,jsonb_build_object('period_starts_at',r#>'{interval,starts_at}','period_ends_at',r#>'{interval,ends_at}')))),now());
end$$;

do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 a:='out:=private.audit_discovery(r||''{"export_csv":true}''::jsonb,org,center,person,actor.id);';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 export command anchor';end if;
 execute replace(b,a,a||chr(10)||'  perform private.audit_export_record(r,org,center,person,actor.id,operation_id,private.new_id(p_ids,4),(out->>''row_count'')::int);');
end
$patch$;

do $grants$
declare f regprocedure;
begin
 foreach f in array array['private.audit_known_state(jsonb,jsonb)','private.audit_new_value(text,jsonb)','private.audit_kept_values(jsonb,text[])','private.audit_preview_details(text,uuid,uuid,jsonb,jsonb)','private.audit_preview_record(text,uuid,uuid,jsonb,jsonb)',
  'private.audit_shown_changes(uuid,jsonb,boolean)','private.audit_preview_shown(uuid,jsonb,boolean)','private.audit_settings_previews(uuid,uuid,timestamptz)','private.audit_changes_text(jsonb)','private.audit_center_csv(jsonb,uuid,uuid)','private.audit_export_record(jsonb,uuid,uuid,uuid,uuid,uuid,uuid,int)']::regprocedure[] loop
  execute format('revoke all on function %s from public,anon,authenticated',f);
  execute format('grant execute on function %s to service_role',f);
 end loop;
end
$grants$;
commit;
