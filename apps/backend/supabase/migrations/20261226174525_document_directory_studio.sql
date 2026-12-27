begin;
-- Keep all edits to already deployed functions conditional on the reviewed source.
create function pg_temp.edit_document_directory_studio(fn regprocedure, prior text, replacement text)
returns void language plpgsql set search_path='' as $$
declare src text:=pg_get_functiondef(fn);
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %: %',fn,left(prior,70);end if;
 execute replace(src,prior,replacement);
end$$;

alter table private.p05_files add column draft_requirements jsonb;

select pg_temp.edit_document_directory_studio('private.document_management_directory(jsonb,uuid,uuid,uuid,uuid)',
$before$view_name<>'documents' and r->>'document_id' is null$before$,
$after$view_name='versions' and r->>'document_id' is null$after$);

select pg_temp.edit_document_directory_studio('private.document_management_directory(jsonb,uuid,uuid,uuid,uuid)',
$before$v.version_row latest$before$,
$after$v.version_row latest,null::jsonb draft_requirements$after$);

select pg_temp.edit_document_directory_studio('private.document_management_directory(jsonb,uuid,uuid,uuid,uuid)',
$before$p.account_id<>p_account,null::core.document_versions$before$,
$after$p.account_id<>p_account,null::core.document_versions,case when p.account_id=p_account then p.draft_requirements end$after$);

select pg_temp.edit_document_directory_studio('private.document_management_directory(jsonb,uuid,uuid,uuid,uuid)',
$before$z.state,z.scope,z.read_only,$before$,
$after$z.state,z.scope,z.read_only,z.draft_requirements,
   case when exists(select from private.digital_document_contents dc where dc.org_id=p_org and dc.file_id=(z.latest).file_id)
    then 'digital' else 'file' end format,$after$);

select pg_temp.edit_document_directory_studio('private.document_management_directory(jsonb,uuid,uuid,uuid,uuid)',
$before$), listed as materialized ($before$,
$after$), editions as materialized (
  select z.id,z.document_id,dd.name,row_number() over(partition by z.document_id order by z.created_at,z.id) edition
  from core.document_versions z join docs dd on dd.document_id=z.document_id
  where view_name='acceptances' and z.org_id=p_org
 ), required_rows as (
  -- Detail retains each context. The center page uses a pending context first.
  select distinct on (sf.document_id,sf.person_id,case when d.id is not null then sf.key end) sf.*
   from scoped_facts sf where view_name='acceptances'
   order by sf.document_id,sf.person_id,case when d.id is not null then sf.key end,sf.accepted,sf.evidence_at desc nulls last,sf.key
 ), listed as materialized ($after$);

select pg_temp.edit_document_directory_studio('private.document_management_directory(jsonb,uuid,uuid,uuid,uuid)',
$before$select null,f.key,'',f from scoped_facts f where view_name='acceptances' and$before$,
$after$select null,f.document_id::text||'/'||f.person_id::text,f.key,item
  from required_rows f join editions rv on rv.id=f.required_version_id left join editions ev on ev.id=f.evidence_version_id
  cross join lateral (select f.*,rv.name document_name,rv.edition required_version,ev.edition evidence_version) item
  where$after$);

