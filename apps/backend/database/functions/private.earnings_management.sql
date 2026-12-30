CREATE OR REPLACE FUNCTION private.earnings_management(op text, r jsonb, org uuid, center uuid, account uuid, person uuid, operation uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare person_scope uuid[]; a core.instructor_agreements;prior core.instructor_agreements;primary_id uuid:=private.new_id(ids,2);ver bigint:=1;data jsonb;terms jsonb:=r->'terms';c core.centers;v core.policy_versions;effective timestamptz;scope_hash text;cur jsonb;items jsonb;lim int:=coalesce((r#>>'{page,limit}')::int,50);last_time timestamptz;last_id uuid;token text;
begin
 if op='instructor_agreement_publish_v1' then
  if length(btrim(r->>'reason'))=0 or (r#>>'{valid,starts_at}')::timestamptz>=(r#>>'{valid,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
  perform private.assert_resource(org,center,'person',(r->>'person_id')::uuid);
  if not exists(select 1 from core.center_disciplines x where x.org_id=org and x.center_id=center and x.discipline_id=(r->>'discipline_id')::uuid and x.state='active') then perform private.fail('NOT_FOUND');end if;
  perform private.pay_terms_validate(org,terms);
  if r->>'supersedes_id' is not null then
   select * into prior from core.instructor_agreements x where x.org_id=org and x.center_id=center and x.id=(r->>'supersedes_id')::uuid;
   if prior.id is null or prior.session_only or prior.person_id<>(r->>'person_id')::uuid or prior.discipline_id<>(r->>'discipline_id')::uuid or prior.format<>r->>'format' then perform private.fail('NOT_FOUND');end if;
   if prior.version<>(r->>'expected_version')::bigint or exists(select 1 from core.instructor_agreements x where x.org_id=org and x.supersedes_id=prior.id) then perform private.fail('VERSION_CONFLICT');end if;
   if (r#>>'{valid,starts_at}')::timestamptz<=prior.valid_from then perform private.fail('VALIDATION_FAILED');end if;
   ver:=prior.version+1;
  end if;
  -- A replacement may only overlap its own predecessor lineage. Other chains
  -- occupy their effective interval, clipped at the next immutable successor.
  if exists(
   with recursive lineage as (
    select q.id,q.supersedes_id from core.instructor_agreements q where q.org_id=org and q.id=prior.id
    union all
    select q.id,q.supersedes_id from core.instructor_agreements q join lineage l on l.supersedes_id=q.id where q.org_id=org
   )
   select 1 from core.instructor_agreements x where x.org_id=org and x.center_id=center and x.person_id=(r->>'person_id')::uuid
    and x.discipline_id=(r->>'discipline_id')::uuid and x.format=r->>'format' and not x.session_only and x.state='active'
    and not exists(select 1 from lineage l where l.id=x.id)
    and x.valid_from<(r#>>'{valid,ends_at}')::timestamptz
    and least(coalesce(x.valid_until,'infinity'),coalesce((select n.valid_from from core.instructor_agreements n where n.org_id=org and n.supersedes_id=x.id),'infinity'))>(r#>>'{valid,starts_at}')::timestamptz
  ) then perform private.fail('VERSION_CONFLICT');end if;
  insert into core.instructor_agreements(id,org_id,center_id,person_id,discipline_id,format,valid_from,valid_until,model,terms,state,supersedes_id,version,published_at)
   values(primary_id,org,center,(r->>'person_id')::uuid,(r->>'discipline_id')::uuid,r->>'format',(r#>>'{valid,starts_at}')::timestamptz,(r#>>'{valid,ends_at}')::timestamptz,terms->>'model',terms,'active',prior.id,ver,clock_timestamp());
  -- Existing assignments remain pinned until a replacement offer is accepted.
 elsif op='negcredit_valuation_set_v1' then
  select * into c from core.centers x where x.org_id=org and x.id=center for update;
  if exists(select 1 from private.valuation_at(org,null,(r->>'discipline_id')::uuid,r->>'format',(r->>'effective_at')::timestamptz) x where x.mandatory)
  or exists(select 1 from private.valuation_at(org,null,(r->>'discipline_id')::uuid,r->>'format',clock_timestamp()) x where x.mandatory) then perform private.fail('FORBIDDEN');end if;
  if c.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if not exists(select 1 from core.center_disciplines x where x.org_id=org and x.center_id=center and x.discipline_id=(r->>'discipline_id')::uuid and x.state='active') then perform private.fail('NOT_FOUND');end if;
  select * into v from core.policy_versions x where x.org_id=org and x.scope_center_id=center and x.key='negative_valuation'
   and x.value->>'discipline_id'=r->>'discipline_id' and x.value->>'format'=r->>'format' order by x.version desc,x.id desc limit 1;
  insert into core.policy_versions(id,org_id,scope_center_id,key,effective_at,mandatory,value,previous_id,version)
   values(primary_id,org,center,'negative_valuation',(r->>'effective_at')::timestamptz,false,jsonb_build_object('kind','valuation','discipline_id',r->'discipline_id','format',r->'format','amount_minor',r->'amount_minor','currency',r->'currency'),v.id,coalesce(v.version,0)+1);
  update core.centers set version=version+1 where org_id=org and id=center returning version into ver;
 elsif op='management_state_get_v1' then
  if r->>'operation'<>'negcredit_valuation_set_v1' or r#>>'{selector,operation}'<>r->>'operation' then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  select * into c from core.centers x where x.org_id=org and x.id=center;
  select * into v from core.policy_versions x where x.org_id=org and x.scope_center_id=center and x.key='negative_valuation'
   and x.value->>'discipline_id'=r#>>'{selector,key,discipline_id}' and x.value->>'format'=r#>>'{selector,key,format}' order by x.version desc,x.id desc limit 1;
  data:=jsonb_build_object('operation',r->'operation','entity',jsonb_build_object('type','centers','id',center),'exists',v.id is not null,'state',case when v.id is null then null else 'active' end,
   'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','centers','id',center),'version',c.version)),'as_of',clock_timestamp(),
   'current',jsonb_build_object('operation',r->'operation','values',case when v.id is null then '{}'::jsonb else v.value-'kind'||jsonb_build_object('effective_at',v.effective_at) end));
  return jsonb_build_object('data',jsonb_build_object('items',jsonb_build_array(data),'next_cursor',null,'as_of',clock_timestamp()),'primary_id',center,'subject','centers');
 elsif op='instructor_agreements_list_v1' then
  if r?'all_people' then
   if r->'all_people'<>'true'::jsonb or r?'person_id' or r?'person_ids' then perform private.fail('VALIDATION_FAILED');end if;
  elsif r?'person_ids' then
   if r?'person_id' or jsonb_typeof(r->'person_ids') is distinct from 'array' then perform private.fail('VALIDATION_FAILED');end if;
   person_scope:=array(select value::uuid from jsonb_array_elements_text(r->'person_ids'));
   if cardinality(person_scope) not between 1 and 50
    or cardinality(person_scope)<>(select count(distinct id) from unnest(person_scope) ids(id))
   then perform private.fail('VALIDATION_FAILED');end if;
  else
   person_scope:=array[(r->>'person_id')::uuid];
  end if;
  if coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
  scope_hash:=md5(jsonb_build_object('actor',account,'request',r-'request_id'-'page','operation',op)::text);
  if r#>>'{page,cursor}' is not null then
   begin
    cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
    if cur->>'scope' is distinct from scope_hash then perform private.fail('VALIDATION_FAILED');end if;
    last_time:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;
   exception when others then perform private.fail('VALIDATION_FAILED');end;
  end if;
  select coalesce(jsonb_agg(x.data order by x.created_at,x.id),'[]'::jsonb) into items from (
   select a.created_at,a.id,jsonb_build_object('id',a.id,'version',a.version,'person_id',a.person_id,'subscriber_number',private.subscriber_number(org,a.person_id),'center_id',a.center_id,'discipline_id',a.discipline_id,'format',a.format,
    'valid',jsonb_build_object('starts_at',a.valid_from,'ends_at',a.valid_until),'supersedes_id',a.supersedes_id,'terms',a.terms,'published_at',a.published_at,'session_only',a.session_only) data
    from core.instructor_agreements a where a.org_id=org and a.center_id=center and (r?'all_people' or a.person_id=any(person_scope)) and (last_id is null or (a.created_at,a.id)>(last_time,last_id)) order by a.created_at,a.id limit lim+1
  ) x;
  if jsonb_array_length(items)>lim then
   items:=items-(jsonb_array_length(items)-1);
   token:=encode(convert_to(jsonb_build_object('scope',scope_hash,'at',(select created_at from core.instructor_agreements z where z.org_id=org and z.id=(items->-1->>'id')::uuid),'id',items->-1->'id')::text,'utf8'),'hex');
  end if;
  if (r->>'include_acceptance')::boolean then
   with page as (select value,ordinality from jsonb_array_elements(items) with ordinality),
   evidence as (
    select e.agreement_id,bool_or(case when e.rendered_document_id is null then true else private.rendered_document_valid(e.rendered_document_id) end) accepted
    from page p join private.digital_agreement_acceptances e on e.org_id=org and e.agreement_id=(p.value->>'id')::uuid
    where private.p07_same_person(org,e.person_id,(p.value->>'person_id')::uuid) group by e.agreement_id)
   select coalesce(jsonb_agg(p.value||jsonb_build_object('document_status',case when e.accepted then 'accepted' when e.agreement_id is null then 'pending' else 'invalidated' end) order by p.ordinality),'[]')
   into items from page p left join evidence e on e.agreement_id=(p.value->>'id')::uuid;
  end if;
  if r?'week_start' then
   with page as (select value,ordinality,(value->>'id')::uuid ag from jsonb_array_elements(items) with ordinality),
   duties as materialized (
    select p.ag,s.id session_id from page p
    join core.session_assignments q on q.org_id=org and q.center_id=center and q.agreement_id=p.ag and q.person_id=(p.value->>'person_id')::uuid and q.duty='instructor' and q.state='active'
    join private.instructor_offers z on z.org_id=org and z.center_id=center and z.id=q.offer_id and z.state='accepted' and z.agreement_id=p.ag and z.person_id=q.person_id
    join core.sessions s on s.org_id=org and s.center_id=center and s.id=q.session_id and s.state='planned' and s.attendance_state='open'
    join core.centers ct on ct.org_id=org and ct.id=center
    where s.starts_at>=((r->>'week_start')::date::timestamp at time zone ct.timezone)
     and s.starts_at<(((r->>'week_start')::date+7)::timestamp at time zone ct.timezone)
     and s.starts_at>= (p.value#>>'{valid,starts_at}')::timestamptz and s.starts_at<coalesce((p.value#>>'{valid,ends_at}')::timestamptz,'infinity')
     and s.discipline_id=(p.value->>'discipline_id')::uuid and s.format=p.value->>'format'
     and z.sessions @> jsonb_build_array(jsonb_build_object('session_id',s.id))
   ), booked as (
    select v.session_id,jsonb_agg(jsonb_build_object('reservation_id',v.id,'sale_id',case when v.source_sale_id is null and df.id is not null then null else a.sale_id end,'product_id',case when v.source_sale_id is null and df.id is not null then null else p.product_id end,'kind',coalesce(p.kind,'credits'),
 'trial',v.trial_offer_id is not null and coalesce((o.terms_snapshot->>'price_minor')::bigint=0,true),'quantity',coalesce(a.quantity,df.quantity,1),'unit_minor',case when v.source_sale_id is null and df.id is not null then v.negative_basis_minor::numeric else case when p.kind='credits' then sl.net_minor::numeric/nullif(p.credits,0) else null end end::text,
 'currency',case when v.source_sale_id is null and df.id is not null then v.negative_basis_currency else sl.currency end,'negative',v.source_sale_id is null and df.id is not null)) as participants
 from (select distinct session_id from duties) ids_in_week join core.reservations v on v.session_id=ids_in_week.session_id
 left join lateral(select x.* from core.entitlement_allocations x where x.org_id=org and x.reservation_id=v.id order by x.created_at desc,x.id desc limit 1) a on true
 left join lateral(select x.* from core.credit_deficits x where x.org_id=org and x.reservation_id=v.id order by x.created_at desc,x.id desc limit 1) df on true
 left join core.sales sl on sl.org_id=org and sl.id=a.sale_id left join core.product_versions p on p.org_id=org and p.id=sl.product_version_id
 left join core.trial_offers o on o.org_id=v.org_id and o.id=v.trial_offer_id
 where v.org_id=org and v.state='active' group by v.session_id
   ), amounts as materialized (
    select q.ag,coalesce(jsonb_array_length(b.participants),0) n,private.studio_estimate(org,p.value->'terms',coalesce(b.participants,'[]')) amount
    from duties q join page p using(ag) left join booked b using(session_id)
   ), totals as (
    select ag,count(*) sessions,sum(n) reservations,count(*)-count(amount) unknowns,sum(amount) amount from amounts group by ag
   )
   select coalesce(jsonb_agg(p.value||jsonb_build_object('weekly_estimate',jsonb_build_object(
    'currency',p.value#>>'{terms,currency}','session_count',coalesce(t.sessions,0),'reservation_count',coalesce(t.reservations,0),
    'unknown_sessions',coalesce(t.unknowns,0),'total_minor',case when coalesce(t.unknowns,0)=0 then coalesce(t.amount,0)::text end)) order by p.ordinality),'[]')
   into items from page p left join totals t using(ag);
  end if;
  return jsonb_build_object('data',jsonb_build_object('items',items,'next_cursor',token),'primary_id',null,'subject','instructor_agreements');
 else perform private.fail('NOT_FOUND');end if;
 return jsonb_build_object('data',jsonb_build_object('operation_id',operation,'primary_id',primary_id,'version',ver,'replayed',false,'related','[]'::jsonb),'primary_id',primary_id,'subject',case when op='instructor_agreement_publish_v1' then 'instructor_agreements' else 'policy_versions' end);
end$function$;
