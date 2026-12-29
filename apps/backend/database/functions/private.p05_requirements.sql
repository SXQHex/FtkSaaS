CREATE OR REPLACE FUNCTION private.p05_requirements(org uuid, target uuid, ctx jsonb, context_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare items jsonb;item jsonb;result jsonb:='[]';p private.purchase_documents;accepted boolean;
begin
 if ctx?'purchase_preview_id' then p:=private.purchase_document_context(org,(context_data->>'center_id')::uuid,target,ctx);items:=p.requirements;
 else items:=private.p05_requirements_current(org,target,ctx,context_data);end if;
 for item in select * from jsonb_array_elements(items) loop
  if exists(select 1 from private.digital_document_contents where org_id=org and file_id=(item#>>'{file,id}')::uuid) then
   if ctx?'purchase_preview_id' then
    select exists(select 1 from core.document_acceptances a join private.digital_document_acceptances e on e.org_id=a.org_id and e.acceptance_id=a.id
     where a.org_id=org and private.p07_same_person(org,a.person_id,target) and a.document_version_id=(item->>'version_id')::uuid and a.context=ctx and e.rendered_document_id is not null and private.rendered_document_valid(e.rendered_document_id)) into accepted;
   else
    -- Historical acceptance and renewed_acceptance=false keep their original
    -- eligibility. Provenance is preserved, never promoted to server evidence.
    select exists(select 1 from core.document_acceptances a join core.document_versions av on av.org_id=a.org_id and av.id=a.document_version_id
     join core.document_versions current_v on current_v.org_id=av.org_id and current_v.id=(item->>'version_id')::uuid
     join core.document_requirements q on q.org_id=current_v.org_id and q.document_version_id=current_v.id and q.operation=ctx->>'gate'
     left join private.digital_document_acceptances e on e.org_id=a.org_id and e.acceptance_id=a.id
     where a.org_id=org and private.p07_same_person(org,a.person_id,target) and a.context->>'gate'=q.operation and (av.id=current_v.id or not q.renewed_acceptance and av.document_id=current_v.document_id)
     and (e.rendered_document_id is null or private.rendered_document_valid(e.rendered_document_id))) into accepted;
   end if;
   item:=item||jsonb_build_object('accepted',accepted);
  end if;
  result:=result||jsonb_build_array(item);
 end loop;return result;
end$function$;