select pg_temp.edit_document_directory_studio('private.document_management_directory(jsonb,uuid,uuid,uuid,uuid)',
$before$where view_name='acceptances' and coalesce(r->>'acceptance_filter'$before$,
$after$where d.id is not null and view_name='acceptances' and coalesce(r->>'acceptance_filter'$after$);

select pg_temp.edit_document_directory_studio('private.document_management_directory(jsonb,uuid,uuid,uuid,uuid)',
$before$'history_available',can_history$before$,
$after$'history_available',can_history and (view_name<>'acceptances' or d.id is not null)$after$);

create function private.check_document_scope(org uuid,c uuid,req jsonb)
returns void language plpgsql stable security invoker set search_path='' as $$
declare kv text;entry jsonb;
begin
   if c is not null and (coalesce(jsonb_array_length(req#>'{scope,center_ids}'),0)<>1 or req#>>'{scope,center_ids,0}'<>c::text) then perform private.fail('FORBIDDEN');end if;
   for kv,entry in select key,value from jsonb_each(req->'scope') loop
    if kv not in ('center_ids','product_version_ids','session_ids','event_ids') then perform private.fail('VALIDATION_FAILED');end if;
    if exists(select 1 from jsonb_array_elements_text(entry) x where case kv
     when 'center_ids' then not exists(select 1 from core.centers where org_id=org and id=x::uuid and (c is null or id=c))
     when 'product_version_ids' then not exists(select 1 from core.product_versions where org_id=org and id=x::uuid and (c is null or center_id=c))
     when 'session_ids' then not exists(select 1 from core.sessions where org_id=org and id=x::uuid and (c is null or center_id=c))
     when 'event_ids' then not exists(select 1 from core.events where org_id=org and id=x::uuid and (c is null or center_id=c)) end) then perform private.fail('NOT_FOUND');end if;
   end loop;
end$$;

select pg_temp.edit_document_directory_studio('private.p05_documents(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)',
$before$   if c is not null and (coalesce(jsonb_array_length(req#>'{scope,center_ids}'),0)<>1 or req#>>'{scope,center_ids,0}'<>c::text) then perform private.fail('FORBIDDEN');end if;
   for kv,entry in select key,value from jsonb_each(req->'scope') loop
    if kv not in ('center_ids','product_version_ids','session_ids','event_ids') then perform private.fail('VALIDATION_FAILED');end if;
    if exists(select 1 from jsonb_array_elements_text(entry) x where case kv
     when 'center_ids' then not exists(select 1 from core.centers where org_id=org and id=x::uuid and (c is null or id=c))
     when 'product_version_ids' then not exists(select 1 from core.product_versions where org_id=org and id=x::uuid and (c is null or center_id=c))
     when 'session_ids' then not exists(select 1 from core.sessions where org_id=org and id=x::uuid and (c is null or center_id=c))
     when 'event_ids' then not exists(select 1 from core.events where org_id=org and id=x::uuid and (c is null or center_id=c)) end) then perform private.fail('NOT_FOUND');end if;
   end loop;
$before$,
$after$   perform private.check_document_scope(org,c,req);
$after$);

select pg_temp.edit_document_directory_studio('private.p05_documents(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)',
$before$insert into private.p05_files values(fid,account,r->>'name');$before$,
$after$for req in select value from jsonb_array_elements(r->'requirements') loop
   perform private.check_document_scope(org,center,req);
  end loop;
  insert into private.p05_files(file_id,account_id,name,draft_requirements) values(fid,account,r->>'name',r->'requirements');$after$);

select pg_temp.edit_document_directory_studio('private.p05_documents(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)',
$before$insert into private.p05_files values(fid,account,r#>>'{digital_content,name}');$before$,
$after$insert into private.p05_files(file_id,account_id,name) values(fid,account,r#>>'{digital_content,name}');$after$);

select pg_temp.edit_document_directory_studio('private.content_catalog_access(jsonb,uuid,uuid,uuid,boolean)',
$before$if sk='platform' then$before$,
$after$if r?'page' then
  if org is null or center is null or sk is distinct from 'center:'||org||':'||center or r?'code' or r?'channel' then perform private.fail('FORBIDDEN');end if;
  perform private.p05_configuration(org,center,person,jsonb_build_object('kind','center','center_id',center));
  perform private.require_feature(org,'F30');
 elsif sk='platform' then$after$);

select pg_temp.edit_document_directory_studio('private.content_catalog_execute(text,jsonb,uuid[])',
$before$declare t private.content_templates;data jsonb;$before$,
$after$declare t private.content_templates;data jsonb;allow_agreements boolean:=false;bounds private.offset_page_cursor;$after$);

select pg_temp.edit_document_directory_studio('private.content_catalog_execute(text,jsonb,uuid[])',
$before$else
  select jsonb_build_object('items',$before$,
$after$elsif op='content_catalog_get_v1' and r?'page' then
  begin perform private.require_feature((r->>'org_id')::uuid,'F20');allow_agreements:=true;
  exception when sqlstate 'P0001' then if sqlerrm<>'PLAN_FEATURE_UNAVAILABLE' then raise;end if;end;
  bounds:=private.offset_page_bounds(r->'page',md5((r-'request_id'-'page')::text));
  with catalog as materialized (
   select c.id,c.created_at,c.code,c.channel,c.language,c.version,c.revision,coalesce(nullif(c.content->>'name',''),c.code) as name,
    case when i.template_id is not null then 'invalidated' when z.template_id is not null then 'retired' else c.state end state
   from private.content_templates c left join private.content_retirements z on z.template_id=c.id
   left join private.content_invalidations i on i.template_id=c.id
   where c.scope_key=r->>'scope_key' and c.org_id=(r->>'org_id')::uuid and c.center_id=(r->>'center_id')::uuid and c.channel='document'
    and (c.code like 'document.%' or c.code like 'notice.sharing.%' or allow_agreements and c.code='instructor.agreement')
  ), selected as (select * from catalog order by created_at,id limit bounds.page_limit offset bounds.page_offset)
  select private.offset_page_result('[]',bounds,count(*),case when bounds.has_cursor or count(*)>bounds.page_limit then
   'v2:'||encode(sha256(string_agg(sha256(pg_catalog.record_send(q)),''::bytea order by created_at,id)),'hex') end,null,statement_timestamp())
   ||jsonb_build_object('entries',(select coalesce(jsonb_agg(to_jsonb(x)-'created_at'-'id' order by x.created_at,x.id),'[]') from selected x))
   into data from catalog q;
 else
  select jsonb_build_object('items',$after$);

-- The scope check resolves the native context. Reuse it rather than resolving twice per row.
create function private.checked_document_context(org uuid,center uuid,actor uuid,target uuid,r jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare ctx jsonb;c uuid;
begin
  if r#>>'{context,on_behalf_of_person_id}' is not null then perform private.fail('FORBIDDEN');end if;
  if r#>>'{context,subject,type}'='events'
     and exists(select from core.events e where e.org_id=org and e.id=(r#>>'{context,subject,id}')::uuid and e.state='draft') then
   perform private.fail('NOT_FOUND');
  end if;
  if r#>>'{context,gate}'='event_registration' and r#>>'{context,product_version_id}' is not null
     and r#>>'{context,subject,type}' in ('events','event_registrations')
     and not ((r->'context')?'event_registration_preview_id') and not exists(
    select from core.event_registrations v
    join core.entitlement_allocations a on a.org_id=v.org_id and a.event_registration_id=v.id and a.state in ('reserved','consumed')
    join core.sales s on s.org_id=v.org_id and s.id=a.sale_id
    where v.org_id=org and v.state='active'
     and (case r#>>'{context,subject,type}' when 'events' then v.event_id else v.id end)=(r#>>'{context,subject,id}')::uuid
     and private.p07_same_person(org,v.person_id,target) and s.product_version_id=(r#>>'{context,product_version_id}')::uuid
   ) then perform private.fail('NOT_FOUND');end if;
  ctx:=private.p05_context(org,center,target,r->'context');c:=(ctx->>'center_id')::uuid;
  if actor<>target and not coalesce(private.person_operational_access(org,actor,c,target),false) and not private.is_org_reader(org,actor) then perform private.fail('FORBIDDEN');end if;
  if actor=target and not exists(select 1 from private.person_center_relationships where org_id=org and center_id=c and person_id=actor and state='active') and not private.is_manager(org,actor,c) then perform private.fail('FORBIDDEN');end if;
  return ctx;
end$$;

select pg_temp.edit_document_directory_studio('private.p05_access(text,jsonb,uuid,uuid,uuid,uuid)',
$before$  if r#>>'{context,on_behalf_of_person_id}' is not null then perform private.fail('FORBIDDEN');end if;
  if r#>>'{context,subject,type}'='events'
     and exists(select from core.events e where e.org_id=org and e.id=(r#>>'{context,subject,id}')::uuid and e.state='draft') then
   perform private.fail('NOT_FOUND');
  end if;
  if r#>>'{context,gate}'='event_registration' and r#>>'{context,product_version_id}' is not null
     and r#>>'{context,subject,type}' in ('events','event_registrations')
     and not ((r->'context')?'event_registration_preview_id') and not exists(
    select from core.event_registrations v
    join core.entitlement_allocations a on a.org_id=v.org_id and a.event_registration_id=v.id and a.state in ('reserved','consumed')
    join core.sales s on s.org_id=v.org_id and s.id=a.sale_id
    where v.org_id=org and v.state='active'
     and (case r#>>'{context,subject,type}' when 'events' then v.event_id else v.id end)=(r#>>'{context,subject,id}')::uuid
     and private.p07_same_person(org,v.person_id,target) and s.product_version_id=(r#>>'{context,product_version_id}')::uuid
   ) then perform private.fail('NOT_FOUND');end if;
  ctx:=private.p05_context(org,center,target,r->'context');c:=(ctx->>'center_id')::uuid;
  if actor<>target and not coalesce(private.person_operational_access(org,actor,c,target),false) and not private.is_org_reader(org,actor) then perform private.fail('FORBIDDEN');end if;
  if actor=target and not exists(select 1 from private.person_center_relationships where org_id=org and center_id=c and person_id=actor and state='active') and not private.is_manager(org,actor,c) then perform private.fail('FORBIDDEN');end if;
$before$,
$after$  perform private.checked_document_context(org,center,actor,target,r);
$after$);

select pg_temp.edit_document_directory_studio('private.document_management_requirements(uuid,uuid,uuid,uuid,uuid,jsonb)',
$before$ perform private.p05_access('document_requirements_get_v1',r,p_org,p_center,p_actor,p_account);
 facts:=private.p05_context(p_org,p_center,p_target,ctx);$before$,
$after$ facts:=private.checked_document_context(p_org,p_center,p_actor,p_target,r);$after$);

-- An issued purchase preview is pinned. Only live contexts can acquire new requirements.
create function private.publication_context(o uuid,c uuid,actor uuid,account uuid,target uuid,ctx jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
 return private.checked_document_context(o,c,actor,target,jsonb_build_object('person_id',target,'context',ctx));
exception when sqlstate 'P0001' then
 if sqlerrm in ('NOT_FOUND','FORBIDDEN','PLAN_FEATURE_UNAVAILABLE','PLAN_LIMIT_REACHED') then return null;end if;raise;
end$$;
create function private.publication_counts(r jsonb,o uuid,actor uuid,account uuid,affected jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
 with centers as materialized (
  select id from core.centers where org_id=o and state='active' and
    (r#>>'{scope,kind}'='organization' or id=(r#>>'{scope,center_id}')::uuid)
 ), gates as materialized (select value q from jsonb_array_elements(r->'requirements')),
 contexts as materialized (
  select c.id center_id,x.person_id,x.context from centers c cross join lateral private.document_active_contexts(o,c.id,null) x
  where x.context->>'gate' in (select q->>'gate' from gates)
    or r->>'document_id' is not null and x.context?'purchase_preview_id'
 ), live as materialized (
  select x.person_id,x.context,private.publication_context(o,x.center_id,actor,account,x.person_id,x.context) facts
  from contexts x where not x.context?'purchase_preview_id'
 ), previous as materialized (
  select distinct private.p07_person_root(o,a.person_id) person_id,a.context->>'gate' gate
  from core.document_acceptances a join core.document_versions v on v.org_id=o and v.id=a.document_version_id
  left join private.digital_document_acceptances e on e.org_id=o and e.acceptance_id=a.id
  where a.org_id=o and v.document_id=(r->>'document_id')::uuid
   and (not r?'digital_content' or e.rendered_document_id is null or private.rendered_document_valid(e.rendered_document_id))
 ), pending as (
  select x.person_id from live x join gates g on g.q->>'gate'=x.context->>'gate'
  left join previous p on p.person_id=x.person_id and p.gate=g.q->>'gate'
  where x.facts is not null and private.p05_scope_matches(g.q->'scope',x.facts)
   and ((g.q->>'renewed_acceptance')::bool or p.person_id is null)
  union
  select x.person_id from contexts x where x.context?'purchase_preview_id' and r->>'document_id' is not null
   and exists(select from jsonb_array_elements(private.document_management_requirements(o,x.center_id,actor,account,x.person_id,x.context)) q
    where q->>'id'=r->>'document_id' and not (q->>'accepted')::bool)
 )
 select jsonb_build_object('pending_members',(select count(*) from pending),
  'active_members',(select count(distinct cr.person_id) from core.center_relationships cr join centers c on c.id=cr.center_id
    join core.people p on p.id=cr.person_id and p.org_id=o and p.state='active' where cr.org_id=o and cr.kind='student' and cr.state='active'),
  'protected_sessions',(select count(distinct v.session_id) from jsonb_array_elements(affected) a
   join core.reservations v on v.org_id=o and v.id=(a#>>'{subject,id}')::uuid where a#>>'{subject,type}'='reservations'))
$$;

select pg_temp.edit_document_directory_studio('private.p05_publication_preview(jsonb,uuid,uuid,uuid,uuid[],jsonb)',
$before$dep jsonb;$before$,
$after$dep jsonb;counts jsonb;$after$);

select pg_temp.edit_document_directory_studio('private.p05_publication_preview(jsonb,uuid,uuid,uuid,uuid[],jsonb)',
$before$'affected',affected),(result$before$,
$after$'affected',affected,'counts',counts),(result$after$);

select pg_temp.edit_document_directory_studio('private.p05_publication_check(jsonb,uuid,uuid,uuid)',
$before$is distinct from p.dependencies then$before$,
$after$is distinct from p.dependencies then perform private.fail('PREVIEW_STALE');end if;
 if data.payload?'counts' and data.payload->'counts' is distinct from private.publication_counts(r,org,actor,account,affected) then$after$);

select pg_temp.edit_document_directory_studio('private.p05_publication_preview(jsonb,uuid,uuid,uuid,uuid[],jsonb)',
$before$dep:=private.p05_publication_dependencies(r,org,actor,account,affected);$before$,
$after$perform private.check_document_scope(org,(r#>>'{scope,center_id}')::uuid,q) from jsonb_array_elements(r->'requirements') q;
 counts:=private.publication_counts(r,org,actor,account,affected);
 dep:=private.p05_publication_dependencies(r,org,actor,account,affected);$after$);

select pg_temp.edit_document_directory_studio('private.p05_publication_preview(jsonb,uuid,uuid,uuid,uuid[],jsonb)',
$before$'preserves_reservations',true),$before$,
$after$'preserves_reservations',true)||counts,$after$);

revoke all on function private.checked_document_context(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.checked_document_context(uuid,uuid,uuid,uuid,jsonb) to service_role;

revoke all on function private.check_document_scope(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.check_document_scope(uuid,uuid,jsonb) to service_role;

revoke all on function private.publication_context(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.publication_context(uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;

revoke all on function private.publication_counts(jsonb,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.publication_counts(jsonb,uuid,uuid,uuid,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
