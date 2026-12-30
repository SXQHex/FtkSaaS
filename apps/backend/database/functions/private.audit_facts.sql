CREATE OR REPLACE FUNCTION private.audit_facts(op text, p_org uuid, p_center uuid, p_before jsonb, p_table text, p_id uuid, p_diff jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare source jsonb:=p_before->'request';named record;old_row jsonb;new_row jsonb;side jsonb;changes jsonb;extra jsonb:='[]';effects jsonb:='{}';older uuid;n bigint;k text;
begin
 if p_before is null then return null;end if;
 select * into named from private.audit_named_subject(op,p_table,p_id,p_diff);
 new_row:=private.audit_row_state(p_org,named.subject_table,named.subject_id);
 if p_before->>'table'=named.subject_table then old_row:=nullif(p_before->'row','null');end if;
 if p_table='product_drafts' then old_row:=null;new_row:=null;end if;
 -- A new version of a rule, package or agreement is compared with the one it follows.
 case named.subject_table
 when 'policy_versions' then select x.previous_id into older from core.policy_versions x where x.org_id=p_org and x.id=named.subject_id;
 when 'instructor_agreements' then select x.supersedes_id into older from core.instructor_agreements x where x.org_id=p_org and x.id=named.subject_id;
 when 'product_versions' then select x.id into older from core.product_versions c join core.product_versions x on x.org_id=c.org_id and x.product_id=c.product_id and (x.created_at,x.id)<(c.created_at,c.id)
   where c.org_id=p_org and c.id=named.subject_id order by x.created_at desc,x.id desc limit 1;
 else null;end case;
 if older is not null then old_row:=private.audit_row_state(p_org,named.subject_table,older);end if;
 if old_row is not null and new_row is null then new_row:=jsonb_build_object('state','deleted');old_row:=jsonb_build_object('state',old_row->'state');end if;
 side:=private.audit_side_state(op,p_org,p_center,source);
 changes:=private.audit_state_diff(nullif(p_before->'side','null'),side);
 -- A command that states a result shows it even when the value stayed the same.
 changes:=changes||coalesce((select jsonb_agg(x) from jsonb_array_elements(private.audit_state_diff(old_row,new_row)) x
  where not exists(select 1 from jsonb_array_elements(changes) y where y->>'field'=x->>'field')),'[]');
 case op
 when 'person_update_v1' then
  select coalesce(jsonb_agg(jsonb_build_object('field','person.'||f,'old_value',null,'new_value',null) order by f),'[]') into extra from jsonb_object_keys(source->'patch') f;
 when 'crm_activity_save_v1' then
  -- A follow-up's result is the staff member's own words, so only the field is named.
  if nullif(source->'outcome','null') is not null then extra:=jsonb_build_array(jsonb_build_object('field','outcome','old_value',null,'new_value',null));end if;
 when 'product_publish_v1' then extra:=jsonb_build_array(jsonb_build_object('field','publication','old_value',null,'new_value',case when p_table='product_drafts' then 'draft' else 'published' end));
 when 'instructor_offer_decide_v1' then extra:=jsonb_build_array(jsonb_build_object('field','decision','old_value',null,'new_value',source->'decision'));
 when 'settlement_request_decide_v1' then extra:=jsonb_build_array(jsonb_build_object('field','decision','old_value',null,'new_value',source->'decision'));
 when 'session_create_v1' then
  -- A lesson's instructor is assigned when the offer is accepted.
  if nullif(new_row->'instructor','null') is null then
   select case when count(*)>0 then jsonb_build_array(jsonb_build_object('field','offered_instructor','old_value',null,'new_value',private.audit_people(array_agg(distinct (x->>'person_id')::uuid)))) else '[]' end into extra
   from jsonb_array_elements(coalesce(source->'assignments','[]')) x where x->>'duty'='instructor';
  end if;
 when 'series_membership_apply_v1' then extra:=private.audit_new_value('person',private.audit_people(array[(source->>'person_id')::uuid]));
 when 'saas_payment_verify_v1' then extra:=jsonb_build_array(jsonb_build_object('field','accepted','old_value',null,'new_value',source->'accepted'));
 when 'public_application_review_v1' then extra:=jsonb_build_array(jsonb_build_object('field','decision','old_value',null,'new_value',source->'action'));
 when 'settlement_delegation_set_v1','settlement_authority_set_v1' then
  extra:=jsonb_build_array(jsonb_build_object('field','person','old_value',null,'new_value',private.audit_people(array[(source->>'person_id')::uuid])));
 when 'automation_save_v1' then
  extra:=jsonb_build_array(jsonb_build_object('field','automation_command','old_value',null,'new_value',case when source->'delete'='true'::jsonb then 'delete' when source->'run_now'='true'::jsonb then 'run_now' when source?'retry_job' or source?'retry_run' then 'retry' else 'save' end));
 when 'person_merge_apply_v1','person_merge_approve_v1' then
  -- An approval comes from another center's manager, whose request names neither person.
  if p_table='merge_approvals' then select jsonb_build_object('source_id',m.source_person_id,'decision',m.decision) into source from core.merge_approvals x join core.merge_requests m on m.org_id=x.org_id and m.id=x.merge_request_id where x.org_id=p_org and x.id=p_id;end if;
  extra:=jsonb_build_array(jsonb_build_object('field','merged_person','old_value',null,'new_value',case when source->>'source_id' is not null then jsonb_build_object('merged',source->'source_id') end),
   jsonb_build_object('field','decision','old_value',null,'new_value',coalesce(source->'decision','"merge"')));
 when 'attendance_correction_request_v1' then
  if source?'decision' then extra:=jsonb_build_array(jsonb_build_object('field','decision','old_value',null,'new_value',source->'decision'));end if;
 when 'collection_record_v1' then
  select coalesce(sum(a.amount_minor),0) into n from core.debt_allocations a where a.org_id=p_org and a.center_id=p_center and a.cash_movement_id=p_id;
  extra:=jsonb_build_array(jsonb_build_object('field','settled_debt_minor','old_value',null,'new_value',n::text),jsonb_build_object('field','currency','old_value',null,'new_value',(select x.currency from core.cash_movements x where x.org_id=p_org and x.id=p_id)));
 when 'event_cancel_apply_v1' then
  -- Each registration's debt is reduced by what was unpaid; what was paid becomes member credit.
  select jsonb_build_array(jsonb_build_object('field','credit_added_minor','old_value',null,'new_value',t.credit::text),jsonb_build_object('field','debt_reduction_minor','old_value',null,'new_value',(t.total-t.credit)::text),
    jsonb_build_object('field','currency','old_value',null,'new_value',t.currency)) into extra
  from (select (select sum(a.amount_minor) from core.debt_adjustments a where a.org_id=p_org and a.debt_id=any(d.ids) and a.created_at=now() and a.direction='decrease') total,
    (select coalesce(sum(c.amount_minor),0) from core.student_credit_movements c where c.org_id=p_org and c.source_debt_id=any(d.ids) and c.created_at=now()) credit,
    (select min(x.currency) from core.debts x where x.org_id=p_org and x.id=any(d.ids)) currency
   from (select array(select private.event_debt_ids(p_org,p_id)) ids) d) t where t.total>0;
  extra:=coalesce(extra,'[]');
 else null;
 end case;
 -- Falls in the counted records are the command's effects.
 for k in select x from jsonb_object_keys(coalesce(side,'{}')) x where x like '#%' loop
  effects:=effects||jsonb_build_object(substr(k,2),greatest((p_before#>>array['side',k])::bigint-(side->>k)::bigint,0));
 end loop;
 if op='attendance_close_v1' then
  select effects||jsonb_build_object('attended',count(*) filter(where a.result='attended'),'no_show',count(*) filter(where a.result='no_show'),'blocked',count(*) filter(where a.result='blocked'),
   'credits_consumed',(select coalesce(sum(c.quantity),0) from core.entitlement_allocations c join core.reservations q on q.org_id=c.org_id and q.id=c.reservation_id where c.org_id=p_org and q.session_id=p_id and c.state='consumed')) into effects
  from core.reservations v join core.attendance_entries a on a.org_id=v.org_id and a.center_id=v.center_id and a.reservation_id=v.id where v.org_id=p_org and v.session_id=p_id and v.state<>'cancelled';
 elsif op='event_attendance_close_v1' then
  select effects||jsonb_build_object('attended',count(*) filter(where x.attendance_result='attended'),'no_show',count(*) filter(where x.attendance_result='no_show'),'blocked',count(*) filter(where x.attendance_result='blocked')) into effects
  from core.event_registrations x where x.org_id=p_org and x.event_id=p_id and x.state<>'cancelled';
 elsif op in ('program_apply_v1','session_change_apply_v1','class_assignment_set_v1','instructor_offer_send_v1') then
  effects:=effects||(select jsonb_build_object('sessions_created',count(*) filter(where b.x is null),'sessions_changed',count(*) filter(where b.x is not null and a.x is not null and coalesce(a.x->>'state','')<>'cancelled'),
    'sessions_cancelled',count(*) filter(where a.x is null or a.x->>'state'='cancelled'))
   from jsonb_array_elements(case jsonb_typeof(coalesce(p_diff->'sessions_before',p_diff->'before')) when 'array' then coalesce(p_diff->'sessions_before',p_diff->'before') else '[]' end) b(x)
   full join jsonb_array_elements(case jsonb_typeof(coalesce(p_diff->'sessions_after',p_diff->'after')) when 'array' then coalesce(p_diff->'sessions_after',p_diff->'after') when 'null' then '[]' else '[]' end) a(x) on a.x->>'id'=b.x->>'id');
  if op='instructor_offer_send_v1' then effects:=jsonb_build_object('sessions_offered',jsonb_array_length(coalesce(p_diff->'sessions','[]')));end if;
 elsif op='instructor_offer_decide_v1' then
  effects:=jsonb_build_object('sessions_offered',(select jsonb_array_length(o.sessions) from private.instructor_offers o where o.org_id=p_org and o.id=named.subject_id));
 elsif op='sale_change_apply_v1' then
  -- The command settles exactly the reservations its preview listed; kept ones move to the new package.
  effects:=effects||jsonb_build_object('reservations_cancelled',jsonb_array_length(coalesce(nullif(source->'cancel_reservation_ids','null'),'[]')),'reservations_kept',jsonb_array_length(coalesce(nullif(source->'keep_reservation_ids','null'),'[]')));
 elsif op='sale_terminate_apply_v1' then
  select count(*) into n from core.reservations x where x.org_id=p_org and x.source_sale_id=(source->>'sale_id')::uuid and x.state='active';
  effects:=effects||jsonb_build_object('reservations_kept',n);
 elsif op='reservation_impact_apply_v1' and jsonb_typeof(p_diff->'protected_obligations')='array' then
  effects:=effects||jsonb_build_object('reservations_kept',jsonb_array_length(p_diff->'protected_obligations'));
 end if;
 effects:=effects||coalesce(p_diff->'membership_effects','{}');
 if jsonb_typeof(p_diff->'cancelled_session_ids')='array' then
  effects:=effects||jsonb_build_object('sessions_cancelled',jsonb_array_length(p_diff->'cancelled_session_ids'));
 end if;
 if op in ('session_cancel_apply_v1','session_change_apply_v1','event_cancel_apply_v1') then
  -- UUIDv7 keys bound the read to the notifications of the last minutes.
  select count(distinct x.recipient_person_id) into n from core.notifications x
  where x.id>=(lpad(to_hex((extract(epoch from now()-interval '10 minutes')*1000)::bigint),12,'0')||'70008000000000000000')::uuid
   and x.org_id=p_org and x.created_at=now() and x.kind in ('session_cancelled_by_center','session_changed_for_participant','event_cancelled_by_center');
  effects:=effects||jsonb_build_object('members_notified',n);
 end if;
 changes:=changes||extra;
 if changes='[]' and effects='{}' then return null;end if;
 return case when changes<>'[]' then jsonb_build_object('changes',changes) else '{}' end||case when effects<>'{}' then jsonb_build_object('effects',effects) else '{}' end;
end$function$;
