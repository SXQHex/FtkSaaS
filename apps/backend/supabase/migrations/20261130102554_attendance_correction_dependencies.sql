begin;

create function private.attendance_correction_dependencies(target_org uuid,target_center uuid,actor_account uuid,target_session uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
 return (
 with recursive
 session_row as materialized (
  select s.id,s.version,s.discipline_id,s.attendance_state,s.class_id,s.format,s.starts_at,s.ends_at
  from core.sessions s where s.org_id=target_org and s.center_id=target_center and s.id=target_session
 ),
 roster as materialized (
  select r.id,r.version,r.person_id,r.state,r.source_sale_id,r.policy_version_id,r.trial_offer_id,r.booking_obligation
  from core.reservations r join session_row s on s.id=r.session_id where r.org_id=target_org
 ),
 -- Debts and negative balances can belong to a historical identity after a merge.
 people(id) as (
  select private.p07_person_root(target_org,r.person_id) from roster r
  union
  select p.id from core.people p join people parent on p.merged_into_id=parent.id where p.org_id=target_org
 ),
 deficits as materialized (
  select d.id,d.version,d.quantity,d.state,d.settled_sale_id,d.reservation_id from core.credit_deficits d
  where d.org_id=target_org and (d.reservation_id in (select id from roster) or
   (d.person_id in (select id from people) and d.center_id=target_center and d.discipline_id=(select discipline_id from session_row)))
 ),
 package_ids as (
  select r.source_sale_id from roster r where r.source_sale_id is not null
  union select a.sale_id from core.entitlement_allocations a where a.org_id=target_org and a.reservation_id in (select id from roster)
  union select d.settled_sale_id from deficits d where d.settled_sale_id is not null and d.reservation_id in (select id from roster)
 ),
 sales as materialized (
  select s.id,s.version,s.center_id,s.state,s.product_version_id,s.net_minor,s.currency,s.valid_from,s.valid_until
  from core.sales s where s.org_id=target_org and s.id in (select * from package_ids)
 ),
 earnings as materialized (
  select e.id,e.version,e.person_id,e.amount_minor,e.currency,e.direction,e.previous_id from core.earnings e
  where e.org_id=target_org and e.session_id=target_session
 ),
 settlements as materialized (
  select m.id,m.version,m.amount_minor,m.open_minor,m.source_allocation_id,m.previous_id from private.settlement_movements m
  where m.org_id=target_org and m.source_sale_id in (select id from sales)
 ),
 actor_links as materialized (
  select l.id,l.version,l.person_id,l.state,l.verified_at from core.account_links l
  where l.org_id=target_org and l.account_id=actor_account
 ),
 authority as (
  select md5(jsonb_build_array(actor_account,
   array(select jsonb_build_array(l.id,l.version,l.person_id,l.state,l.verified_at is not null) from actor_links l order by l.id),
   array(select jsonb_build_array(r.id,r.version,r.role,r.state,r.account_link_id) from core.role_assignments r
    where r.org_id=target_org and r.person_id in (select person_id from actor_links) and (r.scope_center_id is null or r.scope_center_id=target_center) order by r.id),
   array(select jsonb_build_array(p.id,p.version,p.permission,p.enabled) from core.permission_overrides p
    where p.org_id=target_org and p.person_id in (select person_id from actor_links) and (p.center_id is null or p.center_id=target_center)
     and p.permission like 'attendance.%' order by p.id)
  )::text) as hash
 ),
 lesson as (
  select jsonb_build_array(
   (select jsonb_build_array(s.id,s.version,s.discipline_id,s.attendance_state,s.class_id,s.format,s.starts_at,s.ends_at) from session_row s),
   array(select jsonb_build_array(r.id,r.version,r.person_id,r.state,r.source_sale_id,r.policy_version_id,r.trial_offer_id,r.booking_obligation) from roster r order by r.id),
   array(select jsonb_build_array(a.id,a.version,a.reservation_id,a.result,a.policy_snapshot,a.consumes_on_close) from core.attendance_entries a
    where a.org_id=target_org and a.reservation_id in (select id from roster) order by a.id),
   (select jsonb_build_array(c.id,c.revision,c.plan_snapshot,c.earnings_snapshot) from core.attendance_closures c
    where c.org_id=target_org and c.session_id=target_session order by c.revision desc limit 1),
   array(select p.id from private.reservation_protections p where p.org_id=target_org and p.reservation_id in (select id from roster) order by p.id),
   array(select jsonb_build_array(o.id,o.version,o.state,l.person_id,o.terms_snapshot->'price_minor') from core.trial_offers o
    join core.leads l on l.org_id=o.org_id and l.id=o.lead_id where o.org_id=target_org and o.id in (select trial_offer_id from roster) order by o.id),
   array(select jsonb_build_array(u.id,u.version,u.used_at) from core.trial_usages u where u.org_id=target_org and u.session_id=target_session order by u.id)
  ) as facts
 ),
 rights as (
  select jsonb_build_array(
   array(select jsonb_build_array(s.id,s.version,s.state,s.product_version_id,s.net_minor,s.currency,s.valid_from,s.valid_until,
    private.center_accessible(target_org,s.center_id)) from sales s order by s.id),
   array(select jsonb_build_array(p.id,p.version,p.kind,p.credits,p.quota,private.lesson_scope_matches(target_org,target_session,p.id)) from core.product_versions p
    where p.org_id=target_org and p.id in (select product_version_id from sales) order by p.id),
   array(select jsonb_build_array(a.id,a.version,a.balance_version,a.state) from core.entitlement_accounts a
    where a.org_id=target_org and a.sale_id in (select id from sales) order by a.id),
   array(select jsonb_build_array(a.id,a.version,a.quantity,a.state) from core.entitlement_allocations a
    where a.org_id=target_org and a.sale_id in (select id from sales) order by a.id),
   array(select m.id from core.entitlement_movements m where m.org_id=target_org and m.sale_id in (select id from sales) order by m.id),
   array(select jsonb_build_array(q.id,q.version,q.limit_count,q.reserved_count,q.consumed_count) from core.quota_buckets q
    where q.org_id=target_org and q.sale_id in (select id from sales) order by q.id),
   array(select jsonb_build_array(f.id,f.version,f.state,f.actual_end) from core.freezes f where f.org_id=target_org and f.sale_id in (select id from sales) order by f.id),
   array(select jsonb_build_array(d.id,d.version,d.quantity,d.state,d.settled_sale_id) from deficits d order by d.id),
   array(select m.id from private.lesson_deficit_movements m where m.org_id=target_org and m.deficit_id in (select id from deficits) order by m.id)
  ) as facts
 ),
 eligibility as (
  select jsonb_build_array(
   array(select jsonb_build_array(p.id,p.state,p.merged_into_id) from core.people p where p.org_id=target_org and p.id in (select id from people) order by p.id),
   array(select jsonb_build_array(d.id,d.version,d.currency,private.debt_remaining(target_org,d.id)) from core.debts d
    where d.org_id=target_org and d.person_id in (select id from people) order by d.id),
   array(select jsonb_build_array(n.id,n.version,n.limit_count) from core.negative_limit_overrides n where n.org_id=target_org and n.center_id=target_center
    and n.person_id in (select id from people) and n.discipline_id=(select discipline_id from session_row) order by n.id),
   array(select jsonb_build_array(k,p.id,p.version,p.value) from unnest(array['negative_default','negative_upper','debt_participation','participation_block_credit','debt_booking']) k
    left join lateral private.policy_at(target_org,target_center,k,statement_timestamp()) p on true order by k),
   array(select jsonb_build_array(s.id,s.version,s.state,s.plan_version_id,p.version,p.features) from core.saas_subscriptions s
    join core.saas_plan_versions p on p.id=s.plan_version_id where s.org_id=target_org order by s.id),
   private.center_accessible(target_org,target_center)
  ) as facts
 ),
 finance as (
  select jsonb_build_array(
   array(select jsonb_build_array(e.id,e.version,e.person_id,e.amount_minor,e.currency,e.direction,e.previous_id) from earnings e order by e.id),
   array(select jsonb_build_array(a.id,a.version,a.amount_minor) from core.earning_allocations a
    where a.org_id=target_org and a.earning_id in (select id from earnings) order by a.id),
   array(select jsonb_build_array(u.sale_id,u.unit_index,u.amount_minor,u.allocation_id) from private.settlement_credit_units u
    where u.org_id=target_org and u.sale_id in (select id from sales) order by u.sale_id,u.unit_index),
   array(select jsonb_build_array(m.id,m.version,m.amount_minor,m.open_minor,m.source_allocation_id,m.previous_id) from settlements m order by m.id),
   array(select jsonb_build_array(a.id,a.version,a.unreversed_minor) from private.settlement_allocations a
    where a.org_id=target_org and a.movement_id in (select id from settlements) order by a.id)
  ) as facts
 )
 select jsonb_build_object(
  'versions',coalesce((select jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','sessions','id',s.id),'version',s.version)) from session_row s),'[]'::jsonb),
  'policy_hashes',jsonb_build_array(md5(jsonb_build_array(lesson.facts,rights.facts,eligibility.facts,finance.facts)::text)),
  'permission_hash',authority.hash
 ) from lesson,rights,eligibility,finance,authority
 );
end$$;

revoke all on function private.attendance_correction_dependencies(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.attendance_correction_dependencies(uuid,uuid,uuid,uuid) to service_role;

-- Preserve already issued tokens. The calculation version is stored only in the server-owned payload.
do $migration$
declare
 body text:=pg_get_functiondef('private.lesson_dispatch(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure);
 old_preview text:='dep:=private.lesson_dependencies(org,center,account,null,s.id);';
 old_apply text:='if private.lesson_dependencies(org,center,account,null,s.id)<>pv.dependencies then';
 old_payload text:=$q$jsonb_build_object('center_id',center,'request',r),(result->>'expires_at')$q$;
begin
 if cardinality(string_to_array(body,old_preview))<>2 or cardinality(string_to_array(body,old_apply))<>2 or cardinality(string_to_array(body,old_payload))<>2 then
  raise exception 'Attendance correction preview routing changed';
 end if;
 body:=replace(body,old_preview,'dep:=private.attendance_correction_dependencies(org,center,account,s.id);');
 body:=replace(body,old_apply,$q$if (case
    when not (payload.payload ? 'correction_dependencies_version') then private.lesson_dependencies(org,center,account,null,s.id)
    when payload.payload->'correction_dependencies_version'='2'::jsonb then private.attendance_correction_dependencies(org,center,account,s.id)
   end) is distinct from pv.dependencies then$q$);
 body:=replace(body,old_payload,$q$jsonb_build_object('center_id',center,'request',r,'correction_dependencies_version',2),(result->>'expires_at')$q$);
 execute body;
end$migration$;

commit;
