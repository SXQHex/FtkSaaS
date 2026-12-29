CREATE OR REPLACE FUNCTION private.document_management_directory(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare facts private.document_directory_fact[]; d core.documents; data jsonb; summary jsonb;
 view_name text:=r->>'view'; org_scope boolean:=coalesce(r->>'scope','center')='organization';can_history boolean:=true;
 org_reader boolean; bounds private.offset_page_cursor; stamp timestamptz:=statement_timestamp();
begin
 perform private.document_directory_access(r,p_org,p_center,p_actor);
 if view_name not in ('documents','versions','acceptances') then perform private.fail('VALIDATION_FAILED');end if;
 if view_name='versions' and r->>'document_id' is null then perform private.fail('VALIDATION_FAILED');end if;
 org_reader:=private.is_org_reader(p_org,p_actor);
 select coalesce(array_agg(f),'{}') into facts from private.document_requirement_rows(p_org,p_center,p_actor,p_account) f;
 if r->>'document_id' is not null then
  select x.* into d from core.documents x where x.org_id=p_org and x.id=(r->>'document_id')::uuid
   and ((org_scope and x.scope_center_id is null) or (not org_scope and (x.scope_center_id=p_center or x.scope_center_id is null and exists(select 1 from unnest(facts) f where f.document_id=x.id))))
   and exists(select 1 from core.document_versions z where z.org_id=p_org and z.document_id=x.id and
    (x.scope_center_id is not null or org_reader or exists(select 1 from unnest(facts) f where f.required_version_id=z.id)));
  if d.id is null then perform private.fail('NOT_FOUND');end if;
  can_history:=d.scope_center_id is not null or org_reader;
  if view_name='versions' and not can_history then perform private.fail('FORBIDDEN');end if;
 end if;
 bounds:=private.offset_page_bounds(r->'page',encode(extensions.digest(jsonb_build_object('actor',p_actor,'account',p_account,'request',r-'page'-'request_id')::text,'sha256'),'hex'));
 with docs as materialized (
  select 'document/'||x.id key,'document'::text kind,x.id document_id,null::uuid file_id,x.name,x.created_at,null::timestamptz expires_at,
   case when x.state<>'active' then 'inactive' else 'published' end state,case when x.scope_center_id is null then 'organization' else 'center' end scope,
   x.scope_center_id is null and not org_reader read_only,v.version_row latest,null::jsonb draft_requirements
  from core.documents x join lateral (
   select z version_row from core.document_versions z where z.org_id=p_org and z.document_id=x.id and
    (x.scope_center_id is not null or org_reader or exists(select 1 from unnest(facts) f where f.required_version_id=z.id))
   order by z.effective_at desc,z.created_at desc,z.id desc limit 1
  ) v on true
  where x.org_id=p_org and (d.id is null or x.id=d.id) and
   (org_scope and x.scope_center_id is null or not org_scope and (x.scope_center_id=p_center or x.scope_center_id is null and exists(select 1 from unnest(facts) f where f.document_id=x.id)))
   and (view_name<>'documents' or r->>'query' is null or x.name ilike '%'||(r->>'query')||'%')
  union all
  select 'file/'||f.id,'unpublished_file',null,f.id,p.name,f.created_at,f.expires_at,
   case when f.state='pending_upload' and f.expires_at<=stamp then 'expired_upload' when f.state='ready' then 'ready_unpublished' else f.state end,
   case when org_scope then 'organization' else 'center' end,p.account_id<>p_account,null::core.document_versions,case when p.account_id=p_account then p.draft_requirements end
  from core.files f join private.p05_files p on p.file_id=f.id
  where d.id is null and f.org_id=p_org and f.purpose='document' and f.center_id is not distinct from case when org_scope then null else p_center end
   and not exists(select 1 from core.document_versions v where v.org_id=p_org and v.file_id=f.id)
   and (view_name<>'documents' or r->>'query' is null or p.name ilike '%'||(r->>'query')||'%')
 ), scoped_facts as materialized (
  select f.* from unnest(facts) f join docs z on z.document_id=f.document_id
  where (r->>'version_id' is null or f.required_version_id=(r->>'version_id')::uuid)
   and (view_name<>'acceptances' or r->>'query' is null or f.display_name ilike '%'||(r->>'query')||'%')
 ), membership as materialized (
  select document_id,person_id,bool_and(accepted) accepted from scoped_facts group by document_id,person_id
 ), counts as (
  select document_id,count(*) members,count(*) filter(where not accepted) pending from membership group by document_id
 ), history as materialized (
  select a.id,v.document_id,a.document_version_id version_id,v.version_label,p.id person_id,p.display_name,
   a.accepted_at,a.context,e.rendered_document_id,e.acceptance_id evidence_id
  from core.document_acceptances a join core.document_versions v on v.org_id=a.org_id and v.id=a.document_version_id
  join docs z on z.document_id=v.document_id and not z.read_only
  join core.people p on p.org_id=a.org_id and p.id=private.p07_person_root(p_org,a.person_id)
  left join private.digital_document_acceptances e on e.org_id=a.org_id and e.acceptance_id=a.id
  where a.org_id=p_org and private.document_acceptance_center(a)=p_center and (r->>'version_id' is null or a.document_version_id=(r->>'version_id')::uuid)
   and (view_name<>'acceptances' or r->>'query' is null or p.display_name ilike '%'||(r->>'query')||'%')
 ), history_counts as (select document_id,count(*) n from history group by document_id), versions as materialized (
  select v.* from core.document_versions v where view_name='versions' and v.org_id=p_org and v.document_id=d.id
   and (r->>'version_id' is null or v.id=(r->>'version_id')::uuid)
 ), requirements as (
  select q.document_version_id,jsonb_agg(jsonb_build_object('gate',q.operation,'scope',q.scope,'renewed_acceptance',q.renewed_acceptance) order by q.id) value
  from versions v join core.document_requirements q on q.org_id=p_org and q.document_version_id=v.id group by q.document_version_id
 ), editions as materialized (
  select z.id,z.document_id,dd.name,row_number() over(partition by z.document_id order by z.created_at,z.id) edition
  from core.document_versions z join docs dd on dd.document_id=z.document_id
  where view_name='acceptances' and z.org_id=p_org
 ), required_rows as (
  -- Detail retains each context. The center page uses a pending context first.
  select distinct on (sf.document_id,sf.person_id,case when d.id is not null then sf.key end) sf.*
   from scoped_facts sf where view_name='acceptances'
   order by sf.document_id,sf.person_id,case when d.id is not null then sf.key end,sf.accepted,sf.evidence_at desc nulls last,sf.key
 ), listed as materialized (
  select null::timestamptz at_time,to_jsonb(z.created_at)#>>'{}' sort_key,z.key tie_key,item
  from docs z left join counts c using(document_id) left join history_counts h using(document_id)
  cross join lateral (select z.key,z.kind,z.document_id,z.file_id,z.name,z.created_at,z.expires_at,z.state,z.scope,z.read_only,z.draft_requirements,
   case when exists(select from private.digital_document_contents dc where dc.org_id=p_org and dc.file_id=(z.latest).file_id)
    then 'digital' else 'file' end format,
   case when (z.latest).id is not null then private.document_version_metadata(z.latest)||case when z.read_only then '{"requirements":null}'::jsonb else '{}'::jsonb end end latest_version,
   case when z.file_id is not null then 0 when not z.read_only then (select count(*) from core.document_versions v where v.org_id=p_org and v.document_id=z.document_id) end version_count,
   coalesce(c.members,0) required_members,coalesce(c.pending,0) pending_members,case when not z.read_only then coalesce(h.n,0) end acceptance_records) item
  where view_name='documents' and (coalesce(r->>'acceptance_filter','all')='all' or c.pending>0)
  union all
  select v.created_at,v.id::text,'',item from versions v left join requirements q on q.document_version_id=v.id
  cross join lateral (select v.id version_id,v.version,v.version_label,v.created_at published_at,v.effective_at,coalesce(q.value,'[]') requirements) item
  union all
  select null,f.document_id::text||'/'||f.person_id::text,f.key,item
  from required_rows f join editions rv on rv.id=f.required_version_id left join editions ev on ev.id=f.evidence_version_id
  cross join lateral (select f.*,rv.name document_name,rv.edition required_version,ev.edition evidence_version) item
  where (coalesce(r->>'acceptance_filter','all')='all' or not f.accepted)
  union all
  select null,'acceptance/'||h.id,'',item from history h
  cross join lateral (select 'acceptance/'||h.id key,'history'::text kind,h.id acceptance_id,h.document_id,h.version_id,h.version_label,h.person_id,h.display_name,h.accepted_at,h.context,
   case when h.rendered_document_id is not null and not private.rendered_document_valid(h.rendered_document_id) then 'invalidated' else 'recorded' end evidence_state,
   case when h.rendered_document_id is not null then 'server_document' when h.evidence_id is not null then 'legacy_client' else 'file' end evidence_kind) item
  where d.id is not null and view_name='acceptances' and coalesce(r->>'acceptance_filter','all')='all'
 ), selected as (
  select * from listed x order by x.at_time,x.sort_key,x.tie_key limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from listed)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item) order by x.at_time,x.sort_key,x.tie_key),'[]') from selected x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)),''::bytea order by x.at_time,x.sort_key,x.tie_key),''::bytea)),'hex') from listed x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item) order by x.at_time,x.sort_key,x.tie_key),'[]')::text) from listed x) end,stamp),jsonb_build_object(
  'published_documents',(select count(*) from docs where kind='document' and state='published'),
  'unpublished_files',(select count(*) from docs where kind='unpublished_file' and state in ('pending_upload','ready_unpublished')),
  'pending_members',(select count(*) from (select person_id from membership group by person_id having not bool_and(accepted)) pending),
  'total_members',(select count(distinct person_id) from membership),
  'last_publication',(select max((latest).created_at) from docs),'acceptance_records',(select count(*) from history))
 into data,summary from size;
 return data||jsonb_build_object('view',view_name,'summary',summary,'history_available',can_history and (view_name<>'acceptances' or d.id is not null));
end
$function$;
