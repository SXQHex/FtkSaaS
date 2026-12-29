CREATE OR REPLACE FUNCTION private.transactional_email_context(n core.notifications)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare c uuid;v bigint;target uuid:=n.subject_id;typ text:=n.payload#>>'{subject,type}';title text;
begin
 if n.kind='automation_email' then
  -- Edited, disabled schedule or deleted definitions stop not-yet-sent email.
  select a.version into v from core.automations a where a.org_id=n.org_id and a.id=(n.payload->>'automation_id')::uuid and a.state='active' and a.version=(n.payload->>'automation_version')::bigint and not private.automation_is_deleted(a.id);
  c:=(n.payload->>'reminder_center_id')::uuid;
  if v is null or c is null or not private.center_accessible(n.org_id,c) then return null;end if;
  return jsonb_build_object('center_id',c,'version',v);
 end if;
 if n.kind='reminder' then
  if n.payload->>'template_key' not in ('p05.lesson','p05.entitlement','p05.event','p05.payment') or n.payload->>'reminder_center_id' is null then return null;end if;
  return private.reminder_context(n.org_id,(n.payload->>'reminder_center_id')::uuid,n.recipient_person_id,substr(n.payload->>'template_key',5),n.subject_id);
 end if;
 title:=case
 when n.kind in ('reservation_create_v1','reservation_cancel_v1','reservation_impact_apply_v1') then 'Rezervasyon sonucu'
 when n.kind in ('lesson_request_reject_v1','lesson_request_offer_alternative_v1','lesson_request_accept_alternative_v1','lesson_request_approve_v1') then 'Ders talebi sonucu'
 when n.kind in ('session_cancelled_by_center','session_cancel_apply_v1') then 'Ders iptali'
 when n.kind='event_cancelled_by_center' then 'Etkinlik iptali'
 when n.kind in ('session_change_apply_v1','session_changed_for_participant') then 'Ders değişikliği'
 when n.kind in ('seat_offer','seat_offer_accept_v1','seat_offer_reject_v1','p01_expired') then 'Yer teklifi sonucu'
 when n.kind in ('collection_record_v1','collection_correct_apply_v1') then 'Tahsilat sonucu'
 when n.kind in ('sale_refund_apply_v1','student_credit_refund_v1') then 'İade sonucu'
 when n.kind in ('role_assign_v1','role_revoke_v1') then 'Erişim değişikliği' end;
 if title is null then return null;end if;
 if n.kind='seat_offer' then typ:='seat_offers';end if;
 if n.kind='p01_expired' then typ:=case when n.payload->>'operation'='request_expire_v1' then 'lesson_requests' else 'seat_offers' end;end if;
 case typ
 when 'sessions' then select center_id,version into c,v from core.sessions where org_id=n.org_id and id=target;
 when 'events' then select center_id,version into c,v from core.events where org_id=n.org_id and id=target;
 when 'reservations' then select center_id,version into c,v from core.reservations where org_id=n.org_id and id=target;
 when 'lesson_requests' then select center_id,version into c,v from core.lesson_requests where org_id=n.org_id and id=target;
 when 'seat_offers' then select center_id,version into c,v from core.seat_offers where org_id=n.org_id and id=target and (n.kind<>'seat_offer' or (state='active' and expires_at>clock_timestamp()));
 when 'sales' then select center_id,version into c,v from core.sales where org_id=n.org_id and id=target;
 when 'cash_movements' then select center_id,version into c,v from core.cash_movements where org_id=n.org_id and id=target;
 when 'role_assignments' then select scope_center_id,version into c,v from core.role_assignments where org_id=n.org_id and id=target;
 else return null;end case;
 if c is null or v is null or not private.center_accessible(n.org_id,c) then return null;end if;
 return jsonb_build_object('center_id',c,'version',v,'title',title);
end$function$;
