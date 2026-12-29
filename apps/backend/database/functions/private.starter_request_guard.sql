CREATE OR REPLACE FUNCTION private.starter_request_guard(op text, r jsonb, org uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare ses uuid;cls uuid;target uuid;item jsonb;sc jsonb;prefix text;ent jsonb;rec record;effective_op text:=op;
begin
 if private.current_plan_name(org) is distinct from 'starter' then return;end if;
 if op='management_state_get_v1' then effective_op:=r->>'operation';end if;
 if effective_op in ('leads_list_v1','lead_save_v1','crm_activity_save_v1') then
  perform private.starter_basic_crm_request(effective_op,r,org);return;
 end if;
 if exists(select 1 from private.runtime_operations x where x.name=effective_op and x.features && array['F05','F12','F17','F18','F20','F21','F22','F23','F24','F27','F29'] and effective_op<>'public_application_review_v1') or effective_op like 'event\_%' escape '\' or effective_op like 'lead\_%' escape '\' or effective_op like 'trial\_%' escape '\' then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 if private.starter_scope_required(org) and (r?'operation_key' or r?'session_id' or r?'class_id') and op not in ('subscription_get_v1','subscription_upgrade_quote_v1','subscription_downgrade_request_v1','subscription_change_cancel_v1','subscription_renewal_set_v1','saas_payment_submit_v1','saas_payment_verify_v1','role_revoke_v1','student_deactivate_v1') and not (op='discipline_save_v1' and r->>'state'='inactive') then perform private.fail_plan_limit('retained_resources');end if;
 if r?'change' then perform private.starter_request_guard(op,r->'change',org);end if;
 if r?'preview' then
  select payload into item from private.preview_payloads p join core.previews v on v.id=p.preview_id where v.org_id=org and p.preview_id=(r#>>'{preview,id}')::uuid;
  if item?'request' then item:=item->'request';end if;
  if item is not null then perform private.starter_request_guard(op,item,org);end if;
 end if;
 if r->>'center_id' is not null then perform private.assert_center(org,(r->>'center_id')::uuid);end if;
 perform private.starter_assert_selected(org,'discipline',(r->>'discipline_id')::uuid);
 perform private.starter_assert_selected(org,'room',(r->>'room_id')::uuid);
 if r#>>'{resource,kind}'='room' then perform private.starter_assert_selected(org,'room',(r#>>'{resource,id}')::uuid);
 elsif r#>>'{resource,kind}'='person' then
  target:=(r#>>'{resource,id}')::uuid;
  if coalesce(private.starter_selected(org,'student',target),false) and exists(select 1 from private.person_center_relationships where org_id=org and person_id=target and kind='student' and state='active') then perform private.starter_assert_selected(org,'student',target);
  else perform private.starter_assert_selected(org,'instructor',target);end if;
 end if;
 if op in ('class_assignment_set_v1','session_assignment_set_v1') then
  if r->>'duty'<>'instructor' or r->>'agreement_id' is not null then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
  perform private.starter_assert_selected(org,'instructor',(r->>'person_id')::uuid);
  if not private.starter_instructor_active(org,(r->>'center_id')::uuid,(r->>'person_id')::uuid) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 end if;
 if op='role_assign_v1' and r->>'role' in ('staff','instructor','assistant') then
  if r->>'role'<>'instructor' then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
  -- Slot mutation occurs only in the role trigger after normal authorization.
  perform private.assert_starter_instructor_slot(org,(r->>'person_id')::uuid);
 end if;
 if r->>'event_id' is not null then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 for rec in select c.person_id,c.center_id from core.cash_movements c where c.org_id=org and c.id=(r->>'cash_movement_id')::uuid loop perform private.assert_center(org,rec.center_id);perform private.starter_assert_selected(org,'student',rec.person_id);end loop;
 for item in select value from jsonb_array_elements(coalesce(r->'keep_reservation_ids','[]'::jsonb)||coalesce(r->'cancel_reservation_ids','[]'::jsonb)) loop perform private.starter_request_guard('reservation_cancel_v1',jsonb_build_object('reservation_id',item),org);end loop;
 if r?'context' then perform private.starter_reference_guard(org,r#>>'{context,subject,type}',(r#>>'{context,subject,id}')::uuid);perform private.starter_reference_guard(org,'product_versions',(r#>>'{context,product_version_id}')::uuid);end if;
 for item in select value from jsonb_array_elements(coalesce(r->'requirements','[]'::jsonb)) loop
  for ent in select value from jsonb_array_elements(coalesce(item#>'{scope,center_ids}','[]'::jsonb)) loop perform private.starter_reference_guard(org,'centers',trim(both '"' from ent::text)::uuid);end loop;
  for ent in select value from jsonb_array_elements(coalesce(item#>'{scope,session_ids}','[]'::jsonb)) loop perform private.starter_reference_guard(org,'sessions',trim(both '"' from ent::text)::uuid);end loop;
  for ent in select value from jsonb_array_elements(coalesce(item#>'{scope,product_version_ids}','[]'::jsonb)) loop perform private.starter_reference_guard(org,'product_versions',trim(both '"' from ent::text)::uuid);end loop;
  if jsonb_array_length(coalesce(item#>'{scope,event_ids}','[]'::jsonb))>0 then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 end loop;
 if r->>'debt_id' is not null then
  select person_id into target from core.debts where org_id=org and id=(r->>'debt_id')::uuid;
  perform private.starter_assert_selected(org,'student',target);
 end if;
 for rec in select z.* from core.sales z where z.org_id=org and z.id in ((r->>'sale_id')::uuid,(r->>'previous_sale_id')::uuid) loop
  perform private.assert_center(org,rec.center_id);perform private.starter_assert_selected(org,'student',rec.person_id);
 end loop;
 for rec in select q.* from core.lesson_requests q where q.org_id=org and (q.id=(r->>'lesson_request_id')::uuid or q.id in(select a.request_id from core.request_alternatives a where a.org_id=org and a.id=(r->>'alternative_id')::uuid)) loop
  perform private.assert_center(org,rec.center_id);perform private.starter_assert_selected(org,'student',rec.person_id);perform private.starter_assert_selected(org,'discipline',rec.discipline_id);perform private.starter_assert_selected(org,'instructor',rec.preferred_instructor_id);
 end loop;
 if r->>'alternative_id' is not null then select instructor_id into target from core.request_alternatives where org_id=org and id=(r->>'alternative_id')::uuid;perform private.starter_assert_selected(org,'instructor',target);end if;
 perform private.starter_assert_selected(org,'instructor',(r->>'preferred_instructor_id')::uuid);
 for item in select value from jsonb_array_elements(coalesce(r->'alternatives','[]')) loop perform private.starter_assert_selected(org,'instructor',(item->>'instructor_id')::uuid);end loop;
 if r->>'application_id' is not null then
  select to_jsonb(p) into item from core.public_applications a join core.publications p on p.org_id=a.org_id and p.id=a.publication_id where a.org_id=org and a.id=(r->>'application_id')::uuid;
  if item is null then perform private.fail('NOT_FOUND');end if;
  if item->>'event_id' is not null or item->>'session_id' is null or not private.starter_session_allowed(org,(item->>'session_id')::uuid) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 end if;
 if r->>'session_id' is not null then ses:=(r->>'session_id')::uuid;
 elsif r->>'replaces_id' is not null then ses:=(r->>'replaces_id')::uuid;
 elsif r->>'reservation_id' is not null then select session_id,person_id into ses,target from core.reservations where org_id=org and id=(r->>'reservation_id')::uuid;perform private.starter_assert_selected(org,'student',target);end if;
 if ses is not null and not exists(select 1 from core.sessions where org_id=org and id=ses) then perform private.fail('NOT_FOUND');end if;
 if ses is not null and not private.starter_session_allowed(org,ses,op not in ('session_get_v1','attendance_get_v1','attendance_history_v1','replacement_session_create_v1','session_assignment_set_v1','reservation_list_v1','reservation_cancel_v1','session_cancel_preview_v1','session_cancel_apply_v1')) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 if ses is not null and op in ('attendance_close_v1','session_cancel_preview_v1','session_cancel_apply_v1','replacement_session_create_v1') and exists(select 1 from core.reservations q where q.org_id=org and q.session_id=ses and q.state='active' and not coalesce(private.starter_selected(org,'student',q.person_id),false)) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 for rec in select q.person_id from core.reservations q join jsonb_array_elements(coalesce(r->'corrections','[]'::jsonb)) x on q.id=(x->>'reservation_id')::uuid where q.org_id=org loop perform private.starter_assert_selected(org,'student',rec.person_id);end loop;
 cls:=(r->>'class_id')::uuid;
 if cls is not null then select discipline_id into target from core.classes where org_id=org and id=cls;perform private.starter_assert_selected(org,'discipline',target);end if;
 if op not in ('class_assignment_set_v1','session_assignment_set_v1','role_assign_v1') and r->>'person_id' is not null and exists(select 1 from private.person_center_relationships where org_id=org and person_id=(r->>'person_id')::uuid and kind='student' and state='active') then perform private.starter_assert_selected(org,'student',(r->>'person_id')::uuid);end if;
 for target in select x from unnest(array[(r->>'product_version_id')::uuid,(r->>'new_product_version_id')::uuid]) x where x is not null loop
  if not exists(select 1 from core.product_versions where org_id=org and id=target) then perform private.fail('NOT_FOUND');end if;
  if not private.starter_product_allowed(org,target) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 end loop;
 if op='product_state_set_v1' then
  select v.id into target from core.product_versions v where v.org_id=org and v.product_id=(r->>'product_id')::uuid order by v.effective_at desc,v.created_at desc,v.id desc limit 1;
  if target is null or not private.starter_product_allowed(org,target) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 end if;
 if op='product_publish_v1' and r ? 'terms' then
  if jsonb_array_length(r#>'{terms,scopes}')<>1 then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
  item:=r#>'{terms,scopes,0}';target:=(item->>'discipline_id')::uuid;
  if item->>'scope_kind'<>'center_discipline' or target is null or item->>'event_id' is not null or item->'usage_targets'<>'["lesson"]'::jsonb or (item->>'center_id')::uuid is distinct from (r->>'center_id')::uuid then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
  perform private.starter_assert_selected(org,'discipline',target);
  select name into prefix from core.disciplines where org_id=org and id=target and state='active';
  if prefix is null or left(r#>>'{terms,name}',length(prefix))<>prefix then perform private.fail('VALIDATION_FAILED');end if;
  -- A valid new publication may repair the current label; prior versions stay immutable.
 end if;
end$function$;
