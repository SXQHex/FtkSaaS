CREATE OR REPLACE FUNCTION private.audit_side_state(op text, p_org uuid, p_center uuid, r jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare v jsonb;who uuid;sale uuid;
begin
 case
 when op='permission_set_v1' then
  select jsonb_object_agg('permission:'||(g->>'permission'),(select x.enabled from core.permission_overrides x where x.org_id=p_org and x.center_id is not distinct from p_center and x.person_id=(r->>'person_id')::uuid and x.permission=g->>'permission')) into v
  from jsonb_array_elements(case when r?'grants' then r->'grants' else jsonb_build_array(r) end) g;
 when op in ('debt_adjust_v1','student_credit_offset_v1','student_credit_refund_v1') then
  if r?'debt_id' then select jsonb_build_object('remaining_minor',private.debt_remaining(p_org,d.id)::text,'currency',d.currency) into v from core.debts d where d.org_id=p_org and d.id=(r->>'debt_id')::uuid;end if;
  if r?'person_id' then who:=(r->>'person_id')::uuid;
   v:=coalesce(v,'{}')||jsonb_build_object('student_credit_minor',private.student_credit_available(p_org,p_center,who,r->>'currency')::text,'currency',r->>'currency');end if;
 when op='collection_correct_apply_v1' then v:=private.audit_payment_state(p_org,'cash_movements',(r->>'cash_movement_id')::uuid);
 when op='instructor_payment_correct_v1' then v:=private.audit_payment_state(p_org,'instructor_payments',(r->>'payment_id')::uuid);
 when op in ('freeze_apply_v1','freeze_end_apply_v1','freeze_cancel_apply_v1','entitlement_extend_v1','credit_adjust_v1') or r#>>'{change,kind}' in ('entitlement_extend','credit_adjust') then
  sale:=coalesce((r->>'sale_id')::uuid,(r#>>'{change,sale_id}')::uuid,(select x.sale_id from core.freezes x where x.org_id=p_org and x.id=(r->>'freeze_id')::uuid));
  select jsonb_build_object('end_date',s->'end_date','remaining',s->'remaining') into v from private.audit_row_state(p_org,'sales',sale) s;
 when op='reservation_capacity_override_v1' then
  select jsonb_build_object('capacity',s->'capacity','capacity_maximum',s->'capacity_maximum') into v from private.audit_row_state(p_org,'sessions',(r->>'session_id')::uuid) s;
 when op='session_cancel_apply_v1' then
  select jsonb_build_object('#reservations_cancelled',count(*),'#credits_returned',(select coalesce(sum(a.quantity),0) from core.entitlement_allocations a join core.reservations q on q.org_id=a.org_id and q.id=a.reservation_id where a.org_id=p_org and q.session_id=any(private.session_cancel_scope(p_org,p_center,r)) and a.state<>'released')) into v
  from core.reservations x where x.org_id=p_org and x.session_id=any(private.session_cancel_scope(p_org,p_center,r)) and x.state='active';
 when op='session_change_apply_v1' then
  select jsonb_build_object('#reservations_cancelled',count(*)) into v from core.reservations x where x.org_id=p_org and x.session_id=(r->>'session_id')::uuid and x.state='active';
 when op='event_cancel_apply_v1' then
  select jsonb_build_object('#registrations_cancelled',count(*)) into v from core.event_registrations x where x.org_id=p_org and x.event_id=(r->>'event_id')::uuid and x.state<>'cancelled';
 when op='reservation_impact_apply_v1' then
  sale:=coalesce((r->>'sale_id')::uuid,(r#>>'{change,sale_id}')::uuid);
  if sale is not null then select jsonb_build_object('#reservations_cancelled',count(*)) into v from core.reservations x where x.org_id=p_org and x.source_sale_id=sale and x.state='active';end if;
 when op in ('attendance_mark_v1','attendance_block_v1') then
  select jsonb_object_agg('attendance_result:'||x.person_id,a.result) into v from core.reservations x join core.attendance_entries a on a.org_id=x.org_id and a.center_id=x.center_id and a.reservation_id=x.id
  where x.org_id=p_org and x.id in (select (e->>'reservation_id')::uuid from jsonb_array_elements(case when r?'entries' then r->'entries' else jsonb_build_array(r) end) e);
 when op in ('settlement_delegation_set_v1','settlement_authority_set_v1') then
  select jsonb_build_object('granted',x.granted) into v from private.settlement_grants x where x.org_id=p_org and x.person_id=(r->>'person_id')::uuid and x.center_id is not distinct from (r->>'center_id')::uuid;
 else null;
 end case;
 return v;
end$function$;
