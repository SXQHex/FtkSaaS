-- XREQ-098 second slice: an audit row says what its operation changed. The old
-- and new values are read around the command, inside its own transaction, and
-- kept with the audit record under diff.facts.
begin;

-- People are kept by id and named when a row is read, so an erased or merged
-- person's name never stays in the audit record.
create function private.audit_people(p_ids uuid[]) returns jsonb language sql immutable security invoker set search_path='' as $$
 select case when cardinality(p_ids)>0 then jsonb_build_object('people',(select jsonb_agg(x order by x) from unnest(p_ids) x)) end
$$;

-- The shown fields of one record as they stand now. This list is the allowlist:
-- contacts, notes, document contents, tax numbers and secrets are not in it.
create function private.audit_row_state(p_org uuid,p_table text,p_id uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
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
  select jsonb_build_object('weekdays',array_to_string(x.weekdays,','),'local_start',left(x.local_start::text,5),'duration_minutes',x.duration_minutes,'starts_on',x.starts_on,'ends_on',x.ends_on)
  into v from core.program_versions x where x.org_id=p_org and x.id=p_id;
 when 'events' then
  select jsonb_build_object('name',e.name,'starts_at',e.starts_at,'ends_at',e.ends_at,'state',e.state,'published',e.published,'capacity',e.nominal,'capacity_maximum',e.maximum,
   'actual_started_at',e.actual_started_at,'attendance_state',e.attendance_state,'price_minor',e.terms->>'fee_minor','currency',e.terms->>'currency',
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
end$$;

-- The record a command is about to change. Most requests name it; the rest reach
-- it by its natural key. Commands that only add a record have none.
create function private.audit_prior_reference(op text,p_org uuid,p_center uuid,r jsonb) returns table(subject_table text,subject_id uuid)
language plpgsql stable security invoker set search_path='' as $$
declare who uuid;disc uuid;
begin
 if op in ('student_activate_v1','student_deactivate_v1','person_discipline_set_v1','class_assignment_set_v1') then who:=(r->>'person_id')::uuid;end if;
 if op in ('person_discipline_set_v1','center_discipline_set_v1') then disc:=(r->>'discipline_id')::uuid;end if;
 case
 when op in ('student_activate_v1','student_deactivate_v1') then
  return query select 'center_relationships'::text,x.id from core.center_relationships x where x.org_id=p_org and x.center_id=p_center and x.person_id=who and x.kind='student' order by (x.state='active') desc,x.created_at desc,x.id desc limit 1;
 when op='person_discipline_set_v1' then
  return query select 'person_disciplines'::text,x.id from core.person_disciplines x where x.org_id=p_org and x.center_id=p_center and x.person_id=who and x.discipline_id=disc and x.kind=r->>'kind' order by x.created_at desc,x.id desc limit 1;
 when op='center_discipline_set_v1' then
  return query select 'center_disciplines'::text,x.id from core.center_disciplines x where x.org_id=p_org and x.center_id=p_center and x.discipline_id=disc limit 1;
 when op='class_assignment_set_v1' then
  return query select 'class_assignments'::text,x.id from core.class_assignments x where x.org_id=p_org and x.class_id=(r->>'class_id')::uuid and x.person_id=who and x.duty=r->>'duty' limit 1;
 when op='negative_limit_set_v1' or r#>>'{change,kind}'='negative_limit' then
  return query select 'negative_limit_overrides'::text,x.id from core.negative_limit_overrides x where x.org_id=p_org and x.center_id=p_center
   and x.person_id=coalesce(r->>'person_id',r#>>'{change,person_id}')::uuid and x.discipline_id=coalesce(r->>'discipline_id',r#>>'{change,discipline_id}')::uuid limit 1;
 when op='program_apply_v1' then
  return query select 'program_versions'::text,x.id from core.program_versions x where x.org_id=p_org and x.center_id=p_center and x.class_id=(r->>'class_id')::uuid order by x.created_at desc,x.id desc limit 1;
 when op='content_catalog_save_v1' then
  return query select 'content_templates'::text,x.id from private.content_templates x where x.scope_key=r->>'scope_key' and x.code=r->>'code' and x.channel=r->>'channel' and x.language=r->>'language' order by x.revision desc,x.id desc limit 1;
 when op='subscription_renewal_set_v1' or op='saas_grace_extend_v1' then
  return query select 'saas_subscriptions'::text,x.id from core.saas_subscriptions x where x.org_id=p_org order by x.created_at desc,x.id desc limit 1;
 when op in ('organization_update_v1','organization_close_apply_v1','organization_reopen_v1','platform_organization_suspension_set_v1','settlement_delegation_set_v1','settlement_authority_set_v1') then return query select 'organizations'::text,p_org;
 when op in ('center_manager_revoke_v1','org_manager_revoke_v1') and r->>'person_id' is not null then
  return query select 'role_assignments'::text,x.id from core.role_assignments x where x.org_id=p_org and x.person_id=(r->>'person_id')::uuid and x.state='active'
   and case when op='org_manager_revoke_v1' then x.role='org_manager' else x.role='center_manager' and x.scope_center_id=p_center end order by x.created_at desc,x.id desc limit 1;
 when op='publication_set_v1' then
  return query select 'publications'::text,x.id from core.publications x where x.org_id=p_org and (x.session_id=(r->>'session_id')::uuid or x.event_id=(r->>'event_id')::uuid) limit 1;
 when op='event_registration_cancel_v1' and r->>'preparation_id' is not null then return query select 'event_payment_preparations'::text,(r->>'preparation_id')::uuid;
 when op='center_update_v1' then return query select 'centers'::text,p_center;
 else return query select a.subject_table,a.subject_id from private.audit_attempt_subject(op,r) a;
 end case;
end$$;

-- What a payment is worth after its corrections, and how it was paid.
create function private.audit_payment_state(p_org uuid,p_table text,p_id uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare root uuid;v jsonb;
begin
 if p_table='cash_movements' then
  with recursive up as (select x.id,x.previous_id from core.cash_movements x where x.org_id=p_org and x.id=p_id
   union all select x.id,x.previous_id from up join core.cash_movements x on x.org_id=p_org and x.id=up.previous_id) select id into root from up where previous_id is null limit 1;
  with recursive chain as (select x.* from core.cash_movements x where x.org_id=p_org and x.id=root
   union all select x.* from chain c join core.cash_movements x on x.org_id=p_org and x.center_id=c.center_id and x.previous_id=c.id)
  select jsonb_build_object('amount_minor',sum(case when x.kind in ('correction_out','refund') then -x.amount_minor else x.amount_minor end)::text,'currency',min(x.currency),
   'payment_method',(array_agg(x.payment->>'method' order by x.created_at desc,x.id desc) filter(where x.payment is not null and x.kind<>'correction_out'))[1]) into v from chain x;
 else
  with recursive up as (select x.id,x.previous_id from core.instructor_payments x where x.org_id=p_org and x.id=p_id
   union all select x.id,x.previous_id from up join core.instructor_payments x on x.org_id=p_org and x.id=up.previous_id) select id into root from up where previous_id is null limit 1;
  with recursive chain as (select x.* from core.instructor_payments x where x.org_id=p_org and x.id=root
   union all select x.* from chain c join core.instructor_payments x on x.org_id=p_org and x.previous_id=c.id)
  select jsonb_build_object('amount_minor',sum(case when x.direction='decrease' then -x.amount_minor else x.amount_minor end)::text,'currency',min(x.currency),
   'payment_method',(array_agg(x.payment_details->>'method' order by x.created_at desc,x.id desc) filter(where x.payment_details?'method'))[1]) into v from chain x;
 end if;
 return v;
end$$;

-- Values that stand beside the changed record: the debt a payment closes, the
-- package end a freeze moves, each member's attendance. Keys that start with #
-- count records; their fall is an effect of the command, not a field.
create function private.audit_side_state(op text,p_org uuid,p_center uuid,r jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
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
  select jsonb_build_object('#reservations_cancelled',count(*),'#credits_returned',(select coalesce(sum(a.quantity),0) from core.entitlement_allocations a join core.reservations q on q.org_id=a.org_id and q.id=a.reservation_id where a.org_id=p_org and q.session_id=(r->>'session_id')::uuid and a.state<>'released')) into v
  from core.reservations x where x.org_id=p_org and x.session_id=(r->>'session_id')::uuid and x.state='active';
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
end$$;

create function private.audit_state_diff(p_old jsonb,p_new jsonb) returns jsonb language sql immutable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('field',k,'old_value',nullif(p_old->k,'null'),'new_value',nullif(p_new->k,'null')) order by k),'[]')
 from (select jsonb_object_keys(coalesce(p_old,'{}')) k union select jsonb_object_keys(coalesce(p_new,'{}'))) keys
 where k not like '#%' and nullif(p_old->k,'null') is distinct from nullif(p_new->k,'null')
$$;

-- Records whose audit diff another procedure compares in full keep that diff.
create function private.audit_facts_kept(op text) returns boolean language sql immutable security invoker set search_path='' as $$
 select private.audit_operation_visibility(op)='shown' and op not in ('organization_create_v1','organization_delete_apply_v1','account_delete_apply_v1','platform_invoice_publish_v1','organization_billing_tax_set_v1',
  'event_actual_start_record_v1','event_actual_start_correct_v1','settings_update_v1','settings_reset_apply_v1')
$$;

-- Read before the command runs. An apply command carries only its preview, so
-- the stored preview request says what it is about.
create function private.audit_facts_before(op text,p_org uuid,p_center uuid,p_account uuid,r jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare source jsonb;ref record;
begin
 if not coalesce(private.audit_facts_kept(op),false) then return null;end if;
 if r#>>'{preview,id}' is not null then
  select c.request into source from private.p06_previews c where c.org_id=p_org and c.account_id=p_account and c.preview_id=(r#>>'{preview,id}')::uuid;
 end if;
 source:=coalesce(source,r);
 select * into ref from private.audit_prior_reference(op,p_org,p_center,source) limit 1;
 return jsonb_build_object('request',source,'table',ref.subject_table,'id',ref.subject_id,'row',private.audit_row_state(p_org,ref.subject_table,ref.subject_id),
  'side',private.audit_side_state(op,p_org,p_center,source));
end$$;

-- Read after the command ran, in the same transaction.
create function private.audit_facts(op text,p_org uuid,p_center uuid,p_before jsonb,p_table text,p_id uuid,p_diff jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare source jsonb:=p_before->'request';named record;old_row jsonb;new_row jsonb;side jsonb;changes jsonb;extra jsonb:='[]';effects jsonb:='{}';older uuid;n bigint;k text;
begin
 if p_before is null then return null;end if;
 select * into named from private.audit_named_subject(op,p_table,p_id,p_diff);
 new_row:=private.audit_row_state(p_org,named.subject_table,named.subject_id);
 if p_before->>'table'=named.subject_table then old_row:=nullif(p_before->'row','null');end if;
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
 if op in ('session_cancel_apply_v1','session_change_apply_v1') then
  -- UUIDv7 keys bound the read to the notifications of the last minutes.
  select count(distinct x.recipient_person_id) into n from core.notifications x
  where x.id>=(lpad(to_hex((extract(epoch from now()-interval '10 minutes')*1000)::bigint),12,'0')||'70008000000000000000')::uuid
   and x.org_id=p_org and x.created_at=now() and x.kind in ('session_cancelled_by_center','session_changed_for_participant');
  effects:=effects||jsonb_build_object('members_notified',n);
 end if;
 changes:=changes||extra;
 if changes='[]' and effects='{}' then return null;end if;
 return case when changes<>'[]' then jsonb_build_object('changes',changes) else '{}' end||case when effects<>'{}' then jsonb_build_object('effects',effects) else '{}' end;
end$$;

create function private.audit_with_facts(p_diff jsonb,p_facts jsonb) returns jsonb language sql immutable security invoker set search_path='' as $$
 select case when p_facts is null then p_diff else case when jsonb_typeof(p_diff)='object' then p_diff else '{}' end||jsonb_build_object('facts',p_facts) end
$$;

-- One stored value as the contract's scalar; people become their current names.
create function private.audit_shown_value(p_org uuid,v jsonb) returns jsonb language sql stable security invoker set search_path='' as $$
 select case jsonb_typeof(v)
  when 'object' then case when v?'people' then (select to_jsonb(left(string_agg(p.display_name,', ' order by p.display_name),200)) from (select distinct private.p07_person_root(p_org,(x#>>'{}')::uuid) id from jsonb_array_elements(v->'people') x) i
    join core.people p on p.org_id=p_org and p.id=i.id)
   -- A merged person keeps its own row; its name is the one that was merged away.
   when v?'merged' then (select to_jsonb(left(p.display_name,200)) from core.people p where p.org_id=p_org and p.id=(v->>'merged')::uuid) end
  when 'array' then to_jsonb(left((select string_agg(x#>>'{}',', ' order by n) from jsonb_array_elements(v) with ordinality z(x,n) where jsonb_typeof(x) in ('string','number','boolean')),200))
  when 'string' then to_jsonb(left(v#>>'{}',200))
  when 'number' then case when v#>>'{}' ~ '^-?[0-9]+$' then v else to_jsonb(v#>>'{}') end
  when 'boolean' then v end
$$;

-- Records written before this version kept their own before and after. Only the
-- allowlisted fields that both sides hold are shown; nothing else is guessed.
create function private.audit_saved_state(p_org uuid,p_table text,v jsonb) returns jsonb language sql stable security invoker set search_path='' as $$
 select case
  when jsonb_typeof(v) is distinct from 'object' or v->>'id' is null and p_table not in ('rooms','class_assignments','availability_rules') then '{}'
  when p_table='rooms' then jsonb_strip_nulls(jsonb_build_object('name',v->'name','state',v->'state','capacity',v->'capacity','location',nullif(v->>'location','')))
  when p_table='class_assignments' then jsonb_build_object('state',v->'state')
  when p_table='availability_rules' then jsonb_build_object('weekdays',(select string_agg(x,',' order by n) from jsonb_array_elements_text(case when jsonb_typeof(v->'weekdays')='array' then v->'weekdays' else '[]' end) with ordinality z(x,n)),
   'local_start',left(v->>'local_start',5),'local_end',left(v->>'local_end',5),'valid_from',v->'valid_from')||case when v?'valid_until' then jsonb_build_object('valid_until',v->'valid_until') else '{}' end
  when p_table='sales' then jsonb_build_object('state',v->'state','start_date',v->'start_date','end_date',v->'end_date',
   'package',(select p.published_name from core.product_versions p where p.org_id=p_org and p.id::text=v->>'product_version_id'))
  when p_table='sessions' then jsonb_build_object('starts_at',(v->>'starts_at')::timestamptz,'ends_at',(v->>'ends_at')::timestamptz,'capacity',v->'nominal','capacity_maximum',v->'maximum')
   ||case when v?'state' then jsonb_build_object('state',v->'state') else '{}' end
   ||case when jsonb_typeof(v->'resources')='array' then jsonb_build_object('room',(select string_agg(o.name,', ' order by o.name) from jsonb_array_elements(v->'resources') x join core.rooms o on o.org_id=p_org and o.id::text=x->>'id' where x->>'kind'='room')) else '{}' end
   ||case when jsonb_typeof(v->'assignments')='array' then jsonb_build_object('instructor',(select private.audit_people(array_agg(distinct (x->>'person_id')::uuid)) from jsonb_array_elements(v->'assignments') x where x->>'duty'='instructor')) else '{}' end
  else '{}' end
$$;

create function private.audit_saved_changes(e core.audit_events) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare b jsonb:=e.diff->'before';a jsonb:=e.diff->'after';older uuid;
begin
 -- A version never changes after it is written, so its predecessor can be read now.
 case e.subject_table
 when 'policy_versions' then select x.previous_id into older from core.policy_versions x where x.org_id=e.org_id and x.id=e.subject_id;
 when 'instructor_agreements' then select x.supersedes_id into older from core.instructor_agreements x where x.org_id=e.org_id and x.id=e.subject_id;
 when 'product_versions' then select x.id into older from core.product_versions c join core.product_versions x on x.org_id=c.org_id and x.product_id=c.product_id and (x.created_at,x.id)<(c.created_at,c.id)
   where c.org_id=e.org_id and c.id=e.subject_id order by x.created_at desc,x.id desc limit 1;
 else
  if jsonb_typeof(a)='array' then select x into a from jsonb_array_elements(a) x where x->>'id'=e.subject_id::text limit 1;end if;
  if jsonb_typeof(b)='array' then select x into b from jsonb_array_elements(b) x where x->>'id'=e.subject_id::text limit 1;end if;
  a:=private.audit_saved_state(e.org_id,e.subject_table,a);b:=private.audit_saved_state(e.org_id,e.subject_table,b);
  if a='{}' then return '[]';end if;
  return private.audit_state_diff((select coalesce(jsonb_object_agg(k,v),'{}') from jsonb_each(b) z(k,v) where a?k),a);
 end case;
 return private.audit_state_diff(private.audit_row_state(e.org_id,e.subject_table,older),private.audit_row_state(e.org_id,e.subject_table,e.subject_id));
end$$;

-- What one audit record changed, what it was worth and what it touched.
create function private.audit_event_details(p_org uuid,p_event uuid,p_known jsonb,p_finance boolean) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare e core.audit_events;facts jsonb;changes jsonb;fresh jsonb:='[]';amount jsonb;effects jsonb;h private.frontend_settings_history;named record;q jsonb;
begin
 select * into e from core.audit_events a where a.org_id=p_org and a.id=p_event;
 if e.id is null then return jsonb_build_object('diff',null,'amount',null,'effects',null);end if;
 facts:=e.diff->'facts';effects:=facts->'effects';q:=e.diff->'quote';
 select * into named from private.audit_named_subject(e.action,e.subject_table,e.subject_id,e.diff);
 if e.action in ('settings_update_v1','settings_reset_apply_v1') then
  select * into h from private.frontend_settings_history x where x.operation_id=e.operation_id;
  -- Contact and billing values and nested templates are named without their content.
  select coalesce(jsonb_agg(case when k ~ '(email|phone|address|billing|url|description|directions|security|consent)' or jsonb_typeof(coalesce(nullif(h.after_values->k,'null'),h.before_values->k)) in ('object','array')
    then jsonb_build_object('field',k,'old_value',null,'new_value',null)
    else jsonb_build_object('field',k,'old_value',h.before_values->k,'new_value',h.after_values->k) end order by k),'[]') into fresh
  from (select jsonb_object_keys(h.before_values) k union select jsonb_object_keys(h.after_values)) keys where h.before_values->k is distinct from h.after_values->k;
 elsif facts is not null then fresh:=coalesce(facts->'changes','[]');
 elsif jsonb_typeof(e.diff->'changes')='array' then fresh:=e.diff->'changes';
 else
  -- Worker records have no command around them; their single step is known.
  case e.action
  when 'seat_offer_issue_v1' then
   select jsonb_build_array(jsonb_build_object('field','state','old_value',null,'new_value','active'),jsonb_build_object('field','expires_at','old_value',null,'new_value',x.expires_at)) into fresh from core.seat_offers x where x.org_id=p_org and x.id=e.subject_id and e.subject_table='seat_offers';
  when 'seat_offer_expire_v1' then if e.subject_table='seat_offers' then fresh:=jsonb_build_array(jsonb_build_object('field','state','old_value','active','new_value','expired'));end if;
  when 'request_expire_v1' then fresh:=jsonb_build_array(jsonb_build_object('field','state','old_value',null,'new_value','expired'));
  when 'platform_organization_suspension_set_v1' then
   if jsonb_typeof(e.diff->'platform_suspended')='boolean' then fresh:=jsonb_build_array(jsonb_build_object('field','platform_suspended','old_value',not (e.diff->>'platform_suspended')::boolean,'new_value',e.diff->'platform_suspended'));end if;
  when 'subscription_upgrade_quote_v1' then
   select jsonb_build_array(jsonb_build_object('field','plan','old_value',a.name,'new_value',b.name),jsonb_build_object('field','plan_period','old_value',a.period,'new_value',b.period)) into fresh
   from core.saas_quotes x join core.saas_plan_versions a on a.id=x.from_plan_id join core.saas_plan_versions b on b.id=x.to_plan_id where e.subject_table='saas_quotes' and x.org_id=p_org and x.id=e.subject_id;
  when 'subscription_boundary_apply_v1' then
   select jsonb_build_array(jsonb_build_object('field','plan','old_value',(select p.name from core.saas_plan_versions p where p.id::text=e.diff->>'old_plan_id'),
    'new_value',(select p.name from core.saas_change_requests c join core.saas_plan_versions p on p.id=c.target_plan_id where c.org_id=p_org and c.id::text=e.diff->>'change_id'))) into fresh;
  else fresh:=private.audit_saved_changes(e);end case;
  fresh:=coalesce(fresh,'[]');
 end if;
 if e.diff?'student_credit_added_minor' then
  fresh:=fresh||jsonb_build_array(jsonb_build_object('field','credit_added_minor','old_value',null,'new_value',e.diff->'student_credit_added_minor'),jsonb_build_object('field','debt_reduction_minor','old_value',null,'new_value',e.diff->'remaining_removed_minor'),
   jsonb_build_object('field','currency','old_value',null,'new_value',e.diff->'currency'));
 end if;
 if q->>'calculated_minor' is not null then
  fresh:=fresh||coalesce((select jsonb_agg(jsonb_build_object('field',k.f,'old_value',null,'new_value',q->k.f) order by k.f) from (values ('debt_reduction_minor'),('credit_added_minor')) k(f) where q->>k.f is not null),'[]')
   ||case when e.action='sale_change_apply_v1' then jsonb_build_array(jsonb_build_object('field','refund_minor','old_value',null,'new_value',q->'calculated_minor')) else '[]' end;
  if e.action<>'sale_change_apply_v1' then amount:=jsonb_build_object('amount_minor',q->>'calculated_minor','currency',q->>'currency','method',null);end if;
 end if;
 fresh:=coalesce((select jsonb_agg(jsonb_build_object('field',split_part(x->>'field',':',1),'old_value',private.audit_shown_value(p_org,x->'old_value'),'new_value',private.audit_shown_value(p_org,x->'new_value'))
   ||case when x->>'field' like 'attendance\_result:%' then jsonb_build_object('label',(select p.display_name from core.people p where p.org_id=p_org and p.id=private.p07_person_root(p_org,split_part(x->>'field',':',2)::uuid)))
     when x->>'field' like 'permission:%' then jsonb_build_object('label',split_part(x->>'field',':',2)) else '{}' end order by n)
  from jsonb_array_elements(fresh) with ordinality z(x,n)),'[]');
 -- The published fields keep their place; a value read around the command
 -- replaces the older form of the same field.
 changes:=coalesce((select jsonb_agg(z.x order by z.place,z.part,z.n) from (
   select k.x,k.n,0 part,min(k.n) over (partition by k.x->>'field') place from jsonb_array_elements(coalesce(p_known->'changes','[]')) with ordinality k(x,n)
    where not exists(select 1 from jsonb_array_elements(fresh) y where y->>'field'=k.x->>'field')
   union all select f.x,f.n,1,coalesce((select min(k.n) from jsonb_array_elements(coalesce(p_known->'changes','[]')) with ordinality k(x,n) where k.x->>'field'=f.x->>'field'),2147483647)
    from jsonb_array_elements(fresh) with ordinality f(x,n)) z),'[]');
 if amount is null then case
  when e.action in ('sale_apply_v1','sale_renew_apply_v1','sale_change_apply_v1') then select jsonb_build_object('amount_minor',x.net_minor::text,'currency',x.currency,'method',null) into amount from core.sales x where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='cash_movements' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',x.currency,'method',x.payment->>'method') into amount from core.cash_movements x where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='debt_adjustments' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',d.currency,'method',null) into amount from core.debt_adjustments x join core.debts d on d.org_id=x.org_id and d.id=x.debt_id where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='student_credit_movements' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',x.currency,'method',null) into amount from core.student_credit_movements x where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='instructor_payments' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',x.currency,'method',x.payment_details->>'method') into amount from core.instructor_payments x where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='event_registrations' and e.action='event_register_v1' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',x.currency,'method',null) into amount from core.event_registrations x where x.org_id=p_org and x.id=e.subject_id and x.currency is not null;
  when e.action='event_registration_cancel_v1' then if (e.diff->>'student_credit_added_minor')::bigint>0 then amount:=jsonb_build_object('amount_minor',e.diff->>'student_credit_added_minor','currency',e.diff->>'currency','method',null);end if;
  when e.subject_table='saas_quotes' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',x.currency,'method',null) into amount from core.saas_quotes x where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='event_payment_preparations' then select jsonb_build_object('amount_minor',d.amount_minor::text,'currency',d.currency,'method',null) into amount from core.event_payment_preparations x join core.debts d on d.org_id=x.org_id and d.id=x.debt_id where x.org_id=p_org and x.id=e.subject_id;
  when e.subject_table='saas_payment_verifications' then select jsonb_build_object('amount_minor',x.amount_minor::text,'currency',x.currency,'method',null) into amount from core.saas_payment_verifications x where x.org_id=p_org and x.id=e.subject_id;
  when named.subject_table='settlement_requests' then select jsonb_build_object('amount_minor',x.proposal->>'amount_minor','currency',x.currency,'method',null) into amount from private.settlement_requests x where x.org_id=p_org and x.id=named.subject_id and x.proposal->>'amount_minor' is not null;
  else null;end case;end if;
 if e.subject_table='import_jobs' and e.action='import_apply_v1' or e.action='import_rows_process_v1' and e.diff->>'phase'='apply' then
  select jsonb_build_object('rows_applied',count(*) filter(where x.state='applied'),'rows_failed',count(*) filter(where x.state='failed'),'rows_skipped',count(*) filter(where x.state not in ('applied','failed'))) into effects
  from core.import_rows x join core.import_jobs j on j.org_id=x.org_id and j.id=x.job_id where x.org_id=p_org and x.center_id=j.center_id and x.job_id=e.subject_id having count(*)>0;
 end if;
 if not p_finance then
  -- Staff without finance.read keep the row; list prices are not payments.
  amount:=null;
  changes:=coalesce((select jsonb_agg(x order by n) from jsonb_array_elements(changes) with ordinality z(x,n) where x->>'field'='price_minor' or x->>'field' !~ '(minor|bps)$' and x->>'field'<>'payment_method'
    and (x->>'field'<>'currency' or exists(select 1 from jsonb_array_elements(changes) y where y->>'field'='price_minor'))),'[]');
 end if;
 return jsonb_build_object('diff',case when changes<>'[]' then jsonb_build_object('changes',changes) end,'amount',amount,'effects',effects);
end$$;

do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 a:=' audit_delta jsonb; audit_recorded_at timestamptz;';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 command declaration anchor';end if;
 b:=replace(b,a,' audit_delta jsonb; audit_recorded_at timestamptz; audit_before jsonb;');
 a:=' if perm_code=''settings.access'' and not mutable and private.is_settings_read_operation(p_operation) then';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 command start anchor';end if;
 b:=replace(b,a,' if mutable and org is not null then audit_before:=private.audit_facts_before(p_operation,org,center,actor.id,r);end if;'||chr(10)||a);
 a:='operation_id,audit_delta,coalesce(audit_recorded_at,now()));end if;';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 command record anchor';end if;
 b:=replace(b,a,'operation_id,private.audit_with_facts(audit_delta,private.audit_facts(p_operation,org,center,audit_before,subject,record_id,audit_delta)),coalesce(audit_recorded_at,now()));end if;');
 execute b;
end
$patch$;

do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 a:='to_jsonb(x.item)||jsonb_build_object(''subject_context'',private.audit_subject_context(p_org,x.label_table,x.label_id))';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 audit list anchor';end if;
 execute replace(b,a,a||'||case when (to_jsonb(x.item)->>''result'')=''recorded'' then private.audit_event_details(p_org,x.id,to_jsonb(x.item)->''diff'',finance) else ''{"amount":null,"effects":null}'' end');
 b:=pg_get_functiondef('private.tracking_directory(jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[])'::regprocedure);
 a:='when x.kind=''automation_run'' then manager and (x.extra#>>''{automation_run,retry_available_count}'')::int>0 else false end) item';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 operations list anchor';end if;
 b:=replace(b,a,replace(a,' item','')||'||coalesce(audited.details,''{"diff":null,"amount":null,"effects":null,"reason":null}'') item');
 a:=' left join core.people sp on sp.org_id=p_org and sp.id=private.p07_person_root(p_org,l.person_id)
  left join core.people ap';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 operations record anchor';end if;
 -- The operations list describes a command with its own audit record.
 execute replace(b,a,' left join lateral (select private.audit_event_details(p_org,e.id,case when k.v is not null then jsonb_build_object(''changes'',k.v) end,finance)||jsonb_build_object(''reason'',coalesce(e.reason,e.diff#>>''{request,reason}'')) details
   from core.audit_events e cross join lateral (select private.audit_detail_changes(p_org,e.action,e.subject_table,e.subject_id,e.diff) v) k where e.org_id=p_org and e.id=b.audit_event_id) audited on true
 '||a);
end
$patch$;

do $grants$
declare f regprocedure;
begin
 foreach f in array array['private.audit_people(uuid[])','private.audit_row_state(uuid,text,uuid)','private.audit_prior_reference(text,uuid,uuid,jsonb)','private.audit_payment_state(uuid,text,uuid)','private.audit_side_state(text,uuid,uuid,jsonb)',
  'private.audit_state_diff(jsonb,jsonb)','private.audit_facts_kept(text)','private.audit_facts_before(text,uuid,uuid,uuid,jsonb)','private.audit_facts(text,uuid,uuid,jsonb,text,uuid,jsonb)','private.audit_with_facts(jsonb,jsonb)',
  'private.audit_shown_value(uuid,jsonb)','private.audit_saved_state(uuid,text,jsonb)','private.audit_saved_changes(core.audit_events)','private.audit_event_details(uuid,uuid,jsonb,boolean)']::regprocedure[] loop
  execute format('revoke all on function %s from public,anon,authenticated',f);
  execute format('grant execute on function %s to service_role',f);
 end loop;
end
$grants$;
commit;
