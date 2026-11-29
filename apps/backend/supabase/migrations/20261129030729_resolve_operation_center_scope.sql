begin;

create function private.resolve_operation_center(
 operation text, request jsonb, org uuid, requested_center uuid, account uuid,
 out resolved_request jsonb, out resolved_center uuid
) returns record
language plpgsql security invoker set search_path='' as $$
declare
 source_center uuid;
 source_required boolean:=true;
begin
 resolved_request:=request;
 resolved_center:=requested_center;

 -- Only infer from these references when a center has not yet been resolved.
 if resolved_center is null and request ? 'preparation_id' then
  select p.center_id into resolved_center
  from core.event_payment_preparations p where p.org_id=org and p.id=(request->>'preparation_id')::uuid;
 end if;
 if resolved_center is null and request ? 'debt_id' then
  select d.center_id into resolved_center
  from core.debts d where d.org_id=org and d.id=(request->>'debt_id')::uuid;
 end if;
 if resolved_center is null and request ? 'event_id' then
  select e.center_id into resolved_center
  from core.events e where e.org_id=org and e.id=(request->>'event_id')::uuid;
 end if;
 if resolved_center is null and operation='event_payment_get_v1' and request ? 'selection' then
  select e.center_id into resolved_center
  from core.events e where e.org_id=org and e.id=(request#>>'{selection,event_id}')::uuid;
 end if;
 if resolved_center is null and request ? 'registration_id' then
  select e.center_id into resolved_center
  from core.event_registrations e where e.org_id=org and e.id=(request->>'registration_id')::uuid;
 end if;
 if resolved_center is null and request ? 'class_id' then
  select c.center_id into resolved_center
  from core.classes c where c.org_id=org and c.id=(request->>'class_id')::uuid;
 end if;
 if resolved_center is null and request ? 'session_id' then
  select s.center_id into resolved_center
  from core.sessions s where s.org_id=org and s.id=(request->>'session_id')::uuid;
 end if;
 if resolved_center is null and request ? 'assignment_id' then
  select a.center_id into resolved_center
  from core.event_assignments a where a.org_id=org and a.id=(request->>'assignment_id')::uuid;
 end if;
 if resolved_center is null and request ? 'reservation_id' then
  select r.center_id into resolved_center
  from core.reservations r where r.org_id=org and r.id=(request->>'reservation_id')::uuid;
 end if;

 if operation='role_assign_v1' then
  resolved_center:=(request#>>'{scope,center_id}')::uuid;
 end if;
 if resolved_center is null and request ? 'preview' then
  select (v.payload->>'center_id')::uuid into resolved_center
  from private.preview_payloads v join core.previews p on p.id=v.preview_id
  where p.org_id=org and p.actor_account_id=account and p.id=(request#>>'{preview,id}')::uuid;
 end if;

 if operation like 'lesson_request_%' then
  resolved_center:=private.p01_request_center(operation,request,org);
 elsif operation='management_state_get_v1' and request->>'operation' like 'lesson_request_%' then
  resolved_center:=private.p01_request_center(request->>'operation',request||(request#>'{selector,key}'),org);
 end if;
 if operation in ('waitlist_join_v1','waitlist_leave_v1','seat_offer_accept_v1','seat_offer_reject_v1') then
  resolved_request:=private.p01_wait_context(operation,request,org);
  resolved_center:=(resolved_request->>'center_id')::uuid;
 elsif operation='management_state_get_v1'
   and request->>'operation' in ('waitlist_join_v1','waitlist_leave_v1','seat_offer_accept_v1','seat_offer_reject_v1')
   and coalesce(request#>>'{selector,key,directory}','') not in ('session','self') then
  resolved_request:=private.p01_wait_context(request->>'operation',request||(request#>'{selector,key}'),org);
  resolved_center:=(resolved_request->>'center_id')::uuid;
 end if;

 -- These operations require the owning record to agree with the resolved center.
 case
  when operation='replacement_session_create_v1' then
   select s.center_id into source_center
   from core.sessions s where s.org_id=org and s.id=(request->>'replaces_id')::uuid;
  when operation in ('credit_adjust_v1','entitlement_extend_v1')
    or (operation='reservation_impact_preview_v1' and request#>>'{change,kind}' in ('credit_adjust','entitlement_extend')) then
   select s.center_id into source_center from core.sales s
   where s.org_id=org and s.id=coalesce((request->>'sale_id')::uuid,(request#>>'{change,sale_id}')::uuid);
  when operation in ('freeze_preview_v1','freeze_end_preview_v1','freeze_cancel_preview_v1') then
   select s.center_id into source_center from core.sales s
   where s.org_id=org and s.id=coalesce((request->>'sale_id')::uuid,(
    select f.sale_id from core.freezes f where f.org_id=org and f.id=(request->>'freeze_id')::uuid
   ));
  when operation in ('sale_terminate_preview_v1','sale_change_preview_v1','sale_renew_preview_v1','sale_refund_preview_v1') then
   select s.center_id into source_center from core.sales s
   where s.org_id=org and s.id=coalesce((request->>'sale_id')::uuid,
    case when operation<>'sale_refund_preview_v1' then (request->>'previous_sale_id')::uuid end);
  when operation='collection_correct_preview_v1' then
   select c.center_id into source_center
   from core.cash_movements c where c.org_id=org and c.id=(request->>'cash_movement_id')::uuid;
  when operation='instructor_payment_correct_v1' then
   select p.center_id into source_center
   from core.instructor_payments p where p.org_id=org and p.id=(request->>'payment_id')::uuid;
  else
   source_required:=false;
 end case;
 if source_required then
  if source_center is null or (resolved_center is not null and resolved_center<>source_center) then
   perform private.fail('NOT_FOUND');
  end if;
  resolved_center:=source_center;
 end if;

 if operation='management_state_get_v1'
   and request->>'operation' in ('lead_save_v1','crm_activity_save_v1','trial_offer_create_v1',
    'trial_registration_confirm_v1','lead_convert_v1','publication_set_v1','public_application_review_v1') then
  resolved_center:=private.p04_center(request->>'operation',request||(request#>'{selector,key}'),org);
 elsif operation in ('leads_list_v1','lead_save_v1','crm_activity_save_v1','trial_offer_create_v1',
   'trial_registration_confirm_v1','lead_convert_v1','crm_followup_list_v1','publication_set_v1','public_application_review_v1') then
  resolved_center:=private.p04_center(operation,request,org);
 end if;
end$$;

revoke all on function private.resolve_operation_center(text,jsonb,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.resolve_operation_center(text,jsonb,uuid,uuid,uuid) to service_role;

-- Replace only the verified center scope block in the existing dispatcher.
do $patch$
declare
 body text:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 first_line text:=$line$  if center is null and r ? 'preparation_id'$line$;
 next_line text:='  cm:=center is not null and private.is_manager';
 start_at integer:=strpos(body,first_line);
 end_at integer:=strpos(body,next_line);
 replacement text:=$new$  select s.resolved_request,s.resolved_center into r,center
  from private.resolve_operation_center(p_operation,r,org,center,actor.id) s;
$new$;
begin
 if start_at=0 or end_at<=start_at
   or encode(sha256(convert_to(substr(body,start_at,end_at-start_at),'UTF8')),'hex')
      <>'40e896e8108b3677d9a2883d3467a1bc4f47fd5be5f40de607c21ad6ae53351e' then
  raise exception 'Center scope dispatcher block changed';
 end if;
 execute overlay(body placing replacement from start_at for end_at-start_at);
end$patch$;

commit;
