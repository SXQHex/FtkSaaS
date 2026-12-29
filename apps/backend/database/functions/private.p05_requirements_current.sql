CREATE OR REPLACE FUNCTION private.p05_requirements_current(org uuid, target uuid, ctx jsonb, context_data jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with latest as(select distinct on(v.document_id) v.* from core.document_versions v where v.org_id=org and v.effective_at<=clock_timestamp() order by v.document_id,v.effective_at desc,v.created_at desc,v.id desc)
 select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'version_id',v.id,'name',d.name,'content_hash',v.content_hash,'required_at',r.operation,
 'accepted',exists(select 1 from core.document_acceptances a join core.document_versions av on av.org_id=a.org_id and av.id=a.document_version_id where a.org_id=org and private.p07_same_person(org,a.person_id,target) and a.context->>'gate'=r.operation
  and (a.document_version_id=v.id or (not r.renewed_acceptance and av.document_id=v.document_id))),
 'file',jsonb_build_object('type','files','id',v.file_id)) order by d.created_at,d.id,r.id),'[]'::jsonb)
 from latest v join core.documents d on d.org_id=v.org_id and d.id=v.document_id join core.document_requirements r on r.org_id=v.org_id and r.document_version_id=v.id
 join core.files f on f.org_id=v.org_id and f.id=v.file_id and f.state='ready'
 where d.state='active' and r.operation=ctx->>'gate' and (d.scope_center_id is null or d.scope_center_id=(context_data->>'center_id')::uuid)
 and (coalesce(jsonb_array_length(r.scope->'center_ids'),0)=0 or r.scope->'center_ids' ? (context_data->>'center_id'))
 and (coalesce(jsonb_array_length(r.scope->'session_ids'),0)=0 or r.scope->'session_ids' ? (context_data->>'session_id'))
 and (coalesce(jsonb_array_length(r.scope->'event_ids'),0)=0 or r.scope->'event_ids' ? (context_data->>'event_id'))
 and (coalesce(jsonb_array_length(r.scope->'product_version_ids'),0)=0 or r.scope->'product_version_ids' ? (context_data->>'product_version_id'))
$function$;
