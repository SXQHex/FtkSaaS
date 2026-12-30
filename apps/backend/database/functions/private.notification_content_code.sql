CREATE OR REPLACE FUNCTION private.notification_content_code(n core.notifications)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select 'notification.'||case
 when n.kind in ('reservation_create_v1','reservation_cancel_v1','reservation_impact_apply_v1','series_membership_apply_v1','series_membership_added','series_membership_ended') then 'reservation'
 when n.kind in ('lesson_request_reject_v1','lesson_request_offer_alternative_v1','lesson_request_accept_alternative_v1','lesson_request_approve_v1') then 'lesson_request'
 when n.kind in ('session_cancelled_by_center','session_cancel_apply_v1') then 'cancellation'
 when n.kind='event_cancelled_by_center' then 'event_cancellation'
 when n.kind in ('session_change_apply_v1','session_changed_for_participant') then 'session_change'
 when n.kind in ('seat_offer','seat_offer_accept_v1','seat_offer_reject_v1','p01_expired') then 'seat_offer'
 when n.kind in ('collection_record_v1','collection_correct_apply_v1') then 'collection'
 when n.kind in ('sale_refund_apply_v1','student_credit_refund_v1') then 'refund'
 when n.kind in ('role_assign_v1','role_revoke_v1') then 'access'
 when n.kind='reminder' and n.payload->>'template_key' in ('p05.lesson','p05.entitlement','p05.event','p05.payment') then substr(n.payload->>'template_key',5)
 else 'generic' end
$function$;
