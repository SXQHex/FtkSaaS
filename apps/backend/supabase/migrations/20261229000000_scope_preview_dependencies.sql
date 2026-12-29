begin;
-- A preview goes stale only when its own sale, person or sessions change. Hashing every
-- organization row rejected approvals after unrelated writes and slowed with history.
-- Previews opened before this migration fail closed with PREVIEW_STALE.
drop function private.p03_dependencies(uuid,uuid,uuid,uuid);
drop function private.p02_dependencies(uuid,uuid,uuid,uuid);

create function private.p02_dependencies(org uuid,center uuid,account uuid,sale_id uuid,payer uuid default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
#variable_conflict use_variable
declare hashes jsonb:='{}';h text;versions jsonb;source record;
 persons uuid[];sales uuid[];reservations uuid[];sessions uuid[];debts uuid[];registrations uuid[];actors uuid[];
begin
 -- Rights, debts and credit of a merged person can belong to any of their earlier records.
 persons:=private.p07_person_members(org,coalesce(payer,(select s.person_id from core.sales s where s.org_id=org and s.id=sale_id)));
 sales:=array(select s.id from core.sales s where s.org_id=org and s.person_id=any(persons));
 reservations:=array(select v.id from core.reservations v where v.org_id=org and v.person_id=any(persons)
  union select v.id from core.reservations v where v.org_id=org and v.source_sale_id=any(sales));
 sessions:=array(select distinct v.session_id from core.reservations v where v.org_id=org and v.id=any(reservations));
 debts:=array(select d.id from core.debts d where d.org_id=org and d.person_id=any(persons));
 registrations:=array(select v.id from core.event_registrations v where v.org_id=org and v.person_id=any(persons));
 actors:=array(select l.person_id from core.account_links l where l.org_id=org and l.account_id=account);
 for source in select * from (values
  ('organizations','true'),('disciplines','true'),('center_disciplines','true'),('products','true'),('product_versions','true'),
  ('product_scopes','true'),('policy_versions','true'),('saas_subscriptions','true'),
  ('centers','q.id=$8'),('people','q.id=any($2)'),('center_relationships','q.person_id=any($2)'),
  ('sales','q.id=any($3)'),('entitlement_accounts','q.sale_id=any($3)'),('entitlement_movements','q.sale_id=any($3)'),
  ('entitlement_allocations','q.sale_id=any($3)'),('quota_buckets','q.sale_id=any($3)'),('freezes','q.sale_id=any($3)'),
  ('credit_deficits','q.person_id=any($2)'),('negative_limit_overrides','q.person_id=any($2)'),
  ('reservations','q.id=any($4)'),('attendance_entries','q.reservation_id=any($4)'),
  ('sessions','q.id=any($5)'),('attendance_closures','q.session_id=any($5)'),
  ('debts','q.id=any($6)'),('debt_adjustments','q.debt_id=any($6)'),('debt_allocations','q.debt_id=any($6)'),
  ('cash_movements','q.person_id=any($2)'),('student_credit_movements','q.person_id=any($2)'),
  ('event_registrations','q.id=any($7)'),
  ('events','q.id in(select v.event_id from core.event_registrations v where v.org_id=$1 and v.id=any($7))'),
  ('account_links','q.account_id=$9'),('role_assignments','q.person_id=any($10)'),('permission_overrides','q.person_id=any($10)')
 ) x(name,scope) loop
  execute format('select md5(coalesce(jsonb_agg(to_jsonb(q) order by q.id)::text,'''')) from core.%I q where q.org_id=$1 and %s',source.name,source.scope)
   into h using org,persons,sales,reservations,sessions,debts,registrations,center,account,actors;
  hashes:=hashes||jsonb_build_object(source.name,h);
 end loop;
 select jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','sales','id',s.id),'version',s.version),jsonb_build_object('entity',jsonb_build_object('type','entitlement_accounts','id',a.id),'version',a.version)) into versions from core.sales s join core.entitlement_accounts a on a.org_id=s.org_id and a.sale_id=s.id where s.org_id=org and s.id=sale_id;
 return jsonb_build_object('versions',coalesce(versions,'[]'::jsonb),'policy_hashes',jsonb_build_array(md5(hashes::text)),'permission_hash',md5(jsonb_build_object('actor',account,'center',center,'links',hashes->'account_links','roles',hashes->'role_assignments','permissions',hashes->'permission_overrides')::text));
end$$;

create function private.p03_dependencies(org uuid,center uuid,account uuid,sale_id uuid,payer uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 with base as materialized (select private.p02_dependencies($1,$2,$3,$4,$5) d),
 sales as materialized (select s.id from core.sales s where s.org_id=$1 and s.person_id=any(private.p07_person_members($1,$5)))
 select jsonb_set(d,'{policy_hashes}',d->'policy_hashes'||jsonb_build_array(md5(jsonb_build_object(
  'p02',(select jsonb_agg(x order by x.id) from private.p02_sale_settlements x where x.org_id=$1 and x.sale_id in(select id from sales)),
  'p03',(select jsonb_agg(x order by x.id) from private.p03_sale_refunds x where x.org_id=$1 and x.sale_id in(select id from sales)))::text)))
 from base
$$;
revoke all on function private.p02_dependencies(uuid,uuid,uuid,uuid,uuid),private.p03_dependencies(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.p02_dependencies(uuid,uuid,uuid,uuid,uuid),private.p03_dependencies(uuid,uuid,uuid,uuid,uuid) to service_role;

do $edit$
declare fn regprocedure:='private.p03_finance(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure;
 src text:=pg_get_functiondef(fn);prior text:='dep:=private.p03_dependencies(org,center,account,s.id);';
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %',fn;end if;
 execute replace(src,prior,'dep:=private.p03_dependencies(org,center,account,s.id,target);');
end$edit$;

create or replace function private.schedule_dependencies(org uuid,center uuid,account uuid,class uuid,rows_data jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
#variable_conflict use_variable
declare source record;h text;all_hashes jsonb:='{}';versions jsonb:='[]';s record;permissions text;
 planned uuid[];resources uuid[];staff uuid[];windows tstzmultirange;roster uuid[];students uuid[];sales uuid[];actors uuid[];
begin
 select array_agg((d->>'id')::uuid),range_agg(tstzrange((d->>'starts_at')::timestamptz,(d->>'ends_at')::timestamptz,'[)')) into planned,windows
 from jsonb_array_elements(rows_data) d;
 select array_agg(distinct (r->>'id')::uuid),array_agg(distinct (r->>'id')::uuid) filter(where r->>'kind'='person') into resources,staff
 from jsonb_array_elements(rows_data) d cross join jsonb_array_elements(private.schedule_resources(d)) r;
 resources:=coalesce(resources,'{}')||center;
 select array_agg(v.id),array_agg(distinct v.person_id) into roster,students from core.reservations v where v.org_id=org and v.session_id=any(planned);
 sales:=array(select a.sale_id from core.entitlement_allocations a where a.org_id=org and a.reservation_id=any(roster)
  union select v.source_sale_id from core.reservations v where v.org_id=org and v.id=any(roster) and v.source_sale_id is not null);
 actors:=array(select l.person_id from core.account_links l where l.org_id=org and l.account_id=account);
 for source in select * from (values
  ('organizations','true'),('disciplines','true'),('center_disciplines','true'),('policy_versions','true'),('saas_subscriptions','true'),('availability_rules','true'),
  ('centers','t.id=$2'),('classes','t.id=$3'),('program_versions','t.class_id=$3'),('class_assignments','t.class_id=$3'),
  ('sessions','t.id=any($4)'),('session_assignments','t.session_id=any($4)'),('reservations','t.session_id=any($4)'),('seat_offers','t.session_id=any($4)'),
  ('resource_bookings','(t.session_id=any($4) or t.resource_id=any($5) and tstzrange(t.starts_at,t.ends_at,''[)'')&&$7)'),
  ('rooms','t.id=any($5)'),('room_capacities','t.room_id=any($5)'),
  ('availability_exceptions','t.resource_id=any($5)'),
  ('people','t.id=any($6||$8)'),('center_relationships','t.person_id=any($6||$8)'),
  ('person_disciplines','t.person_id=any($6)'),('instructor_agreements','t.person_id=any($6)'),
  ('sales','t.id=any($9)'),('entitlement_accounts','t.sale_id=any($9)'),('entitlement_allocations','t.sale_id=any($9)'),
  ('quota_buckets','t.sale_id=any($9)'),('freezes','t.sale_id=any($9)'),('credit_deficits','t.person_id=any($8)'),
  ('product_versions','t.id in(select x.product_version_id from core.sales x where x.org_id=$1 and x.id=any($9))'),
  ('product_scopes','t.product_version_id in(select x.product_version_id from core.sales x where x.org_id=$1 and x.id=any($9))'),
  ('account_links','t.account_id=$10'),('role_assignments','t.person_id=any($6||$11)'),('permission_overrides','t.person_id=any($11)')
 ) x(name,scope) loop
  execute format('select md5(coalesce(string_agg(md5(to_jsonb(t)::text),'''' order by t.id),'''')) from core.%I t where t.org_id=$1 and %s',source.name,source.scope)
   into h using org,center,class,planned,resources,coalesce(staff,'{}'),windows,coalesce(students,'{}'),sales,account,actors;
  all_hashes:=all_hashes||jsonb_build_object(source.name,h);
 end loop;
 select md5(coalesce(jsonb_agg(to_jsonb(p) order by p.id)::text,'')) into h from core.saas_plan_versions p where id in(select plan_version_id from core.saas_subscriptions where org_id=org);
 all_hashes:=all_hashes||jsonb_build_object('plans',h);
 permissions:=md5(jsonb_build_object('actor',account,'links',all_hashes->'account_links','roles',all_hashes->'role_assignments','overrides',all_hashes->'permission_overrides','org',all_hashes->'organizations')::text);
 for s in select 'centers' t,c.id,c.version from core.centers c where c.org_id=org and c.id=center
 union all select 'classes',c.id,c.version from core.classes c where c.org_id=org and c.id=class
 union all select 'sessions',c.id,c.version from core.sessions c where c.org_id=org and c.id in(select (d->>'id')::uuid from jsonb_array_elements(rows_data) d) order by t,id loop
  versions:=versions||jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type',s.t,'id',s.id),'version',s.version));
 end loop;
 return jsonb_build_object('versions',versions,'policy_hashes',jsonb_build_array(md5(all_hashes::text)),'permission_hash',permissions);
end$$;
commit;
