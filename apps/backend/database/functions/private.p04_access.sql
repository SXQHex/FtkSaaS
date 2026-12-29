CREATE OR REPLACE FUNCTION private.p04_access(op text, r jsonb, org uuid, center uuid, actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare l core.leads;assigned uuid;
begin
 if op='crm_activity_save_v1' and r->>'person_id' is not null then perform private.p05_person_activity_access(org,center,actor,r);return;end if;
 if op='public_application_review_v1' then perform private.crm_application_access(r,org,center,actor);return;end if;
 if op='publication_set_v1' then
  if not private.is_manager(org,actor,center) then perform private.fail('FORBIDDEN');end if;return;
 end if;
 if op in ('leads_list_v1','crm_followup_list_v1') and center is null then
  if not exists(select 1 from core.centers c where c.org_id=org and (private.p04_can_read_lead(org,c.id,actor))) then perform private.fail('FORBIDDEN');end if;return;
 end if;
 if center is null then perform private.fail('VALIDATION_FAILED');end if;
 if op='public_application_review_v1' then
  -- Unassigned public intake belongs to the center manager. Staff cannot claim it.
  if not private.is_manager(org,actor,center) then perform private.fail('FORBIDDEN');end if;return;
 end if;
 if op in ('leads_list_v1','crm_followup_list_v1') then
  if not private.p04_can_read_lead(org,center,actor) then perform private.fail('FORBIDDEN');end if;return;
 end if;
 if op='trial_registration_confirm_v1' then
  select x.* into l from core.leads x join core.trial_offers o on o.org_id=x.org_id and o.lead_id=x.id where o.org_id=org and o.id=(r->>'offer_id')::uuid;
 elsif r->>'lead_id' is not null then select * into l from core.leads where org_id=org and id=(r->>'lead_id')::uuid;end if;
 if l.id is not null then
  if l.center_id<>center and not private.is_manager(org,actor,center) then perform private.fail('FORBIDDEN');end if;
  if not coalesce(private.p04_can_lead(org,center,actor,l.assigned_person_id),false) then perform private.fail('FORBIDDEN');end if;
 elsif not private.is_manager(org,actor,center) and not private.staff_grant(org,actor,center,'crm.daily') then perform private.fail('FORBIDDEN');end if;
 if op='lead_save_v1' and not private.is_manager(org,actor,center) then
  assigned:=coalesce((r->>'assigned_to')::uuid,actor);
  if assigned<>actor then perform private.fail('FORBIDDEN');end if;
 end if;
 -- CRM does not confer the separate student activation permission.
 if op='lead_convert_v1' and not private.is_manager(org,actor,center) and not private.staff_grant(org,actor,center,'person.activate') then perform private.fail('FORBIDDEN');end if;
end$function$;
