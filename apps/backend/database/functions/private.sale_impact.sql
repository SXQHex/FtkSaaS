CREATE OR REPLACE FUNCTION private.sale_impact(r jsonb, org uuid, center uuid, account uuid, actor uuid, trace uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare p core.product_versions;c core.centers;target uuid:=(r->>'person_id')::uuid;items jsonb;docs jsonb;summary jsonb;dep jsonb;blockers jsonb:='[]';effects jsonb;starts timestamptz;ends timestamptz;
begin
 select * into p from core.product_versions where org_id=org and center_id=center and id=(r->>'product_version_id')::uuid;
 select * into c from core.centers where org_id=org and id=center;
 if p.id is null or c.id is null then perform private.fail('NOT_FOUND');end if;
 if not private.is_manager(org,actor,center) then
  if p.suggested_validity_days is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  if (r->>'end_date')::date<>(r->>'start_date')::date+p.suggested_validity_days::int then perform private.fail('FORBIDDEN');end if;
 end if;
 starts:=(r->>'start_date')::date::timestamp at time zone c.timezone;ends:=(r->>'end_date')::date::timestamp at time zone c.timezone;
 if to_char(starts at time zone c.timezone,'YYYY-MM-DD HH24:MI')<>r->>'start_date'||' 00:00' or to_char(ends at time zone c.timezone,'YYYY-MM-DD HH24:MI')<>r->>'end_date'||' 00:00'
 or (starts-interval '1 hour') at time zone c.timezone=starts at time zone c.timezone or (starts+interval '1 hour') at time zone c.timezone=starts at time zone c.timezone then perform private.fail('VALIDATION_FAILED');end if;
 items:=private.sale_deficit_plan(org,target,p.id);
 docs:=private.purchase_sale_requirements(org,target,r,center);
 if not exists(select 1 from core.center_relationships where org_id=org and center_id=center and person_id=target and kind='student' and state='active') then blockers:=blockers||jsonb_build_array(jsonb_build_object('code','OPEN_OPERATIONS_EXIST','retryable',false,'trace_id',trace));end if;
 if exists(select 1 from jsonb_array_elements(docs) x where not (x->>'accepted')::bool) then blockers:=blockers||jsonb_build_array(jsonb_build_object('code','DOCUMENT_REQUIRED','retryable',false,'trace_id',trace));end if;
 summary:=jsonb_build_object('person_id',target,'product_version_id',p.id,'kind',p.kind,'booking_mode',p.booking_mode,'start_date',r->>'start_date','end_date',r->>'end_date','timezone',c.timezone,'valid_from',starts,'valid_until',ends,
 'quota',p.quota,'debt_minor',private.sale_discount_amount(org,center,actor,p.id,r->>'net_minor')::text,'currency',p.currency,'granted',case when p.kind='credits' then p.credits else 0 end,
 'reserved',coalesce((select sum((x->>'quantity')::bigint) from jsonb_array_elements(items) x where (x->>'settles')::bool and x->>'state'='reserved'),0),
 'consumed',coalesce((select sum((x->>'quantity')::bigint) from jsonb_array_elements(items) x where (x->>'settles')::bool and x->>'state'='consumed'),0),
 'available',case when p.kind='credits' then p.credits-coalesce((select sum((x->>'quantity')::bigint) from jsonb_array_elements(items) x where (x->>'settles')::bool),0) else 0 end,'deficits',items);
 -- Hash current authoritative rows, including removals and newly eligible deficits.
 -- First dependency remains product version for compatibility with the frozen writer.
 dep:=jsonb_build_object('versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','product_versions','id',p.id),'version',coalesce(p.version,1))),
 'policy_hashes',jsonb_build_array(encode(extensions.digest(jsonb_build_object('request',r-'request_id','product',to_jsonb(p),'catalog_product',(select to_jsonb(x) from core.products x where x.org_id=org and x.id=p.product_id),'center',to_jsonb(c),'summary',summary,'documents',docs,
 'person',(select to_jsonb(x) from core.people x where org_id=org and id=target),
 'relationships',(select jsonb_agg(to_jsonb(x) order by x.id) from core.center_relationships x where org_id=org and person_id=target),
 'deficit_sources',(select jsonb_agg(to_jsonb(d)||jsonb_build_object('session',to_jsonb(ss),'reservation',to_jsonb(v)) order by d.id) from core.credit_deficits d join core.sessions ss on ss.org_id=d.org_id and ss.id=d.session_id left join core.reservations v on v.org_id=d.org_id and v.id=d.reservation_id where d.org_id=org and d.person_id=target and d.state in ('consumed','reserved')),
 'scopes',(select jsonb_agg(to_jsonb(x) order by x.id) from core.product_scopes x where org_id=org and product_version_id=p.id),
 'policies',(select jsonb_agg(to_jsonb(x) order by x.id) from core.policy_versions x where org_id=org),
 'subscriptions',(select jsonb_agg(to_jsonb(x)||jsonb_build_object('plan',(select to_jsonb(v) from core.saas_plan_versions v where v.id=x.plan_version_id)) order by x.id) from core.saas_subscriptions x where org_id=org))::text,'sha256'),'hex')),
 'permission_hash',encode(extensions.digest(jsonb_build_object('account',account,'actor',actor,'organization',(select to_jsonb(x) from core.organizations x where id=org),
 'roles',(select jsonb_agg(to_jsonb(x) order by x.id) from core.role_assignments x where org_id=org and person_id=actor),
 'links',(select jsonb_agg(to_jsonb(x) order by x.id) from core.account_links x where org_id=org and person_id=actor),
 'overrides',(select jsonb_agg(to_jsonb(x) order by x.id) from core.permission_overrides x where org_id=org and person_id=actor))::text,'sha256'),'hex'));
 select coalesce(jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','credit_deficits','id',x->>'deficit_id'),'action','adjust','quantity',(x->>'quantity')::int,'reason','Settle existing '||(x->>'state')||' deficit; original reservation and earnings preserved')),'[]') into effects from jsonb_array_elements(items) x where (x->>'settles')::bool;
 return jsonb_build_object('sale',summary,'dependencies',dep,'effects',effects,'blockers',blockers);
end$function$;
