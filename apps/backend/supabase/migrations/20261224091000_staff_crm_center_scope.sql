-- Staff read every lead in their center, act on their own and unassigned
-- leads, and only read a lead assigned to someone else.
begin;

create function private.p04_can_read_lead(org uuid,center uuid,actor uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select private.is_manager(org,actor,center) or private.staff_read_grant(org,actor,center,'crm.read')
$$;

create or replace function private.p04_can_lead(org uuid,center uuid,actor uuid,assigned uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select private.is_manager(org,actor,center)
  or ((assigned is null or assigned=actor) and private.staff_grant(org,actor,center,'crm.daily'))
$$;

-- Reads share this gate; p04_access keeps guarding the commands.
create function private.p04_read_access(op text,r jsonb,org uuid,center uuid,actor uuid) returns void
language plpgsql stable security invoker set search_path='' as $$
declare lead_center uuid;
begin
 if op='crm_activity_save_v1' and r->>'person_id' is not null then perform private.p05_person_activity_access(org,center,actor,r);return;end if;
 if op='public_application_review_v1' then perform private.crm_application_access(r,org,center,actor);return;end if;
 if op='publication_set_v1' then
  if not private.is_manager(org,actor,center) then perform private.fail('FORBIDDEN');end if;return;
 end if;
 if center is null then perform private.fail('VALIDATION_FAILED');end if;
 if not private.p04_can_read_lead(org,center,actor) then perform private.fail('FORBIDDEN');end if;
 if private.is_manager(org,actor,center) then return;end if;
 if op='trial_registration_confirm_v1' then
  select o.center_id into lead_center from core.trial_offers o where o.org_id=org and o.id=(r->>'offer_id')::uuid;
 else select l.center_id into lead_center from core.leads l where l.org_id=org and l.id=(r->>'lead_id')::uuid;end if;
 if lead_center<>center then perform private.fail('FORBIDDEN');end if;
 -- CRM does not confer the separate student activation permission.
 if op='lead_convert_v1' and not private.staff_grant(org,actor,center,'person.activate') then perform private.fail('FORBIDDEN');end if;
end$$;

revoke all on function private.p04_can_read_lead(uuid,uuid,uuid),private.p04_read_access(text,jsonb,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.p04_can_read_lead(uuid,uuid,uuid),private.p04_read_access(text,jsonb,uuid,uuid,uuid) to service_role;

do $patch$
declare change record;target regprocedure;body text;
begin
 for change in select * from (values
  ('p04_access',
   $a$private.is_manager(org,actor,c.id) or private.staff_grant(org,actor,c.id,'crm.daily')$a$,
   $b$private.p04_can_read_lead(org,c.id,actor)$b$),
  ('p04_access',
   $a$ if op='trial_registration_confirm_v1' then$a$,
   $b$ if op in ('leads_list_v1','crm_followup_list_v1') then
  if not private.p04_can_read_lead(org,center,actor) then perform private.fail('FORBIDDEN');end if;return;
 end if;
 if op='trial_registration_confirm_v1' then$b$),
  ('p04_access',
   $a$ if l.id is not null then
$a$,
   $b$ if l.id is not null then
  if l.center_id<>center and not private.is_manager(org,actor,center) then perform private.fail('FORBIDDEN');end if;
$b$),
  ('execute_operation',
   $a$perform private.p04_access(r->>'operation',r||(r#>'{selector,key}'),org,center,person);$a$,
   $b$perform private.p04_read_access(r->>'operation',r||(r#>'{selector,key}'),org,center,person);$b$),
  ('p04_management',
   $a$perform private.p04_access(op,r||k,org,center,actor);$a$,
   $b$perform private.p04_read_access(op,r||k,org,center,actor);$b$),
  ('p04_management',
   $a$coalesce(private.p04_can_lead(org,center,actor,l.assigned_person_id),false)$a$,
   $b$private.p04_can_read_lead(org,center,actor)$b$),
  ('crm_discovery_page',
   $a$perform private.p04_access(op,r||k,p_org,p_center,p_actor);$a$,
   $b$perform private.p04_read_access(op,r||k,p_org,p_center,p_actor);$b$),
  ('crm_visible_leads',
   $a$coalesce(private.p04_can_lead(p_org,l.center_id,p_actor,l.assigned_person_id),false)$a$,
   $b$private.p04_can_read_lead(p_org,l.center_id,p_actor)$b$),
  ('crm_followup_rows',
   $a$coalesce(private.p04_can_lead(p_org,p_center,p_actor,coalesce(fa.assigned_person_id,l.assigned_person_id)),false)$a$,
   $b$private.p04_can_read_lead(p_org,p_center,p_actor)$b$),
  ('crm_application_access',
   $a$private.staff_grant(org,actor,c,'crm.daily')$a$,
   $b$private.staff_read_grant(org,actor,c,'crm.read')$b$),
  -- Reading an application is not a pending task of a person who cannot do CRM work.
  ('management_work_allowed',
   $a$perform private.crm_application_access(r,org,center,actor);$a$,
   $b$perform private.crm_application_access(r,org,center,actor);
  if not (private.is_org_reader(org,actor) or private.is_manager(org,actor,center) or private.staff_grant(org,actor,center,'crm.daily')) then return false;end if;$b$),
  ('p04_followups_page',
   $a$(l.assigned_person_id=actor and private.staff_grant(org,actor,x.center_id,'crm.daily'))$a$,
   $b$(l.id is not null and private.staff_read_grant(org,actor,x.center_id,'crm.read'))$b$),
  ('p05_activity_page',
   $a$(private.p07_same_person(org,l.assigned_person_id,actor) and private.staff_grant(org,actor,a.center_id,'crm.daily'))$a$,
   $b$(l.id is not null and private.staff_read_grant(org,actor,a.center_id,'crm.read'))$b$),
  -- The lead may gain an owner between the gate and its row lock.
  ('p04_command',
   $a$   if l.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
$a$,
   $b$   if l.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
   if not private.p04_can_lead(org,center,actor,l.assigned_person_id) then perform private.fail('FORBIDDEN');end if;
$b$),
  ('p04_command',
   $a$ elsif op='crm_activity_save_v1' then
  select * into l from core.leads where org_id=org and center_id=center and id=(r->>'lead_id')::uuid for update;
$a$,
   $b$ elsif op='crm_activity_save_v1' then
  select * into l from core.leads where org_id=org and center_id=center and id=(r->>'lead_id')::uuid for update;
  if not private.p04_can_lead(org,center,actor,l.assigned_person_id) then perform private.fail('FORBIDDEN');end if;
$b$),
  ('p04_command',
   $a$ elsif op='lead_convert_v1' then
  select * into l from core.leads where org_id=org and center_id=center and id=(r->>'lead_id')::uuid for update;
$a$,
   $b$ elsif op='lead_convert_v1' then
  select * into l from core.leads where org_id=org and center_id=center and id=(r->>'lead_id')::uuid for update;
  if not private.p04_can_lead(org,center,actor,l.assigned_person_id) then perform private.fail('FORBIDDEN');end if;
$b$),
  ('p04_command',
   $a$ elsif op='trial_offer_create_v1' then
  select * into l from core.leads where org_id=org and center_id=center and id=(r->>'lead_id')::uuid for update;
$a$,
   $b$ elsif op='trial_offer_create_v1' then
  select * into l from core.leads where org_id=org and center_id=center and id=(r->>'lead_id')::uuid for update;
  if not private.p04_can_lead(org,center,actor,l.assigned_person_id) then perform private.fail('FORBIDDEN');end if;
$b$),
  ('p04_command',
   $a$  select * into l from core.leads where org_id=org and center_id=center and id=o.lead_id for update;
$a$,
   $b$  select * into l from core.leads where org_id=org and center_id=center and id=o.lead_id for update;
  if not private.p04_can_lead(org,center,actor,l.assigned_person_id) then perform private.fail('FORBIDDEN');end if;
$b$)
 ) v(name,anchor,replacement) loop
  select p.oid::regprocedure into strict target from pg_proc p where p.pronamespace='private'::regnamespace and p.proname=change.name;
  body:=pg_get_functiondef(target);
  if cardinality(string_to_array(body,change.anchor))<>2 then raise exception 'Staff CRM scope anchor drift: %',change.name;end if;
  execute replace(body,change.anchor,change.replacement);
 end loop;
end$patch$;

notify pgrst,'reload schema';
commit;
