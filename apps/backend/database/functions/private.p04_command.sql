CREATE OR REPLACE FUNCTION private.p04_command(op text, r jsonb, org uuid, center uuid, actor uuid, account uuid, operation uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare student_usage bigint;l core.leads;a core.crm_activities;o core.trial_offers;pv core.product_versions;pub core.publications;app core.public_applications;cfg private.p04_trial_configuration;
 pid uuid:=private.new_id(ids,2);ver bigint:=1;subject text:='leads';target uuid;assigned uuid;limit_n bigint;policy uuid;sid uuid;terms jsonb;due timestamptz;new_person uuid;
begin
 if op='crm_activity_save_v1' and r->>'person_id' is not null then return private.p05_person_activity(r,org,center,actor,operation,ids);end if;
 if op='public_application_review_v1' then
  if exists(select 1 from core.public_applications where org_id=org and id=(r->>'application_id')::uuid and (crm_form_id is not null or import_row_id is not null)) then return private.crm_application_review(r,org,center,actor,ids);end if;
  if r->>'action'='assign_center' or r ? 'target_center_id' then perform private.fail('VALIDATION_FAILED');end if;
  if r ? 'expected_version' and (select version from core.public_applications where org_id=org and id=(r->>'application_id')::uuid) is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 end if;
 if op='crm_followup_list_v1' then return jsonb_build_object('data',private.p04_followups_page(r,org,center,actor),'primary_id',org,'subject','people');end if;
 if op='leads_list_v1' then return jsonb_build_object('data',private.p04_leads_page(op,r,org,center,actor),'primary_id',org,'subject','leads');end if;
 if op='lead_save_v1' then
  target:=(r->>'person_id')::uuid;
  if not exists(select 1 from core.people where org_id=org and id=target and state='active') or not (exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and state='active') or (exists(select 1 from private.person_origins where org_id=org and center_id=center and person_id=target) and not exists(select 1 from private.person_center_relationships where org_id=org and person_id=target))) then perform private.fail('NOT_FOUND');end if;
  if not exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and kind in ('student','candidate') and state='active') then
   insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at) values(private.new_id(ids,28),org,center,target,'candidate','active',clock_timestamp());
  end if;
  assigned:=(r->>'assigned_to')::uuid;
  if not private.is_manager(org,actor,center) then assigned:=actor;end if;
  if assigned is not null and not (private.is_manager(org,assigned,center) or private.staff_grant(org,assigned,center,'crm.daily')) then perform private.fail('FORBIDDEN');end if;
  if r->>'lead_id' is null then
   if r ? 'expected_version' then perform private.fail('VALIDATION_FAILED');end if;
   if exists(select 1 from core.leads where org_id=org and center_id=center and person_id=target and state='open') then perform private.fail('INVALID_STATE_TRANSITION');end if;
   insert into core.leads(id,org_id,center_id,person_id,source,interest,assigned_person_id,state) values(pid,org,center,target,r->>'source',r->>'interest',assigned,'open');
  else
   select * into l from core.leads where org_id=org and center_id=center and id=(r->>'lead_id')::uuid for update;
   if l.person_id<>target then perform private.fail('VALIDATION_FAILED');end if;
   if l.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
   if not private.p04_can_lead(org,center,actor,l.assigned_person_id) then perform private.fail('FORBIDDEN');end if;
   if l.state<>'open' then perform private.fail('INVALID_STATE_TRANSITION');end if;
   pid:=l.id;update core.leads set source=r->>'source',interest=r->>'interest',assigned_person_id=assigned,version=version+1 where id=pid returning version into ver;
  end if;
  if r?'pipeline' then
   update core.leads set pipeline=private.crm_pipeline_resolve(org,center,r->'pipeline') where id=pid and org_id=org and center_id=center;
  end if;
 elsif op='crm_activity_save_v1' then
  select * into l from core.leads where org_id=org and center_id=center and id=(r->>'lead_id')::uuid for update;
  if not private.p04_can_lead(org,center,actor,l.assigned_person_id) then perform private.fail('FORBIDDEN');end if;
  if l.state<>'open' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if r->>'activity_id' is null then
   if r ? 'expected_version' then perform private.fail('VALIDATION_FAILED');end if;
   insert into core.crm_activities(id,org_id,center_id,lead_id,kind,due_at,outcome,note,completed_at) values(pid,org,center,l.id,r->>'kind',(r->>'due_at')::timestamptz,r->>'outcome',r->>'note',case when r->>'kind' in ('contact','outcome') then clock_timestamp() end);
  else
   select * into a from core.crm_activities where org_id=org and center_id=center and lead_id=l.id and id=(r->>'activity_id')::uuid for update;
   if not found then perform private.fail('NOT_FOUND');end if;
   if a.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
   pid:=a.id;update core.crm_activities set kind=r->>'kind',due_at=(r->>'due_at')::timestamptz,outcome=r->>'outcome',note=r->>'note',completed_at=case when r->>'kind' in ('contact','outcome') then coalesce(completed_at,clock_timestamp()) end,version=version+1 where id=pid returning version into ver;
  end if;
  if r->>'kind' in ('contact','outcome') and a.completed_at is null then update core.leads set last_meaningful_contact_at=clock_timestamp(),version=version+1 where id=l.id;end if;
  subject:='crm_activities';
 elsif op='lead_convert_v1' then
  select * into l from core.leads where org_id=org and center_id=center and id=(r->>'lead_id')::uuid for update;
  if not private.p04_can_lead(org,center,actor,l.assigned_person_id) then perform private.fail('FORBIDDEN');end if;
  if l.state<>'open' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  target:=l.person_id;
  if not exists(select 1 from core.people where org_id=org and id=target and state='active') then perform private.fail('NOT_FOUND');end if;
  if not exists(select 1 from private.person_center_relationships where org_id=org and person_id=target and kind='student' and state='active') then
   limit_n:=private.plan_limit(org,'active_students');if limit_n is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
   select count(distinct person_id) into student_usage from private.person_center_relationships
   where org_id=org and kind='student' and state='active';
   if student_usage>=limit_n then perform private.fail_plan_limit('active_students',student_usage,limit_n);end if;
  end if;
  if not exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and kind='student' and state='active') then
   insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at) values(private.new_id(ids,21),org,center,target,'student','active',clock_timestamp());
  end if;
  update core.center_relationships set state='inactive',ended_at=clock_timestamp(),version=version+1 where org_id=org and center_id=center and person_id=target and kind='candidate' and state='active';
  pid:=l.id;update core.leads set state='converted',version=version+1 where id=pid returning version into ver;
 elsif op='trial_offer_create_v1' then
  select * into l from core.leads where org_id=org and center_id=center and id=(r->>'lead_id')::uuid for update;
  if not private.p04_can_lead(org,center,actor,l.assigned_person_id) then perform private.fail('FORBIDDEN');end if;
  if l.state<>'open' then perform private.fail('OFFER_UNAVAILABLE');end if;
  select * into cfg from private.p04_trial_configuration where org_id=org and center_id=center and product_version_id=(r->>'product_version_id')::uuid and enabled;
  if not found then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  select v.* into pv from core.product_versions v where v.org_id=org and v.center_id=center and v.id=cfg.product_version_id and v.effective_at<=clock_timestamp();
  if not found or not exists(select 1 from core.products where org_id=org and id=pv.product_id and state='active') then perform private.fail('OFFER_UNAVAILABLE');end if;
  perform private.p04_trial_limit(org,center,l.person_id);
  sid:=(r->>'session_id')::uuid;
  if sid is not null then perform private.p04_trial_session(org,center,l.person_id,pv.id,sid);perform private.capacity_check(org,sid,r->>'booking_category',false);end if;
  insert into core.trial_offers(id,org_id,center_id,lead_id,product_version_id,session_id,state,expires_at,terms_snapshot)
  values(pid,org,center,l.id,pv.id,sid,'active',least(clock_timestamp()+make_interval(mins=>cfg.offer_minutes),coalesce((select starts_at from core.sessions where org_id=org and id=sid),'infinity'::timestamptz)),jsonb_build_object('price_minor',pv.price_minor::text,'currency',pv.currency,'product_version_id',pv.id));
  update core.trial_offers set booking_category=r->>'booking_category' where org_id=org and id=pid;
  subject:='trial_offers';
 elsif op='trial_registration_confirm_v1' then
  select * into o from core.trial_offers where org_id=org and center_id=center and id=(r->>'offer_id')::uuid for update;
  if o.state<>'active' or o.expires_at<=clock_timestamp() or o.session_id is null then perform private.fail('OFFER_UNAVAILABLE');end if;
  select * into l from core.leads where org_id=org and center_id=center and id=o.lead_id for update;
  if not private.p04_can_lead(org,center,actor,l.assigned_person_id) then perform private.fail('FORBIDDEN');end if;
  if l.state<>'open' then perform private.fail('OFFER_UNAVAILABLE');end if;
  -- Exclude this promise from its live cap before replacing it with a use.
  update core.trial_offers set state='accepted' where id=o.id;
  perform private.p04_trial_limit(org,center,l.person_id);
  if not exists(select 1 from private.p04_trial_configuration where org_id=org and center_id=center and product_version_id=o.product_version_id and enabled) then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  perform private.p04_trial_session(org,center,l.person_id,o.product_version_id,o.session_id,o.id);
  perform private.capacity_check(org,o.session_id,o.booking_category,false);
  select p.id into policy from private.policy_at(org,center,case when (select format from core.sessions where id=o.session_id)='private' then 'student_cancel_private' else 'student_cancel_group' end,clock_timestamp()) p;
  if policy is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  insert into core.reservations(id,org_id,center_id,session_id,person_id,mode,state,policy_version_id,trial_offer_id,booking_obligation)
  values(private.new_id(ids,22),org,center,o.session_id,l.person_id,'flexible','active',policy,o.id,
  jsonb_build_object('captured_at',clock_timestamp(),'policies',private.lesson_policy_ids(org,center),'limits',private.lesson_limits(org,center,l.person_id,(select discipline_id from core.sessions where id=o.session_id)),'blocked_policy',(select p.value from private.policy_at(org,center,'participation_block_credit',clock_timestamp()) p),'debt_participation',coalesce((select (p.value->>'value')::bool from private.policy_at(org,center,'debt_participation',clock_timestamp()) p),false)));
  if (o.terms_snapshot->>'price_minor')::bigint>0 then
   -- Paid trials require an existing separately authorized purchase; CRM creates no sale/debt/cash.
   select s.id into target from core.sales s where s.org_id=org and s.person_id=l.person_id and s.product_version_id=o.product_version_id and s.state='active' and private.available_for(org,s.id,(select starts_at from core.sessions where id=o.session_id))>=1 order by s.valid_until nulls last,s.created_at,s.id limit 1;
   if target is null then perform private.fail('ENTITLEMENT_UNAVAILABLE');end if;
   target:=private.reserve_right(org,l.person_id,target,o.session_id,null,null,private.new_id(ids,22),operation,ids,30);
   if not exists(select 1 from core.sales where org_id=org and id=target and product_version_id=o.product_version_id) then perform private.fail('ENTITLEMENT_UNAVAILABLE');end if;
   update core.reservations set source_sale_id=target where id=private.new_id(ids,22);
  end if;
  update core.reservations set booking_category=o.booking_category where org_id=org and id=private.new_id(ids,22);
  perform private.p01_request_documents(org,private.new_id(ids,22));
  insert into core.trial_usages(id,org_id,person_id,offer_id,session_id) values(private.new_id(ids,23),org,l.person_id,o.id,o.session_id);
  pid:=o.id;update core.trial_offers set version=version+1 where id=pid returning version into ver;subject:='trial_offers';
 elsif op='publication_set_v1' then
  select * into pub from core.publications where org_id=org and center_id=center and ((r->>'session_id' is not null and session_id=(r->>'session_id')::uuid) or (r->>'event_id' is not null and event_id=(r->>'event_id')::uuid)) for update;
  if pub.id is null and r ? 'expected_version' then perform private.fail('VALIDATION_FAILED');end if;
  if pub.id is not null and pub.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  terms:=coalesce(r->'public_details',pub.public_details);
  if (r->>'published')::bool and terms is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  if r->>'session_id' is not null and not exists(select 1 from core.sessions where org_id=org and id=(r->>'session_id')::uuid and state='planned') then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if r->>'event_id' is not null and not exists(select 1 from core.events where org_id=org and id=(r->>'event_id')::uuid and state='published') then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if pub.id is null then insert into core.publications(id,org_id,center_id,slug,session_id,event_id,published,public_details) values(pid,org,center,org::text,(r->>'session_id')::uuid,(r->>'event_id')::uuid,(r->>'published')::bool,terms);
  else pid:=pub.id;update core.publications set published=(r->>'published')::bool,public_details=terms,version=version+1 where id=pid returning version into ver;end if;
  subject:='publications';
 elsif op='public_application_review_v1' then
  select * into app from core.public_applications where org_id=org and center_id=center and id=(r->>'application_id')::uuid for update;
  if app.state<>'pending' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if r->>'action'='close' then
   if r->>'person_id' is not null then perform private.fail('VALIDATION_FAILED');end if;
   update core.public_applications set state='closed',version=version+1 where id=app.id returning version into ver;
  else
   if r->>'action'='match_existing' then
    target:=(r->>'person_id')::uuid;
    if target is null or not exists(select 1 from core.people where org_id=org and id=target and state='active') or not exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and state='active') then perform private.fail('NOT_FOUND');end if;
   else
    if r->>'person_id' is not null then perform private.fail('VALIDATION_FAILED');end if;
    -- Do not silently create a second identity for a known contact, nor update old contact data.
    if exists(select 1 from core.person_contacts where org_id=org and lower(btrim(value))=lower(btrim(app.target_contact))) then perform private.fail('ACCOUNT_LINK_CONFLICT');end if;
    target:=private.new_id(ids,24);insert into core.people(id,org_id,display_name,state) values(target,org,app.target_contact,'active');
    insert into core.person_contacts(id,org_id,person_id,kind,value) values(private.new_id(ids,25),org,target,'email',app.target_contact);
   end if;
   if not exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=target and kind in ('candidate','student') and state='active') then
    insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at) values(private.new_id(ids,26),org,center,target,'candidate','active',clock_timestamp());
   end if;
   if private.current_plan_name(org)<>'starter' and not exists(select 1 from core.leads where org_id=org and center_id=center and person_id=target and state='open') then
    insert into core.leads(id,org_id,center_id,person_id,source,interest,state) values(private.new_id(ids,27),org,center,target,'public_application',app.publication_id::text,'open');
   end if;
   update core.public_applications set person_id=target,state='reviewed',version=version+1 where id=app.id returning version into ver;
  end if;
  pid:=app.id;subject:='public_applications';
 else perform private.fail('NOT_FOUND');end if;
 return jsonb_build_object('primary_id',pid,'version',ver,'subject',subject);
end$function$;
