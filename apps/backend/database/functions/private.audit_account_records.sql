CREATE OR REPLACE FUNCTION private.audit_account_records(p_org uuid, p_center uuid, p_actor uuid)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, action text, account_id uuid, person_id uuid, scope text, changes jsonb)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare org_reader boolean:=private.is_org_reader(p_org,p_actor);manager boolean:=private.is_manager(p_org,p_actor,p_center);
begin
 return query
 with records as materialized (
  select h.operation_id record_id,h.created_at at,h.action op,h.account_id account,k.linked,l.studio_center_id studio,
   case h.action when 'calendar_link_create_v1' then '[{"field":"state","old_value":null,"new_value":"active"}]'::jsonb
    when 'calendar_link_revoke_v1' then '[{"field":"state","old_value":"active","new_value":"revoked"}]'::jsonb else '[]'::jsonb end fields
  from private.personal_calendar_links l join private.personal_calendar_history h on h.link_id=l.id
  cross join lateral (select a.person_id linked from core.account_links a
   where a.org_id=p_org and a.account_id=l.account_id order by a.state='active' desc,a.created_at desc,a.id limit 1) k
  where l.org_id=p_org
  union all
  select e.event_id,e.created_at,'account_profile_update_v1',(select a.account_id from core.account_links a where a.org_id=p_org and a.person_id=e.person_id order by a.state='active' desc,a.created_at desc,a.id limit 1),e.person_id,null,e.changes
  from private.organization_name_changes e where e.org_id=p_org
 ), scopes as materialized (
  select p.linked,x.relation,private.audit_scope_readable(x.relation,x.gate,org_reader,manager,false,false) readable
  from (select distinct z.linked from records z) p cross join lateral private.audit_subject_scope(p_org,p_center,'people',p.linked) x
 )
 select z.record_id,z.at,z.op,z.account,private.p07_person_root(p_org,z.linked),case when z.studio is not null then 'center' else s.relation end,z.fields
 from records z left join scopes s on s.linked=z.linked
 where case when z.studio is not null then z.studio=p_center and (org_reader or manager) else s.readable end;
end$function$;
