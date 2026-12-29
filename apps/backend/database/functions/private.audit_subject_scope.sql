CREATE OR REPLACE FUNCTION private.audit_subject_scope(p_org uuid, p_center uuid, p_table text, p_id uuid)
 RETURNS TABLE(relation text, gate text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET plan_cache_mode TO 'auto'
AS $function$
declare centered boolean;c uuid;n int;shared boolean:=false;pid uuid;
begin
 select x.gate,x.centered into gate,centered from private.audit_subject_table(p_table) x;
 case
 when p_table='centers' then select x.id into c from core.centers x where x.org_id=p_org and x.id=p_id;
 when centered then
  execute format('select x.center_id from core.%I x where x.org_id=$1 and x.id=$2',p_table) into c using p_org,p_id;
  get diagnostics n=row_count;if n>0 and c is null then return query select 'organization'::text,'manager'::text;return;end if;
 when p_table='files' then select x.center_id,case when x.purpose='import' then 'import.execute' end into c,gate from core.files x where x.org_id=p_org and x.id=p_id;if found and c is null then return query select 'organization'::text,'manager'::text;return;end if;
 when p_table='role_assignments' then select x.scope_center_id into c from core.role_assignments x where x.org_id=p_org and x.id=p_id;if found and c is null then return query select 'organization'::text,'manager'::text;return;end if;
 when p_table='documents' then select x.scope_center_id into c from core.documents x where x.org_id=p_org and x.id=p_id;shared:=found and c is null;
 when p_table='document_versions' then select d.scope_center_id into c from core.document_versions x join core.documents d on d.org_id=x.org_id and d.id=x.document_id where x.org_id=p_org and x.id=p_id;shared:=found and c is null;
 when p_table='document_acceptances' then
  select x.center_id,x.person_id into c,pid from core.document_acceptances x where x.org_id=p_org and x.id=p_id;
  if found and c is null then
   select case when exists(select 1 from private.person_center_relationships y where y.org_id=p_org and y.center_id=p_center and y.person_id=pid) then p_center end into c;
   if c is null then return query select 'organization'::text,'manager'::text;return;end if;
  end if;
 when p_table='policy_versions' then select x.scope_center_id into c from core.policy_versions x where x.org_id=p_org and x.id=p_id;shared:=found and c is null;
 when p_table='instructor_offers' then select x.center_id into c from private.instructor_offers x where x.org_id=p_org and x.id=p_id;
 when p_table='report_jobs' then select x.center_id into c from private.p06_jobs x where x.org_id=p_org and x.job_id=p_id;if found and c is null then return query select 'organization'::text,'manager'::text;return;end if;
 when p_table in ('entitlement_accounts','entitlement_movements','freezes') then
  execute format('select s.center_id from core.%I x join core.sales s on s.org_id=x.org_id and s.id=x.sale_id where x.org_id=$1 and x.id=$2',p_table) into c using p_org,p_id;
 when p_table='settlement_requests' then
  select case when p_center in (x.from_center_id,x.to_center_id) then p_center else x.from_center_id end into c from private.settlement_requests x where x.org_id=p_org and x.id=p_id;
 when p_table='product_drafts' then select x.center_id into c from private.product_drafts x where x.org_id=p_org and x.id=p_id;
 when p_table='content_templates' then
  select x.center_id into c from private.content_templates x where x.org_id=p_org and x.id=p_id;shared:=found and c is null;
 when p_table in ('automations','segments') then
  select x.center_id,x.center_id is null and (x.execution_center_ids is null or p_center=any(x.execution_center_ids)) into c,shared from private.p05_configuration_scopes x where x.org_id=p_org and x.entity_id=p_id;
  if found and c is null and not shared then return query select 'organization'::text,'manager'::text;return;end if;
 when p_table='disciplines' then
  if exists(select 1 from core.disciplines x where x.org_id=p_org and x.id=p_id) then
   return query select case when exists(select 1 from core.center_disciplines y where y.org_id=p_org and y.center_id=p_center and y.discipline_id=p_id) then 'shared' else 'organization' end,'manager'::text;return;
  end if;
 when p_table in ('people','account_links','notification_preferences') then
  if p_table='people' then select x.id into pid from core.people x where x.org_id=p_org and x.id=p_id;
  elsif p_table='notification_preferences' then select x.person_id into pid from core.notification_preferences x where x.org_id=p_org and x.id=p_id;
  else select x.person_id into pid from core.account_links x where x.org_id=p_org and x.id=p_id;end if;
  if pid is not null then
   if exists(select 1 from private.person_center_relationships y where y.org_id=p_org and y.center_id=p_center and y.person_id in (pid,private.p07_person_root(p_org,pid)))
    or exists(select 1 from core.role_assignments y where y.org_id=p_org and y.scope_center_id=p_center and y.person_id in (pid,private.p07_person_root(p_org,pid))) then c:=p_center;
   elsif not exists(select 1 from private.person_center_relationships y where y.org_id=p_org and y.person_id=pid) then
    return query select 'organization'::text,'manager'::text;return;
   else return;end if;
  end if;
 when p_table='invitations' then
  select x.center_id into c from core.invitations x where x.org_id=p_org and x.id=p_id;if found and c is null then return query select 'organization'::text,'manager'::text;return;end if;
 when p_table='organizations' or p_table in ('saas_change_requests','saas_payment_verifications','saas_quotes','saas_subscriptions','privacy_requests') then
  return query select 'organization'::text,'manager'::text;return;
 else return;
 end case;
 if shared then return query select 'shared'::text,'manager'::text;
 elsif c is null then return query select 'missing'::text,'manager'::text;
 elsif c=p_center then return query select 'center'::text,gate;end if;
end$function$;
