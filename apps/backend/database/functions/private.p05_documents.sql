CREATE OR REPLACE FUNCTION private.p05_documents(op text, r jsonb, org uuid, center uuid, actor uuid, account uuid, operation uuid, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare f core.files;cfg private.p05_upload_configuration;fid uuid:=private.new_id(ids,2);did uuid;vid uuid;idx int:=30;c uuid;req jsonb;kv text;entry jsonb;requirements jsonb;ctx jsonb;subject text:='files';data jsonb;ver bigint:=1;protection jsonb;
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
  if did is null then did:=private.new_id(ids,20);insert into core.documents(id,org_id,scope_center_id,name,state) values(did,org,c,(select name from private.p05_files where file_id=f.id),'active');
  else update core.documents set version=version+1 where org_id=org and id=did returning version into ver;end if;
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
