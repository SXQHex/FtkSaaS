CREATE OR REPLACE FUNCTION private.organization_signed_document_archive_source(target_request uuid, target_org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
declare policy_request core.privacy_requests;scope jsonb;selection jsonb;fingerprint text;
 version_ids uuid[];file_ids uuid[];document_ids uuid[];requirement_ids uuid[];
 acceptance_ids uuid[];render_ids uuid[];template_ids uuid[];hold_ids uuid[];
 stored_files jsonb;stored_ids uuid[];
begin
 select * into policy_request from core.privacy_requests p where p.id=target_request and p.org_id=target_org
  and p.kind='organization_delete' and p.state in ('requested','running','partial')
  and p.scope=jsonb_build_object('kind','organization','org_id',target_org,'account_id',null,'all_data',true);
 if policy_request.id is null or not exists(select 1 from core.organizations where id=target_org and state='deletion_pending')
 then perform private.fail('FORBIDDEN');end if;

 with sources as (
  select v.id,v.file_id,v.document_id from core.document_versions v
  where v.org_id=target_org
 )
 select array(select s.id from sources s order by s.id),
  array(select distinct s.file_id from sources s order by s.file_id),
  array(select distinct s.document_id from sources s order by s.document_id)
 into version_ids,file_ids,document_ids;
 if cardinality(version_ids)=0 then return jsonb_build_object('state','blocked','reason','signed_document_source_missing');end if;
 if exists(select 1 from core.files f where f.id=any(file_ids) and (
    f.org_id<>target_org or f.purpose<>'document' or f.state<>'ready' or f.expires_at is not null
    or f.object_key<>target_org::text||'/'||f.id::text
    or f.checksum is null or f.checksum!~'^[a-f0-9]{64}$'
    or not exists(select 1 from private.p05_files a where a.file_id=f.id)
    or exists(select 1 from storage.objects o where o.name=f.object_key and o.bucket_id<>'ftksaas-documents')
 )) or cardinality(file_ids)<>cardinality(version_ids)
 then return jsonb_build_object('state','blocked','reason','unverified_document_file');end if;

 with candidates as (
  select v.id as version_id,f.id as file_id,f.object_key,f.checksum,f.size_bytes,f.mime,
   d.file_id is not null as is_inline,
   o.id as object_id,o.version as object_version,
   coalesce(to_jsonb(o)->>'owner_id',to_jsonb(o)->>'owner') as object_owner,
   a.auth_user_id::text as expected_owner,
   removed.descriptor as former_object
  from core.document_versions v
  join core.files f on f.org_id=v.org_id and f.id=v.file_id
  join private.p05_files pf on pf.file_id=f.id
  left join core.accounts a on a.id=pf.account_id
  left join private.digital_document_contents d on d.org_id=v.org_id and d.file_id=f.id
  left join storage.objects o on o.bucket_id='ftksaas-documents' and o.name=f.object_key
  left join private.organization_signed_document_objects removed
    on removed.request_id=target_request and removed.org_id=target_org and removed.file_id=f.id
   and removed.metadata_deleted_at is not null and o.id is null
  where v.org_id=target_org and v.id=any(version_ids)
 ), descriptors as (
  select c.*,
   case when is_inline then null
    when object_id is not null then jsonb_build_object('version_id',version_id,'file_id',file_id,'object_key',object_key,
     'object_id',object_id,'object_version',object_version,'mime',mime,'bytes',size_bytes,'checksum',checksum)
    else former_object end as descriptor
  from candidates c
 )
 select coalesce(jsonb_agg(descriptor order by version_id) filter(where not is_inline),'[]'::jsonb)
 into stored_files from descriptors
 having count(*)=cardinality(version_ids) and bool_and(
  case when is_inline then mime='text/plain' and object_id is null and former_object is null
  else mime in ('text/plain','application/pdf') and size_bytes between 1 and 2097152
   and jsonb_typeof(descriptor)='object' and descriptor->>'object_version' is not null
   and descriptor->>'version_id'=version_id::text and descriptor->>'object_key'=object_key
   and descriptor->>'file_id'=file_id::text and descriptor->>'checksum'=checksum
   and descriptor->>'mime'=mime and (descriptor->>'bytes')::bigint=size_bytes
   and (object_owner is null or object_owner=expected_owner)
  end is true
 );
 if stored_files is null or (jsonb_array_length(stored_files)>0 and not exists(
   select 1 from storage.buckets b where b.id='ftksaas-documents' and not b.public
    and coalesce(to_jsonb(b)->>'versioning_status','DISABLED')='DISABLED'
 )) then return jsonb_build_object('state','blocked','reason','unverified_document_storage');end if;
 stored_ids:=array(select (x->>'object_id')::uuid from jsonb_array_elements(stored_files) x);

 select array(select r.id from core.document_requirements r
   where r.org_id=target_org and r.document_version_id=any(version_ids) order by r.id),
  array(select r.id from core.document_acceptances r
   where r.org_id=target_org and r.document_version_id=any(version_ids) order by r.id),
  array(select d.id from private.rendered_documents d
   where d.org_id=target_org and d.document_version_id=any(version_ids) order by d.id),
  array(select t.id from private.content_templates t join core.document_versions v
   on t.org_id=v.org_id and t.source_version=v.id::text and t.code='document.'||v.document_id::text
   where v.org_id=target_org and v.id=any(version_ids) and t.channel='document' order by t.id)
 into requirement_ids,acceptance_ids,render_ids,template_ids;
 if cardinality(acceptance_ids)=0 then return jsonb_build_object('state','blocked','reason','signed_document_acceptance_missing');end if;

 hold_ids:=array[target_request,target_org]||document_ids||version_ids||file_ids||requirement_ids||acceptance_ids||render_ids||template_ids||stored_ids
  ||array(select unnest(array[a.person_id,a.account_id,a.account_link_id,a.center_id,a.operation_id,
    (a.context#>>'{subject,id}')::uuid,(a.context->>'purchase_preview_id')::uuid]) from core.document_acceptances a where a.id=any(acceptance_ids));
 if exists(select 1 from core.retention_holds h where h.subject_id=any(hold_ids) and (h.org_id=target_org or h.org_id is null))
 then return jsonb_build_object('state','held');end if;

 if exists(
  select 1 from core.document_versions v join core.files f on f.org_id=v.org_id and f.id=v.file_id
  join private.digital_document_contents d on d.org_id=v.org_id and d.file_id=v.file_id
  where v.id=any(version_ids) and (v.content_hash<>d.content_hash or f.checksum is distinct from d.content_hash
   or f.size_bytes<>octet_length(d.content->>'text') or d.content_hash<>private.digital_document_hash(d.content))
 ) or exists(
  select 1 from core.document_versions v join core.files f on f.org_id=v.org_id and f.id=v.file_id
  where v.id=any(version_ids) and v.content_hash is distinct from f.checksum
 ) or exists(
  select 1 from private.rendered_documents d join core.document_versions v on v.org_id=d.org_id and v.id=d.document_version_id
  join private.content_templates t on t.id=d.template_id
  where d.id=any(render_ids) and (not d.template_id=any(template_ids) or t.source_version<>v.id::text or d.source_version<>v.id::text
   or t.code<>'document.'||v.document_id::text or d.source_content_hash<>v.content_hash or d.content_hash<>private.digital_document_hash(d.content))
 ) or exists(
  select 1 from private.document_presentations p join private.rendered_documents d on d.org_id=p.org_id and d.id=p.rendered_document_id
  where p.org_id=target_org and p.document_version_id=any(version_ids) and d.document_version_id is distinct from p.document_version_id
 ) then return jsonb_build_object('state','blocked','reason','unverified_document_content');end if;

 if exists(
  select 1 from core.document_acceptances a
  left join private.digital_document_acceptances e on e.org_id=a.org_id and e.acceptance_id=a.id
  left join private.rendered_documents d on d.org_id=a.org_id and d.id=e.rendered_document_id and d.document_version_id=a.document_version_id
  left join private.document_presentations p on p.org_id=a.org_id and p.document_version_id=a.document_version_id
   and p.person_id=a.person_id and p.context=a.context and p.rendered_document_id=d.id
  left join core.account_links l on l.org_id=a.org_id and l.id=a.account_link_id and l.account_id=a.account_id and l.person_id=a.person_id
  left join core.operation_receipts r on r.org_id=a.org_id and r.id=a.operation_id
  where a.id=any(acceptance_ids) and (
   (exists(select 1 from jsonb_array_elements(stored_files) x where x->>'version_id'=a.document_version_id::text)
    and e.acceptance_id is not null)
   or (not exists(select 1 from jsonb_array_elements(stored_files) x where x->>'version_id'=a.document_version_id::text)
    and p.rendered_document_id is null)
   or l.verified_at is null or l.verified_at>a.accepted_at
   or a.auth_session_id is null or a.center_id is null or r.operation is distinct from 'document_accept_v1'
   or r.business_reference is distinct from a.id or r.state not in ('succeeded','result_expired')
   or (a.context-array['gate','subject','product_version_id','purchase_preview_id'])<>'{}'::jsonb
   or a.context#>>'{subject,type}' is null or a.context#>>'{subject,id}' is null or a.context->>'gate' is null)
 ) then return jsonb_build_object('state','blocked','reason','unproved_signed_acceptance');end if;

 if exists(select 1 from private.p05_document_protections p where p.org_id=target_org and p.document_version_id=any(version_ids))
  or exists(select 1 from private.purchase_documents p
   where p.org_id=target_org and p.requirements <> '[]'::jsonb
    and jsonb_path_query_array(p.requirements,'$[*].version_id') ?| version_ids::text[])
  or exists(select 1 from private.rendered_documents d where d.template_id=any(template_ids) and not d.id=any(render_ids))
  then return jsonb_build_object('state','blocked','reason','dependent_document_work');end if;

 select jsonb_build_object('request_id',target_request,'org_id',target_org,
  'versions',(select jsonb_agg(jsonb_build_object('document_id',v.document_id,'version_id',v.id,'version_label',v.version_label,
   'effective_at',v.effective_at,'source_sha256',v.content_hash)
   ||case when d.file_id is not null then jsonb_build_object('source_content',d.content)
    else jsonb_build_object('storage',s.value-'object_key'-'version_id'-'checksum') end order by v.id)
   from core.document_versions v
   left join private.digital_document_contents d on d.org_id=v.org_id and d.file_id=v.file_id
   left join lateral (select x as value from jsonb_array_elements(stored_files) x where x->>'version_id'=v.id::text) s on true
   where v.id=any(version_ids) and exists(select 1 from core.document_acceptances a where a.document_version_id=v.id and a.id=any(acceptance_ids))),
  'acceptances',(select jsonb_agg(jsonb_build_object('acceptance_id',a.id,'version_id',a.document_version_id,'person_id',a.person_id,
   'account_id',a.account_id,'account_link_id',a.account_link_id,'operation_id',a.operation_id,'accepted_at',a.accepted_at,
   'center_id',a.center_id,'gate',a.context->>'gate',
   'subject',jsonb_build_object('type',a.context#>>'{subject,type}','id',a.context#>>'{subject,id}'),
   'link_verified_at',l.verified_at,'purchase_preview_id',a.context->>'purchase_preview_id',
   'product_version_id',a.context->>'product_version_id')
   ||case when d.id is not null then jsonb_build_object('shown_content',d.content,'shown_sha256',d.content_hash,'rendered_document_id',d.id)
    else jsonb_build_object('shown_sha256',v.content_hash) end
   order by a.id) from core.document_acceptances a
   join core.document_versions v on v.org_id=a.org_id and v.id=a.document_version_id
   left join private.digital_document_acceptances e on e.org_id=a.org_id and e.acceptance_id=a.id
   left join private.rendered_documents d on d.org_id=e.org_id and d.id=e.rendered_document_id
   join core.account_links l on l.org_id=a.org_id and l.id=a.account_link_id where a.id=any(acceptance_ids))
 ) into scope;

 selection:=jsonb_build_object('documents',document_ids,'versions',version_ids,'files',file_ids,'requirements',requirement_ids,
  'acceptances',acceptance_ids,'renders',render_ids,'templates',template_ids);
 if cardinality(stored_ids)>0 then selection:=selection||jsonb_build_object('storage_objects',stored_ids);end if;
 fingerprint:=encode(extensions.digest(jsonb_build_array(scope,selection,
  (select jsonb_agg(to_jsonb(d) order by d.id) from core.documents d where d.id=any(document_ids)),
  (select jsonb_agg(to_jsonb(v) order by v.id) from core.document_versions v where v.id=any(version_ids)),
  (select jsonb_agg(to_jsonb(a) order by a.id) from core.document_acceptances a where a.id=any(acceptance_ids)),
  (select jsonb_agg(to_jsonb(e) order by e.acceptance_id) from private.digital_document_acceptances e where e.acceptance_id=any(acceptance_ids)),
  (select jsonb_agg(to_jsonb(f) order by f.id) from core.files f where f.id=any(file_ids)),
  (select jsonb_agg(to_jsonb(d) order by d.file_id) from private.digital_document_contents d where d.file_id=any(file_ids)),
  (select jsonb_agg(to_jsonb(p) order by p.file_id) from private.p05_files p where p.file_id=any(file_ids)),
  (select jsonb_agg(to_jsonb(d) order by d.id) from private.rendered_documents d where d.id=any(render_ids)),
  (select jsonb_agg(to_jsonb(t) order by t.id) from private.content_templates t where t.id=any(template_ids)),
  (select jsonb_agg(to_jsonb(t) order by t.template_id) from private.content_retirements t where t.template_id=any(template_ids)),
  (select jsonb_agg(to_jsonb(t) order by t.template_id) from private.content_invalidations t where t.template_id=any(template_ids)),
  (select jsonb_agg(to_jsonb(r) order by r.id) from core.document_requirements r where r.id=any(requirement_ids)),
  (select jsonb_agg(to_jsonb(p) order by p.person_id,p.document_version_id,p.context) from private.document_presentations p
    where p.org_id=target_org and p.document_version_id=any(version_ids))
 )::text,'sha256'),'hex');
 if cardinality(stored_ids)>0 then fingerprint:=encode(extensions.digest(jsonb_build_array(fingerprint,stored_files)::text,'sha256'),'hex');end if;
 return jsonb_build_object('state','ready','scope',scope,'source_fingerprint',fingerprint,'selected',selection,'storage_files',stored_files);
end$function$;
