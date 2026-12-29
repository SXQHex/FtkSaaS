CREATE OR REPLACE FUNCTION private.event_debt_closed(org uuid, debt uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select exists(select 1 from core.event_payment_preparations p where p.org_id=org and p.debt_id=debt and p.state in ('capacity_closed','event_cancelled','withdrawn'))
 or exists(select 1 from core.debts d join core.event_registrations r on r.org_id=d.org_id and r.id=d.event_registration_id join core.events e on e.org_id=r.org_id and e.id=r.event_id where d.org_id=org and d.id=debt and e.state='cancelled')
$function$;
