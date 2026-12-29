CREATE OR REPLACE FUNCTION private.audit_visible_events(p_org uuid, p_center uuid, p_actor uuid, p_ids uuid[], p_sections boolean DEFAULT true)
 RETURNS TABLE(event_id uuid, subject_table text, subject_id uuid, scope text, deleted boolean, settings_sections jsonb)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare org_reader boolean:=private.is_org_reader(p_org,p_actor);manager boolean:=private.is_manager(p_org,p_actor,p_center);reports boolean;finance boolean;imports boolean;
begin
 reports:=org_reader or manager or private.p06_granted(p_org,p_actor,p_center,'report.read');
 if not reports then return;end if;
 finance:=org_reader or manager or private.p06_granted(p_org,p_actor,p_center,'finance.read');
 imports:=org_reader or manager or private.tracking_import_viewer(p_org,p_center,p_actor,false);
 return query
 with listed_actions as materialized (
  select o.action from (select distinct a.action from unnest(p_ids) k join core.audit_events a on a.id=k and a.org_id is not distinct from p_org) o
  where private.audit_operation_visibility(o.action) is distinct from 'hidden'
 ), events as materialized (
  select a.id,a.action,a.operation_id,n.subject_table t,n.subject_id i from unnest(p_ids) k join core.audit_events a on a.id=k and a.org_id is not distinct from p_org
  cross join lateral private.audit_named_subject(a.action,a.subject_table,a.subject_id,a.diff) n
  where a.action in (select o.action from listed_actions o)
 ), scopes as materialized (
  select s.t,x.subject_id i,x.relation,private.audit_scope_readable(x.relation,x.gate,org_reader,manager,finance,imports) readable from (select e.t,array_agg(distinct e.i) ids from events e where e.t<>'accounts' group by e.t) s cross join lateral private.audit_subject_scopes(p_org,p_center,s.t,s.ids) x
 ), sections as materialized (
  select x.operation_id,x.sections from private.audit_settings_sections((select array_agg(e.operation_id) from events e where p_sections and e.t='accounts' and e.action in ('settings_update_v1','settings_reset_apply_v1'))) x
 )
 select e.id,e.t,e.i,case when s.relation<>'missing' then s.relation when o.receipt_id is null then 'organization' else 'center' end,s.relation='missing',null::jsonb
 from events e join scopes s on s.t=e.t and s.i=e.i
 left join private.operation_centers o on s.relation='missing' and o.receipt_id=e.operation_id and o.org_id=p_org
 where s.readable
  -- A deleted subject has only the center its command named; without one the
  -- row belongs to no known center and stays with organization readers.
  or s.relation='missing' and (o.center_id=p_center and (org_reader or manager) or o.receipt_id is null and org_reader)
 union all
 -- Settings rows name the acting account; they are shown for the center's
 -- own settings and, to organization readers, for organization settings.
 select e.id,e.t,e.i,case when h.scope_key like 'center:%' then 'center' else 'organization' end,false,coalesce(c.sections,'[]'::jsonb)
 from events e cross join lateral (select x.scope_key from private.frontend_settings_history x where x.operation_id=e.operation_id offset 0) h left join sections c on c.operation_id=e.operation_id
 where e.t='accounts' and e.action in ('settings_update_v1','settings_reset_apply_v1')
  and (h.scope_key='center:'||p_org||':'||p_center or org_reader and h.scope_key='organization:'||p_org);
end$function$;
