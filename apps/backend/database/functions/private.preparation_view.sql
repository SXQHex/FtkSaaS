CREATE OR REPLACE FUNCTION private.preparation_view(org uuid, preparation uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('id',p.id,'event_id',p.event_id,'person_id',p.person_id,'subscriber_number',private.subscriber_number(org,p.person_id),'center_id',p.center_id,'debt_id',p.debt_id,'registration_id',p.registration_id,'state',p.state,'version',p.version,
 'seat_confirmation_stage','registration','seat_state',case when p.state='registered' and exists(
  select 1 from core.event_registrations er where er.org_id=p.org_id and er.center_id=p.center_id and er.event_id=p.event_id and er.id=p.registration_id and er.state='active')
  then 'registered' else 'not_reserved' end,'amount_minor',d.amount_minor::text,'currency',d.currency,'paid_minor',private.debt_paid(org,d.id)::text,'remaining_minor',private.debt_remaining(org,d.id)::text,
 'credited_minor',private.debt_claimed(org,d.id)::text,'student_credit_available_minor',private.student_credit_available(org,p.center_id,p.person_id,d.currency)::text,'terms',p.terms_snapshot)
 from core.event_payment_preparations p join core.debts d on d.org_id=p.org_id and d.id=p.debt_id where p.org_id=org and p.id=preparation
$function$;
