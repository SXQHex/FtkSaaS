CREATE OR REPLACE FUNCTION private.audit_row_state(p_org uuid, p_table text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare v jsonb;
begin
 case p_table
 when 'sessions' then
  select jsonb_build_object('starts_at',s.starts_at,'ends_at',s.ends_at,'state',s.state,'capacity',s.nominal,'capacity_maximum',s.maximum,
   'actual_started_at',s.actual_started_at,'format',s.format,
   'room',(select string_agg(o.name,', ' order by o.name) from core.resource_bookings b join core.rooms o on o.org_id=b.org_id and o.id=b.resource_id
     where b.org_id=s.org_id and b.center_id=s.center_id and b.session_id=s.id and b.resource_kind='room' and b.state='active'),
   'instructor',(select private.audit_people(array_agg(distinct a.person_id)) from core.session_assignments a where a.org_id=s.org_id and a.center_id=s.center_id and a.session_id=s.id and a.duty='instructor' and a.state='active'),
   'assistant',(select private.audit_people(array_agg(distinct a.person_id)) from core.session_assignments a where a.org_id=s.org_id and a.center_id=s.center_id and a.session_id=s.id and a.duty='assistant' and a.state='active'),
   'replaced_starts_at',(select o.starts_at from core.sessions o where o.org_id=s.org_id and o.id=s.replaces_id))
  into v from core.sessions s where s.org_id=p_org and s.id=p_id;
 when 'classes' then
  select jsonb_build_object('name',x.name,'state',x.state,'external_open',x.external_open,'waitlist_enabled',x.waitlist_enabled,'discipline',d.name)
  into v from core.classes x left join core.disciplines d on d.org_id=x.org_id and d.id=x.discipline_id where x.org_id=p_org and x.id=p_id;
 when 'class_assignments' then
  select jsonb_build_object('duty',x.duty,'state',x.state) into v from core.class_assignments x where x.org_id=p_org and x.id=p_id;
 when 'program_versions' then
  select jsonb_build_object('weekdays',array_to_string(x.weekdays,','),'local_start',left(x.local_start::text,5),'duration_minutes',x.duration_minutes,'starts_on',x.starts_on,'ends_on',x.ends_on)||case when x.spec_snapshot?'timezone' then jsonb_build_object('timezone',x.timezone) else '{}'::jsonb end
  into v from core.program_versions x where x.org_id=p_org and x.id=p_id;
 when 'events' then
  select jsonb_build_object('name',e.name,'starts_at',e.starts_at,'ends_at',e.ends_at,'state',e.state,'published',e.published,'capacity',e.nominal,'capacity_maximum',e.maximum,
   'actual_started_at',e.actual_started_at,'attendance_state',e.attendance_state,'price_minor',case when not e.terms_pending then e.terms->>'fee_minor' end,'currency',e.terms->>'currency',
   'venue',case when e.venue->>'kind'='internal' then (select o.name from core.rooms o where o.org_id=e.org_id and o.id=(e.venue->>'room_id')::uuid) else e.venue->>'name' end)
  into v from core.events e where e.org_id=p_org and e.id=p_id;
 when 'event_registrations' then
  select jsonb_build_object('state',x.state,'attendance_result',x.attendance_result,
   'package',(select p.published_name from core.sales s join core.product_versions p on p.org_id=s.org_id and p.id=s.product_version_id where s.org_id=x.org_id and s.id=x.package_sale_id))
  into v from core.event_registrations x where x.org_id=p_org and x.id=p_id;
 when 'event_assignments' then
  select jsonb_build_object('duty',x.duty,'performed',x.performed) into v from core.event_assignments x where x.org_id=p_org and x.id=p_id;
 when 'event_payment_preparations' then
  select jsonb_build_object('state',x.state) into v from core.event_payment_preparations x where x.org_id=p_org and x.id=p_id;
 when 'center_relationships' then
  select jsonb_build_object('state',x.state) into v from core.center_relationships x where x.org_id=p_org and x.id=p_id;
 when 'person_disciplines' then
  select jsonb_build_object('kind',x.kind,'state',x.state) into v from core.person_disciplines x where x.org_id=p_org and x.id=p_id;
 when 'sales' then
  select jsonb_build_object('package',p.published_name,'state',s.state,'start_date',s.start_date,'end_date',s.end_date,'net_minor',s.net_minor::text,'currency',s.currency,
   'remaining',(select sum(case when m.kind='adjust_subtract' then -m.quantity else m.quantity end)-(select coalesce(sum(a.quantity),0) from core.entitlement_allocations a where a.org_id=s.org_id and a.sale_id=s.id and a.state='consumed')
     from core.entitlement_movements m where m.org_id=s.org_id and m.sale_id=s.id and m.kind in ('grant','adjust_add','adjust_subtract')))
  into v from core.sales s join core.product_versions p on p.org_id=s.org_id and p.id=s.product_version_id where s.org_id=p_org and s.id=p_id;
 when 'freezes' then
  select jsonb_build_object('state',x.state,'freeze_start_date',(x.starts_at at time zone s.timezone)::date,'freeze_end_date',(coalesce(x.actual_end,x.planned_end) at time zone s.timezone)::date)
  into v from core.freezes x join core.sales s on s.org_id=x.org_id and s.id=x.sale_id where x.org_id=p_org and x.id=p_id;
 when 'negative_limit_overrides' then
  select jsonb_build_object('limit_count',x.limit_count) into v from core.negative_limit_overrides x where x.org_id=p_org and x.id=p_id;
 when 'policy_versions' then
  -- A rule's value is a small object; its scalar settings are listed by their path.
  select coalesce((select jsonb_object_agg(case when k.path='value' then 'value' else 'value.'||k.path end,k.v) from (
     select e.key path,e.value v from jsonb_each(x.value) e where e.key not in ('kind','discipline_id') and jsonb_typeof(e.value) in ('string','number','boolean')
     union all select e.key||'.'||i.key,i.value from jsonb_each(x.value) e cross join lateral jsonb_each(case when jsonb_typeof(e.value)='object' then e.value else '{}' end) i where jsonb_typeof(i.value) in ('string','number','boolean')) k),'{}')
   ||jsonb_build_object('effective_at',x.effective_at,'mandatory',x.mandatory,
    'discipline',(select d.name from core.disciplines d where d.org_id=x.org_id and d.id::text=x.value->>'discipline_id'))
  into v from core.policy_versions x where x.org_id=p_org and x.id=p_id;
 when 'products' then select jsonb_build_object('name',x.name,'state',x.state) into v from core.products x where x.org_id=p_org and x.id=p_id;
 when 'product_versions' then
  select jsonb_build_object('name',x.published_name,'credits',x.credits,'validity_days',x.suggested_validity_days,'quota_limit',x.quota->'limit','quota_period',x.quota->'period','price_minor',x.price_minor::text,'currency',x.currency)
  into v from core.product_versions x where x.org_id=p_org and x.id=p_id;
 when 'cash_movements' then
  select jsonb_build_object('payment_method',x.payment->>'method','occurred_at',x.occurred_at) into v from core.cash_movements x where x.org_id=p_org and x.id=p_id;
 when 'settlement_requests' then
  select jsonb_build_object('state',x.state,'kind',x.proposal->>'kind') into v from private.settlement_requests x where x.org_id=p_org and x.id=p_id;
 when 'instructor_payments' then
  select jsonb_build_object('payment_method',x.payment_details->>'method','occurred_at',x.occurred_at,'period_starts_at',t.first_at,'period_ends_at',t.last_at)
  into v from core.instructor_payments x left join lateral (select min(coalesce(s.starts_at,e.starts_at)) first_at,max(coalesce(s.starts_at,e.starts_at)) last_at
    from core.earning_allocations a join core.earnings g on g.org_id=a.org_id and g.id=a.earning_id left join core.sessions s on s.org_id=g.org_id and s.id=g.session_id
    left join core.event_assignments q on q.org_id=g.org_id and q.id=g.event_assignment_id left join core.events e on e.org_id=q.org_id and e.id=q.event_id
    where a.org_id=x.org_id and a.payment_id=x.id) t on true where x.org_id=p_org and x.id=p_id;
 when 'instructor_agreements' then
  select jsonb_build_object('format',x.format,'model',x.model,'valid_from',x.valid_from,'valid_until',x.valid_until,'currency',x.terms->>'currency',
    'rate_minor',(select string_agg(c->>'amount_minor',', ' order by n) from jsonb_array_elements(x.terms->'components') with ordinality z(c,n) where c?'amount_minor'),
    'rate_bps',(select string_agg(c->>'rate_bps',', ' order by n) from jsonb_array_elements(x.terms->'components') with ordinality z(c,n) where c?'rate_bps'))
  into v from core.instructor_agreements x where x.org_id=p_org and x.id=p_id;
 when 'instructor_offers' then select jsonb_build_object('state',x.state) into v from private.instructor_offers x where x.org_id=p_org and x.id=p_id;
 when 'lesson_requests' then
  select jsonb_build_object('state',x.state,'requested_start',x.requested_start,'duration_minutes',x.duration_minutes,'format',x.format,'instructor',private.audit_people(array_remove(array[x.preferred_instructor_id],null)),
   'offered_starts_at',(select min(a.starts_at) from core.request_alternatives a where a.org_id=x.org_id and a.center_id=x.center_id and a.request_id=x.id and a.state='offered'),
   'accepted_starts_at',coalesce((select s.starts_at from core.reservations v join core.sessions s on s.org_id=v.org_id and s.id=v.session_id where v.org_id=x.org_id and v.id=x.reservation_id),
    (select min(a.starts_at) from core.request_alternatives a where a.org_id=x.org_id and a.center_id=x.center_id and a.request_id=x.id and a.state='accepted')))
  into v from core.lesson_requests x where x.org_id=p_org and x.id=p_id;
 when 'reservations' then
  select jsonb_build_object('state',x.state,'mode',x.mode,
   'package',(select p.published_name from core.sales s join core.product_versions p on p.org_id=s.org_id and p.id=s.product_version_id where s.org_id=x.org_id and s.id=x.source_sale_id),
   'entitlement_state',(select a.state from core.entitlement_allocations a where a.org_id=x.org_id and a.reservation_id=x.id order by a.created_at desc,a.id desc limit 1))
  into v from core.reservations x where x.org_id=p_org and x.id=p_id;
 when 'waitlist_entries' then select jsonb_build_object('state',x.state) into v from core.waitlist_entries x where x.org_id=p_org and x.id=p_id;
 when 'seat_offers' then select jsonb_build_object('state',x.state,'expires_at',x.expires_at) into v from core.seat_offers x where x.org_id=p_org and x.id=p_id;
 when 'trial_offers' then select jsonb_build_object('state',x.state,'expires_at',x.expires_at) into v from core.trial_offers x where x.org_id=p_org and x.id=p_id;
 when 'leads' then
  select jsonb_build_object('state',x.state,'stage',coalesce(x.pipeline_stage_key,x.pipeline->>'stage'),'source',case when x.source in ('manual','phone','whatsapp','center','public','public_application') then x.source end,'assignee',private.audit_people(array_remove(array[x.assigned_person_id],null)))
  into v from core.leads x where x.org_id=p_org and x.id=p_id;
 when 'crm_activities' then
  select jsonb_build_object('kind',x.kind,'due_at',coalesce(x.followup_due_at,x.due_at),'completed_at',x.completed_at) into v from core.crm_activities x where x.org_id=p_org and x.id=p_id;
 when 'public_applications' then select jsonb_build_object('state',x.state) into v from core.public_applications x where x.org_id=p_org and x.id=p_id;
 when 'publications' then select jsonb_build_object('published',x.published) into v from core.publications x where x.org_id=p_org and x.id=p_id;
 when 'segments' then select jsonb_build_object('name',x.name,'state',x.state) into v from core.segments x where x.org_id=p_org and x.id=p_id;
 when 'automations' then
  select jsonb_build_object('name',x.name,'state',x.state,'trigger',x.trigger->>'kind','automation_action',x.action->>'kind') into v from core.automations x where x.org_id=p_org and x.id=p_id;
 when 'document_versions' then
  select jsonb_build_object('version_label',x.version_label,'effective_at',x.effective_at,'renewed_acceptance',(select bool_or(q.renewed_acceptance) from core.document_requirements q where q.org_id=x.org_id and q.document_version_id=x.id),
   'required_for',(select string_agg(distinct q.operation,', ') from core.document_requirements q where q.org_id=x.org_id and q.document_version_id=x.id))
  into v from core.document_versions x where x.org_id=p_org and x.id=p_id;
 when 'document_acceptances' then select jsonb_build_object('acceptance_context',x.context->>'gate') into v from core.document_acceptances x where x.org_id=p_org and x.id=p_id;
 when 'content_templates' then select jsonb_build_object('channel',x.channel,'language',x.language,'state',x.state) into v from private.content_templates x where x.org_id=p_org and x.id=p_id;
 when 'rooms' then select jsonb_build_object('name',x.name,'capacity',x.capacity,'location',nullif(x.location,''),'state',x.state) into v from core.rooms x where x.org_id=p_org and x.id=p_id;
 when 'availability_rules' then
  select jsonb_build_object('weekdays',array_to_string(x.weekdays,','),'local_start',left(x.local_start::text,5),'local_end',left(x.local_end::text,5),'valid_from',x.valid_from,'valid_until',x.valid_until,'state',x.state)
  into v from core.availability_rules x where x.org_id=p_org and x.id=p_id;
 when 'availability_exceptions' then
  select jsonb_build_object('starts_at',x.starts_at,'ends_at',x.ends_at,'state',x.state) into v from core.availability_exceptions x where x.org_id=p_org and x.id=p_id;
 when 'centers' then select jsonb_build_object('name',x.name,'timezone',x.timezone,'state',x.state) into v from core.centers x where x.org_id=p_org and x.id=p_id;
 when 'disciplines' then select jsonb_build_object('name',x.name,'state',x.state) into v from core.disciplines x where x.org_id=p_org and x.id=p_id;
 when 'center_disciplines' then select jsonb_build_object('state',x.state) into v from core.center_disciplines x where x.org_id=p_org and x.id=p_id;
 when 'role_assignments' then select jsonb_build_object('role',x.role,'state',x.state) into v from core.role_assignments x where x.org_id=p_org and x.id=p_id;
 when 'invitations' then select jsonb_build_object('state',x.state) into v from core.invitations x where x.org_id=p_org and x.id=p_id;
 when 'account_links' then select jsonb_build_object('state',x.state) into v from core.account_links x where x.org_id=p_org and x.id=p_id;
 when 'report_jobs' then
  select jsonb_build_object('report_kind',x.report_kind,'period_starts_at',x.filters#>>'{interval,starts_at}','period_ends_at',x.filters#>>'{interval,ends_at}') into v from core.report_jobs x where x.org_id=p_org and x.id=p_id;
 when 'organizations' then select jsonb_build_object('name',x.name,'state',x.state) into v from core.organizations x where x.id=p_org and x.id=p_id;
 when 'saas_subscriptions' then
  select jsonb_build_object('plan',p.name,'plan_period',p.period,'state',x.state,'period_end',x.period_end,'grace_until',x.grace_until,'cancel_at_period_end',x.cancel_at_period_end)
  into v from core.saas_subscriptions x join core.saas_plan_versions p on p.id=x.plan_version_id where x.org_id=p_org and x.id=p_id;
 when 'saas_change_requests' then
  select jsonb_build_object('plan',p.name,'plan_period',p.period,'state',x.state,'effective_at',x.effective_at) into v from core.saas_change_requests x join core.saas_plan_versions p on p.id=x.target_plan_id where x.org_id=p_org and x.id=p_id;
 else null;
 end case;
 return v;
end$function$;
