CREATE OR REPLACE FUNCTION private.audit_subject_label(p_org uuid, p_table text, p_id uuid)
 RETURNS TABLE(title text, person_id uuid)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET plan_cache_mode TO 'auto'
AS $function$
declare lesson uuid;
begin
 -- A lesson is named by its class, or by its discipline when it has none.
 lesson:=case p_table when 'sessions' then p_id
  when 'attendance_closures' then (select x.session_id from core.attendance_closures x where x.org_id=p_org and x.id=p_id)
  when 'reservations' then (select x.session_id from core.reservations x where x.org_id=p_org and x.id=p_id)
  when 'waitlist_entries' then (select x.session_id from core.waitlist_entries x where x.org_id=p_org and x.id=p_id)
  when 'seat_offers' then (select x.session_id from core.seat_offers x where x.org_id=p_org and x.id=p_id)
  when 'trial_offers' then (select x.session_id from core.trial_offers x where x.org_id=p_org and x.id=p_id)
  when 'session_assignments' then (select x.session_id from core.session_assignments x where x.org_id=p_org and x.id=p_id)
  when 'attendance_entries' then (select v.session_id from core.attendance_entries x join core.reservations v on v.org_id=x.org_id and v.id=x.reservation_id where x.org_id=p_org and x.id=p_id)
  when 'instructor_offers' then (select (x.sessions->0->>'session_id')::uuid from private.instructor_offers x where x.org_id=p_org and x.id=p_id)
  when 'publications' then (select x.session_id from core.publications x where x.org_id=p_org and x.id=p_id) end;
 if lesson is not null then select coalesce(c.name,d.name) into title from core.sessions s left join core.classes c on c.org_id=s.org_id and c.id=s.class_id
  left join core.disciplines d on d.org_id=s.org_id and d.id=s.discipline_id where s.org_id=p_org and s.id=lesson;end if;
 case p_table
 when 'people' then person_id:=p_id;
 when 'notification_preferences' then select x.person_id into person_id from core.notification_preferences x where x.org_id=p_org and x.id=p_id;
 when 'centers' then select c.name into title from core.centers c where c.org_id=p_org and c.id=p_id;
 when 'organizations' then select o.name into title from core.organizations o where o.id=p_org and o.id=p_id;
 when 'rooms' then select r.name into title from core.rooms r where r.org_id=p_org and r.id=p_id;
 when 'classes' then select c.name into title from core.classes c where c.org_id=p_org and c.id=p_id;
 when 'events' then select e.name into title from core.events e where e.org_id=p_org and e.id=p_id;
 when 'products' then select p.name into title from core.products p where p.org_id=p_org and p.id=p_id;
 when 'product_versions' then select v.published_name into title from core.product_versions v where v.org_id=p_org and v.id=p_id;
 when 'documents' then select d.name into title from core.documents d where d.org_id=p_org and d.id=p_id;
 when 'document_versions' then select d.name into title from core.document_versions v join core.documents d on d.org_id=v.org_id and d.id=v.document_id where v.org_id=p_org and v.id=p_id;
 when 'document_acceptances' then select d.name,x.person_id into title,person_id from core.document_acceptances x join core.document_versions v on v.org_id=x.org_id and v.id=x.document_version_id join core.documents d on d.org_id=v.org_id and d.id=v.document_id where x.org_id=p_org and x.id=p_id;
 when 'program_versions' then select c.name into title from core.program_versions x join core.classes c on c.org_id=x.org_id and c.id=x.class_id where x.org_id=p_org and x.id=p_id;
 when 'sessions' then
  -- A lesson without a class is held for its only participant.
  select min(v.person_id::text)::uuid into person_id from core.reservations v join core.sessions s on s.org_id=v.org_id and s.id=v.session_id
  where v.org_id=p_org and v.session_id=p_id and s.class_id is null having count(distinct v.person_id)=1;
 when 'reservations' then select x.person_id into person_id from core.reservations x where x.org_id=p_org and x.id=p_id;
 when 'waitlist_entries' then select x.person_id into person_id from core.waitlist_entries x where x.org_id=p_org and x.id=p_id;
 when 'seat_offers' then select x.person_id into person_id from core.seat_offers x where x.org_id=p_org and x.id=p_id;
 when 'trial_offers' then select l.person_id into person_id from core.trial_offers x join core.leads l on l.org_id=x.org_id and l.id=x.lead_id where x.org_id=p_org and x.id=p_id;
 when 'attendance_closures' then null;
 when 'attendance_entries' then select v.person_id into person_id from core.attendance_entries x join core.reservations v on v.org_id=x.org_id and v.id=x.reservation_id where x.org_id=p_org and x.id=p_id;
 when 'session_assignments' then select x.person_id into person_id from core.session_assignments x where x.org_id=p_org and x.id=p_id;
 when 'class_assignments' then select c.name,x.person_id into title,person_id from core.class_assignments x join core.classes c on c.org_id=x.org_id and c.id=x.class_id where x.org_id=p_org and x.id=p_id;
 when 'publications' then select coalesce(title,e.name) into title from core.publications x left join core.events e on e.org_id=x.org_id and e.id=x.event_id where x.org_id=p_org and x.id=p_id;
 when 'sales' then select v.published_name,x.person_id into title,person_id from core.sales x join core.product_versions v on v.org_id=x.org_id and v.id=x.product_version_id where x.org_id=p_org and x.id=p_id;
 when 'entitlement_accounts' then select v.published_name,x.person_id into title,person_id from core.entitlement_accounts x join core.sales s on s.org_id=x.org_id and s.id=x.sale_id join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id where x.org_id=p_org and x.id=p_id;
 when 'entitlement_movements' then select v.published_name,x.person_id into title,person_id from core.entitlement_movements x left join core.sales s on s.org_id=x.org_id and s.id=x.sale_id left join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id where x.org_id=p_org and x.id=p_id;
 when 'freezes' then select v.published_name,s.person_id into title,person_id from core.freezes x join core.sales s on s.org_id=x.org_id and s.id=x.sale_id join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id where x.org_id=p_org and x.id=p_id;
 when 'event_registrations' then select e.name,x.person_id into title,person_id from core.event_registrations x join core.events e on e.org_id=x.org_id and e.id=x.event_id where x.org_id=p_org and x.id=p_id;
 when 'event_assignments' then select e.name,x.person_id into title,person_id from core.event_assignments x join core.events e on e.org_id=x.org_id and e.id=x.event_id where x.org_id=p_org and x.id=p_id;
 when 'event_payment_preparations' then select e.name,x.person_id into title,person_id from core.event_payment_preparations x join core.events e on e.org_id=x.org_id and e.id=x.event_id where x.org_id=p_org and x.id=p_id;
 when 'debts' then select x.person_id into person_id from core.debts x where x.org_id=p_org and x.id=p_id;
 when 'debt_adjustments' then select d.person_id into person_id from core.debt_adjustments x join core.debts d on d.org_id=x.org_id and d.id=x.debt_id where x.org_id=p_org and x.id=p_id;
 when 'cash_movements' then select x.person_id into person_id from core.cash_movements x where x.org_id=p_org and x.id=p_id;
 when 'student_credit_movements' then select x.person_id into person_id from core.student_credit_movements x where x.org_id=p_org and x.id=p_id;
 when 'earnings' then select x.person_id into person_id from core.earnings x where x.org_id=p_org and x.id=p_id;
 when 'instructor_payments' then select x.person_id into person_id from core.instructor_payments x where x.org_id=p_org and x.id=p_id;
 when 'instructor_agreements' then select d.name,x.person_id into title,person_id from core.instructor_agreements x left join core.disciplines d on d.org_id=x.org_id and d.id=x.discipline_id where x.org_id=p_org and x.id=p_id;
 when 'instructor_offers' then select x.person_id into person_id from private.instructor_offers x where x.org_id=p_org and x.id=p_id;
 when 'role_assignments' then select x.person_id into person_id from core.role_assignments x where x.org_id=p_org and x.id=p_id;
 when 'permission_overrides' then select x.person_id into person_id from core.permission_overrides x where x.org_id=p_org and x.id=p_id;
 when 'invitations' then select x.person_id into person_id from core.invitations x where x.org_id=p_org and x.id=p_id;
 when 'account_links' then select x.person_id into person_id from core.account_links x where x.org_id=p_org and x.id=p_id;
 when 'center_relationships' then select x.person_id into person_id from core.center_relationships x where x.org_id=p_org and x.id=p_id;
 when 'person_disciplines' then select d.name,x.person_id into title,person_id from core.person_disciplines x join core.disciplines d on d.org_id=x.org_id and d.id=x.discipline_id where x.org_id=p_org and x.id=p_id;
 when 'negative_limit_overrides' then select d.name,x.person_id into title,person_id from core.negative_limit_overrides x left join core.disciplines d on d.org_id=x.org_id and d.id=x.discipline_id where x.org_id=p_org and x.id=p_id;
 when 'lesson_requests' then select d.name,x.person_id into title,person_id from core.lesson_requests x left join core.disciplines d on d.org_id=x.org_id and d.id=x.discipline_id where x.org_id=p_org and x.id=p_id;
 when 'leads' then select x.person_id into person_id from core.leads x where x.org_id=p_org and x.id=p_id;
 when 'crm_activities' then select coalesce(x.person_id,l.person_id) into person_id from core.crm_activities x left join core.leads l on l.org_id=x.org_id and l.id=x.lead_id where x.org_id=p_org and x.id=p_id;
 when 'public_applications' then select coalesce(s.name,e.name),x.person_id into title,person_id from core.public_applications x left join core.publications p on p.org_id=x.org_id and p.id=x.publication_id
   left join core.events e on e.org_id=p.org_id and e.id=p.event_id
   left join lateral (select coalesce(c.name,d.name) name from core.sessions z left join core.classes c on c.org_id=z.org_id and c.id=z.class_id left join core.disciplines d on d.org_id=z.org_id and d.id=z.discipline_id
    where z.org_id=p.org_id and z.id=p.session_id) s on true where x.org_id=p_org and x.id=p_id;
 when 'credit_deficits' then select x.person_id into person_id from core.credit_deficits x where x.org_id=p_org and x.id=p_id;
 when 'merge_approvals' then select m.target_person_id into person_id from core.merge_approvals x join core.merge_requests m on m.org_id=x.org_id and m.id=x.merge_request_id where x.org_id=p_org and x.id=p_id;
 when 'disciplines' then select d.name into title from core.disciplines d where d.org_id=p_org and d.id=p_id;
 when 'center_disciplines' then select d.name into title from core.center_disciplines x join core.disciplines d on d.org_id=x.org_id and d.id=x.discipline_id where x.org_id=p_org and x.id=p_id;
 when 'policy_versions' then select x.key into title from core.policy_versions x where x.org_id=p_org and x.id=p_id;
 when 'automations' then select x.name into title from core.automations x where x.org_id=p_org and x.id=p_id;
 when 'segments' then select x.name into title from core.segments x where x.org_id=p_org and x.id=p_id;
 when 'product_drafts' then select x.terms->>'name' into title from private.product_drafts x where x.org_id=p_org and x.id=p_id;
 when 'content_templates' then select x.code into title from private.content_templates x where x.org_id=p_org and x.id=p_id;
 when 'settlement_requests' then select f.name||' / '||t.name into title from private.settlement_requests x join core.centers f on f.org_id=x.org_id and f.id=x.from_center_id join core.centers t on t.org_id=x.org_id and t.id=x.to_center_id where x.org_id=p_org and x.id=p_id;
 when 'availability_rules' then select r.name,case when r.id is null then x.resource_id end into title,person_id from core.availability_rules x left join core.rooms r on r.org_id=x.org_id and r.id=x.resource_id where x.org_id=p_org and x.id=p_id;
 when 'availability_exceptions' then select r.name,case when r.id is null then x.resource_id end into title,person_id from core.availability_exceptions x left join core.rooms r on r.org_id=x.org_id and r.id=x.resource_id where x.org_id=p_org and x.id=p_id;
 when 'report_jobs' then select x.report_kind into title from core.report_jobs x where x.org_id=p_org and x.id=p_id;
 when 'files' then title:=private.audit_file_name(p_org,p_id);
 when 'import_jobs' then select private.audit_file_name(p_org,x.file_id) into title from core.import_jobs x where x.org_id=p_org and x.id=p_id;
 when 'saas_change_requests','saas_payment_verifications','saas_quotes','saas_subscriptions','privacy_requests' then select o.name into title from core.organizations o where o.id=p_org;
 else return;
 end case;
 return next;
end$function$;
