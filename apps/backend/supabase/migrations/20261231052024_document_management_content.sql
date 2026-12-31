begin;
-- XREQ-123/124: existing evidence remains immutable. Legacy document types are
-- not inferred from a display name; only explicit typed publication sets them.
alter table core.documents add column if not exists document_type text
 check(document_type in ('custom','privacy_notice','explicit_consent','marketing_consent','membership_agreement'));
create unique index document_organization_type on core.documents(org_id,document_type)
 where scope_center_id is null and document_type in ('privacy_notice','explicit_consent','marketing_consent','membership_agreement');

create function private.document_publication_type(r jsonb,p_org uuid,p_center uuid) returns text
language plpgsql stable security invoker set search_path='' as $$
declare existing_type text; selected_type text; did uuid:=(r->>'document_id')::uuid;
begin
 if did is not null then
  select d.document_type into existing_type from core.documents d where d.org_id=p_org and d.id=did;
 end if;
 selected_type:=coalesce(r->>'document_type',existing_type,'custom');
 if selected_type not in ('custom','privacy_notice','explicit_consent','marketing_consent','membership_agreement') then perform private.fail('VALIDATION_FAILED');end if;
 if existing_type is not null and existing_type<>selected_type then perform private.fail('VALIDATION_FAILED');end if;
 if selected_type<>'custom' then
  if p_center is not null then perform private.fail('FORBIDDEN');end if;
  if exists(select 1 from core.documents d where d.org_id=p_org and d.scope_center_id is null and d.document_type=selected_type and d.id is distinct from did) then perform private.fail('VERSION_CONFLICT');end if;
  if exists(select 1 from jsonb_array_elements(r->'requirements') q where q->'scope' is distinct from '{}'::jsonb) then perform private.fail('VALIDATION_FAILED');end if;
 end if;
 return selected_type;
end$$;

