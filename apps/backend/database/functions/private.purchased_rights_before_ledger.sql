CREATE OR REPLACE FUNCTION private.purchased_rights_before_ledger(r jsonb, org uuid, actor uuid, center uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare target uuid:=(r->>'person_id')::uuid;ses core.sessions;out jsonb;has_context bool:=r->>'session_id' is not null;
begin
 if not exists(select 1 from core.people p where p.org_id=org and p.id=target) then perform private.fail('NOT_FOUND');end if;
 if r->>'booking_mode' is not null and not has_context then perform private.fail('VALIDATION_FAILED');end if;
 if has_context then
  select * into ses from core.sessions s where s.org_id=org and s.id=(r->>'session_id')::uuid and s.center_id=center;
  if not found then perform private.fail('NOT_FOUND');end if;
  -- This is a pool/scope projection, not a new session-discovery or roster grant.
  if not private.catalog_center_access(org,actor,center) then perform private.fail('FORBIDDEN');end if;
  if not private.p07_same_person(org,target,actor) and not private.is_org_reader(org,actor)
   and not (private.person_operational_access(org,actor,center,target)
    and (private.is_manager(org,actor,center) or private.staff_grant(org,actor,center,'reservation.write'))) then perform private.fail('FORBIDDEN');end if;
 else
  if not private.p07_same_person(org,target,actor) and not private.is_org_reader(org,actor)
   and not (private.is_manager(org,actor,center) and private.person_operational_access(org,actor,center,target)) then perform private.fail('FORBIDDEN');end if;
 end if;
 if coalesce((r->>'include_timed_rights')::bool,false) then perform private.require_feature(org,'F16');end if;
 select coalesce(jsonb_agg(q.item order by q.valid_until asc nulls last,q.created_at,q.id),'[]'::jsonb) into out from (
 select s.id,s.valid_until,s.created_at,
 jsonb_build_object('sale_id',s.id,'version',a.version,'account_id',a.id,'sale_version',s.version,'sale_state',s.state,'freezes',coalesce((select jsonb_agg(to_jsonb(f) order by f.starts_at,f.id) from core.freezes f where f.org_id=org and f.sale_id=s.id),'[]'::jsonb),'person_id',s.person_id,'subscriber_number',private.subscriber_number(org,s.person_id),'product_version_id',p.id,'booking_mode',p.booking_mode,'kind',p.kind,
 'start_date',s.start_date,'end_date',s.end_date,'timezone',s.timezone,'state',a.state,
 'available',case when s.state<>'active' or a.state<>'active' then 0 when p.kind='credits' then greatest(0,private.credit_available(org,s.id)) else 0 end,
 'reserved',coalesce((select sum(quantity) from core.entitlement_allocations where org_id=org and sale_id=s.id and state='reserved'),0),
 'consumed',coalesce((select sum(private.credit_effect(m)*-1) from core.entitlement_movements m where m.org_id=org and m.sale_id=s.id and m.kind in ('consume','reverse')),0),
 'deficit',coalesce((select sum(quantity) from core.credit_deficits where org_id=org and private.p07_same_person(org,person_id,target) and state in ('reserved','consumed') and (center is null or center_id=center)),0),
 'deficit_scopes',coalesce((select jsonb_agg(jsonb_build_object('center_id',x.center_id,'discipline_id',x.discipline_id,'reserved',x.r,'consumed',x.c) order by x.center_id,x.discipline_id)
 from (select center_id,discipline_id,coalesce(sum(quantity) filter(where state='reserved'),0) r,coalesce(sum(quantity) filter(where state='consumed'),0) c
 from core.credit_deficits where org_id=org and private.p07_same_person(org,person_id,target) and state in ('reserved','consumed') and (center is null or center_id=center) group by center_id,discipline_id) x),'[]'::jsonb),
 'quotas',coalesce((select jsonb_agg(jsonb_build_object('starts_at',q.starts_at,'ends_at',q.ends_at,'limit',q.limit_count,'reserved',q.reserved_count,'consumed',q.consumed_count) order by q.starts_at,q.ends_at)
 from core.quota_buckets q where q.org_id=org and q.sale_id=s.id),'[]'::jsonb))
 || case when has_context then jsonb_build_object('available_at_session',private.available_for(org,s.id,ses.starts_at)) else '{}'::jsonb end item
 from core.sales s join core.entitlement_accounts a on a.org_id=s.org_id and a.sale_id=s.id join core.product_versions p on p.org_id=s.org_id and p.id=s.product_version_id
 where s.org_id=org and private.p07_same_person(org,s.person_id,target) and (p.kind='credits' or coalesce((r->>'include_timed_rights')::bool,false))
 and (has_context or center is null or s.center_id=center)
 and (has_context or private.center_accessible(org,s.center_id))
 and (not has_context or (ses.state='planned' and s.state='active' and private.lesson_scope_matches(org,ses.id,p.id)
  and private.available_for(org,s.id,ses.starts_at)>0 and (r->>'booking_mode' is null or p.booking_mode=r->>'booking_mode')))
 ) q;
 return out;
end$function$;