-- The selected version is authorized independently of a person's transaction.
-- Center readers may read only the current active organization version.
create function private.document_management_content(r jsonb,p_org uuid,p_center uuid,p_actor uuid,p_account uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare s jsonb:=r->'content_selector'; org_scope boolean:=coalesce(r->>'scope','center')='organization';
 d core.documents; v core.document_versions; f core.files; digital private.digital_document_contents; result jsonb;
begin
 perform private.document_directory_access(r,p_org,p_center,p_actor);
 if s?'version_id' and not(s?'draft_file_id') then
  select x.* into v from core.document_versions x where x.org_id=p_org and x.id=(s->>'version_id')::uuid;
  select x.* into d from core.documents x where x.org_id=p_org and x.id=v.document_id;
  if d.id is null or (r?'document_id' and d.id is distinct from (r->>'document_id')::uuid)
   or (org_scope and d.scope_center_id is not null)
   or (not org_scope and d.scope_center_id is not null and d.scope_center_id<>p_center) then perform private.fail('NOT_FOUND');end if;
  if d.scope_center_id is null and not private.is_org_reader(p_org,p_actor) then
   if d.state<>'active' or v.id is distinct from (select z.id from core.document_versions z where z.org_id=p_org and z.document_id=d.id and z.effective_at<=statement_timestamp() order by z.effective_at desc,z.created_at desc,z.id desc limit 1) then perform private.fail('FORBIDDEN');end if;
  end if;
  select x.* into f from core.files x where x.org_id=p_org and x.id=v.file_id and x.center_id is not distinct from d.scope_center_id;
  if f.checksum is distinct from v.content_hash then perform private.fail('INTEGRITY_VIOLATION');end if;
 elsif s?'draft_file_id' and not(s?'version_id') and not(r?'document_id') then
  f:=private.p05_file_access(p_org,case when org_scope then null else p_center end,p_actor,p_account,(s->>'draft_file_id')::uuid);
  if f.center_id is distinct from (case when org_scope then null else p_center end) or exists(select 1 from core.document_versions z where z.org_id=p_org and z.file_id=f.id) then perform private.fail('NOT_FOUND');end if;
 else perform private.fail('VALIDATION_FAILED');end if;
 if f.id is null or f.purpose<>'document' then perform private.fail('NOT_FOUND');end if;
 if f.state<>'ready' then perform private.fail('NOT_FOUND');end if;
 if f.checksum is null or f.checksum !~ '^[a-f0-9]{64}$' or f.size_bytes not between 1 and 2097152 or f.mime not in ('text/plain','application/pdf') or f.object_key<>p_org::text||'/'||f.id::text then perform private.fail('INTEGRITY_VIOLATION');end if;
 result:=jsonb_build_object('file_id',f.id,'version_id',v.id,'checksum',f.checksum,'bytes',f.size_bytes,'mime',f.mime);
 select x.* into digital from private.digital_document_contents x where x.org_id=p_org and x.file_id=f.id;
 if digital.file_id is not null then
  if v.id is null or f.mime<>'text/plain' or digital.content_hash is distinct from f.checksum or private.digital_document_hash(digital.content) is distinct from f.checksum or octet_length(digital.content->>'text')<>f.size_bytes then perform private.fail('INTEGRITY_VIOLATION');end if;
  return result||jsonb_build_object('format','digital','digital_content',digital.content);
 end if;
 return result||jsonb_build_object('format','file');
end$$;
revoke all on function private.document_publication_type(jsonb,uuid,uuid),private.document_management_content(jsonb,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.document_publication_type(jsonb,uuid,uuid),private.document_management_content(jsonb,uuid,uuid,uuid,uuid) to service_role;

CREATE OR REPLACE FUNCTION private.p05_access(op text, r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare c uuid;f core.files;ctx jsonb;target uuid;
begin
 if op='file_upload_complete_v1' and exists(select 1 from core.files where org_id=org and id=(r->>'file_id')::uuid and purpose='import') then perform private.p06_import_file_access(org,center,actor,account,(r->>'file_id')::uuid);return;end if;
 if op='document_accept_v1' and r->>'operation'='document_accept_v1' and not(r?'context') then
  perform private.require_feature(org,'F30');
  if not exists(select 1 from core.document_acceptances where org_id=org and person_id=actor and document_version_id=(r->>'document_version_id')::uuid) then perform private.fail('NOT_FOUND');end if;return;
 end if;
 if op='document_upload_prepare_v1' then c:=private.p05_configuration(org,center,actor,case when center is null then '{"kind":"organization"}'::jsonb else jsonb_build_object('kind','center','center_id',center) end);perform private.require_feature(org,'F30');
 elsif op in ('document_version_publish_v1','document_publication_preview_v1') then
  c:=private.p05_configuration(org,center,actor,r->'scope');perform private.require_feature(org,'F30');
  if r?'digital_content' then
   if r?'file_id' then perform private.fail('VALIDATION_FAILED');end if;perform private.digital_document_hash(r->'digital_content');
  else
  f:=private.p05_file_access(org,c,actor,account,(r->>'file_id')::uuid);
  if f.center_id is distinct from c then perform private.fail('NOT_FOUND');end if;
  end if;
  if r->>'document_id' is not null and not exists(select 1 from core.documents where org_id=org and id=(r->>'document_id')::uuid and scope_center_id is not distinct from c and state='active') then perform private.fail('NOT_FOUND');end if;
  perform private.document_publication_type(r,org,c);
 elsif op='file_upload_complete_v1' then f:=private.p05_file_access(org,center,actor,account,(r->>'file_id')::uuid);
 elsif op in ('document_requirements_get_v1','document_accept_v1') then
  target:=case when op='document_requirements_get_v1' then coalesce((r->>'person_id')::uuid,actor) else actor end;
  perform private.checked_document_context(org,center,actor,target,r);
 elsif op='notification_mark_read_v1' then
  if not exists(select 1 from core.notifications where org_id=org and id=(r->>'notification_id')::uuid and recipient_person_id=actor) then perform private.fail('NOT_FOUND');end if;perform private.require_feature(org,'F26');
 elsif op in ('notification_preferences_set_v1','notifications_list_v1') then perform private.require_feature(org,'F26');
  if op='notification_preferences_set_v1' then perform private.notification_channel_guard(r);end if;
 elsif op in ('segment_save_v1','automation_save_v1') then
  c:=private.p05_configuration(org,center,actor,r->'scope');perform private.require_feature(org,'F24');
 else perform private.fail('FORBIDDEN');end if;
end$function$;

CREATE OR REPLACE FUNCTION private.p05_documents(op text, r jsonb, org uuid, center uuid, actor uuid, account uuid, operation uuid, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare f core.files;cfg private.p05_upload_configuration;fid uuid:=private.new_id(ids,2);did uuid;vid uuid;idx int:=30;c uuid;req jsonb;kv text;entry jsonb;requirements jsonb;ctx jsonb;subject text:='files';data jsonb;ver bigint:=1;protection jsonb;doc_type text;
begin
 if op='document_publication_preview_v1' then return private.p05_publication_preview(r,org,actor,account,ids,aux);end if;
 if op='document_upload_prepare_v1' then
  select * into cfg from private.p05_upload_configuration where org_id=org;
  if not found then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  if (r->>'bytes')::bigint<1 or (r->>'bytes')::bigint>cfg.max_bytes or r->>'mime' not in ('application/pdf','text/plain') or not(r->>'mime'=any(cfg.allowed_mime)) or length(btrim(r->>'name'))=0 then perform private.fail('VALIDATION_FAILED');end if;
  insert into core.files(id,org_id,center_id,owner_person_id,object_key,mime,size_bytes,purpose,state,expires_at) values(fid,org,center,actor,org::text||'/'||fid::text,r->>'mime',(r->>'bytes')::bigint,'document','pending_upload',clock_timestamp()+interval '2 hours') returning * into f;
  for req in select value from jsonb_array_elements(r->'requirements') loop
   perform private.check_document_scope(org,center,req);
  end loop;
  insert into private.p05_files(file_id,account_id,name,draft_requirements) values(fid,account,r->>'name',r->'requirements');
  data:=jsonb_build_object('file_id',fid,'upload_url',f.object_key,'expires_at',f.expires_at,'allowed_mime',array[f.mime],'max_bytes',f.size_bytes);
 elsif op='file_upload_complete_v1' then
  if exists(select 1 from core.files where org_id=org and id=(r->>'file_id')::uuid and purpose='import') then f:=private.p06_import_file_access(org,center,actor,account,(r->>'file_id')::uuid);else f:=private.p05_file_access(org,center,actor,account,(r->>'file_id')::uuid);end if;fid:=f.id;
  if f.state<>'pending_upload' or f.expires_at<=clock_timestamp() then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if aux->>'storage_verified' is distinct from 'true' or aux->>'object_key' is distinct from f.object_key or (aux->>'bytes')::bigint is distinct from f.size_bytes or aux->>'mime' is distinct from f.mime or aux->>'checksum' is distinct from lower(r->>'checksum') or lower(r->>'checksum') !~ '^[a-f0-9]{64}$' then perform private.fail('VALIDATION_FAILED');end if;
  update core.files set state='ready',checksum=lower(r->>'checksum'),expires_at=null,version=version+1 where id=fid returning version into ver;
 elsif op='document_version_publish_v1' then
  c:=private.p05_configuration(org,center,actor,r->'scope');
  if r?'digital_content' then
   if r?'file_id' then perform private.fail('VALIDATION_FAILED');end if;
   insert into core.files(id,org_id,center_id,owner_person_id,object_key,mime,size_bytes,purpose,state,checksum)
    values(fid,org,c,actor,org::text||'/'||fid::text,'text/plain',octet_length(r#>>'{digital_content,text}'),'document','ready',private.digital_document_hash(r->'digital_content')) returning * into f;
   insert into private.p05_files(file_id,account_id,name) values(fid,account,r#>>'{digital_content,name}');
   insert into private.digital_document_contents values(org,fid,r->'digital_content',f.checksum);
  else f:=private.p05_file_access(org,c,actor,account,(r->>'file_id')::uuid);end if;
  if f.state<>'ready' or f.checksum is null then perform private.fail('VALIDATION_FAILED');end if;
  protection:=private.p05_publication_check(r,org,actor,account);  did:=(r->>'document_id')::uuid;
  doc_type:=private.document_publication_type(r,org,c);
  if did is null then did:=private.new_id(ids,20);insert into core.documents(id,org_id,scope_center_id,name,state,document_type) values(did,org,c,(select name from private.p05_files where file_id=f.id),'active',doc_type);
  else update core.documents set version=version+1,document_type=doc_type where org_id=org and id=did returning version into ver;end if;
  if length(btrim(r->>'version_label'))=0 then perform private.fail('VALIDATION_FAILED');end if;
  vid:=fid;insert into core.document_versions(id,org_id,document_id,file_id,version_label,content_hash,effective_at) values(vid,org,did,f.id,r->>'version_label',f.checksum,clock_timestamp());
  for req in select value from jsonb_array_elements(r->'requirements') loop
   perform private.check_document_scope(org,c,req);
   insert into core.document_requirements(id,org_id,document_version_id,scope,operation,renewed_acceptance) values(private.new_id(ids,idx),org,vid,req->'scope',req->>'gate',(req->>'renewed_acceptance')::bool);idx:=idx+1;
  end loop;
  insert into private.p05_document_protections(org_id,document_version_id,subject_type,subject_id,person_id,approved_by,operation_id) select org,vid,x#>>'{subject,type}',(x#>>'{subject,id}')::uuid,(x->>'person_id')::uuid,account,operation from jsonb_array_elements(protection) x;
  subject:='document_versions';data:=jsonb_build_object('operation_id',operation,'primary_id',vid,'version',1,'replayed',false,'related',jsonb_build_array(jsonb_build_object('type','documents','id',did)));
 elsif op in ('document_requirements_get_v1','document_accept_v1') then
  ctx:=private.p05_context(org,center,case when op='document_requirements_get_v1' then coalesce((r->>'person_id')::uuid,actor) else actor end,r->'context');
  requirements:=private.p05_requirements(org,case when op='document_requirements_get_v1' then coalesce((r->>'person_id')::uuid,actor) else actor end,r->'context',ctx);
  if op='document_requirements_get_v1' then data:=private.digital_document_projection_v2(requirements,r,org,coalesce((r->>'person_id')::uuid,actor));
  else
   vid:=(r->>'document_version_id')::uuid;
   if not exists(select 1 from jsonb_array_elements(requirements) x where x->>'version_id'=vid::text) then perform private.fail('NOT_FOUND');end if;
   insert into core.document_acceptances(id,org_id,person_id,account_id,document_version_id,accepted_at,operation_id,context,center_id,account_link_id,auth_session_id) values(fid,org,actor,account,vid,clock_timestamp(),operation,r->'context',(ctx->>'center_id')::uuid,(select l.id from core.account_links l where l.org_id=org and l.person_id=actor and l.account_id=account and l.state='active' and l.verified_at is not null),(aux->>'catalog_session_id')::uuid) on conflict do nothing;
   select id,version into fid,ver from core.document_acceptances where org_id=org and person_id=actor and document_version_id=vid and context=r->'context';perform private.digital_document_record(r,org,fid,vid);subject:='document_acceptances';
  end if;
 else perform private.fail('NOT_FOUND');end if;
 return jsonb_build_object('data',data,'primary_id',fid,'subject',subject,'version',ver);
end$function$;

CREATE OR REPLACE FUNCTION private.document_management_directory(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare facts private.document_directory_fact[]; d core.documents; data jsonb; summary jsonb;
 view_name text:=r->>'view'; org_scope boolean:=coalesce(r->>'scope','center')='organization';can_history boolean:=true;
 org_reader boolean; selected_content jsonb; bounds private.offset_page_cursor; stamp timestamptz:=statement_timestamp();
begin
 perform private.document_directory_access(r,p_org,p_center,p_actor);
 if view_name not in ('documents','versions','acceptances') then perform private.fail('VALIDATION_FAILED');end if;
 if view_name='versions' and r->>'document_id' is null then perform private.fail('VALIDATION_FAILED');end if;
 org_reader:=private.is_org_reader(p_org,p_actor);
 if r?'content_selector' then
  if view_name<>'documents' then perform private.fail('VALIDATION_FAILED');end if;
  selected_content:=private.document_management_content(r,p_org,p_center,p_actor,p_account);
 end if;
 select coalesce(array_agg(f),'{}') into facts from private.document_requirement_rows(p_org,p_center,p_actor,p_account) f;
 if r->>'document_id' is not null then
  select x.* into d from core.documents x where x.org_id=p_org and x.id=(r->>'document_id')::uuid
   and ((org_scope and x.scope_center_id is null) or (not org_scope and (x.scope_center_id=p_center or x.scope_center_id is null and (x.state='active' or exists(select 1 from unnest(facts) f where f.document_id=x.id)))))
   and exists(select 1 from core.document_versions z where z.org_id=p_org and z.document_id=x.id and
    z.effective_at<=stamp);
  if d.id is null then perform private.fail('NOT_FOUND');end if;
  can_history:=d.scope_center_id is not null or org_reader;
  if view_name='versions' and not can_history then perform private.fail('FORBIDDEN');end if;
 end if;
 bounds:=private.offset_page_bounds(r->'page',encode(extensions.digest(jsonb_build_object('actor',p_actor,'account',p_account,'request',r-'page'-'request_id')::text,'sha256'),'hex'));
 with docs as materialized (
  select 'document/'||x.id key,'document'::text kind,x.id document_id,null::uuid file_id,x.name,x.created_at,null::timestamptz expires_at,
   case when x.state<>'active' then 'inactive' else 'published' end state,case when x.scope_center_id is null then 'organization' else 'center' end scope,
   x.scope_center_id is null and not org_reader read_only,v.version_row latest,null::jsonb draft_requirements,x.document_type
  from core.documents x join lateral (
   select z version_row from core.document_versions z where z.org_id=p_org and z.document_id=x.id and
    z.effective_at<=stamp
   order by z.effective_at desc,z.created_at desc,z.id desc limit 1
  ) v on true
  where x.org_id=p_org and (d.id is null or x.id=d.id) and
   (org_scope and x.scope_center_id is null or not org_scope and (x.scope_center_id=p_center or x.scope_center_id is null and (x.state='active' or exists(select 1 from unnest(facts) f where f.document_id=x.id))))
   and (view_name<>'documents' or r->>'query' is null or x.name ilike '%'||(r->>'query')||'%')
  union all
  select 'file/'||f.id,'unpublished_file',null,f.id,p.name,f.created_at,f.expires_at,
   case when f.state='pending_upload' and f.expires_at<=stamp then 'expired_upload' when f.state='ready' then 'ready_unpublished' else f.state end,
   case when org_scope then 'organization' else 'center' end,p.account_id<>p_account,null::core.document_versions,case when p.account_id=p_account then p.draft_requirements end,null::text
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
  cross join lateral (select z.key,z.kind,z.document_id,z.file_id,z.name,z.created_at,z.expires_at,z.state,z.scope,z.read_only,z.draft_requirements,z.document_type,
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
 return data||jsonb_build_object('view',view_name,'summary',summary,'history_available',can_history and (view_name<>'acceptances' or d.id is not null))||case when selected_content is null then '{}'::jsonb else jsonb_build_object('selected_content',selected_content) end;
end
$function$;

commit;
