CREATE OR REPLACE FUNCTION private.purchase_document_context(org uuid, center uuid, target uuid, ctx jsonb)
 RETURNS private.purchase_documents
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare p private.purchase_documents;v core.previews;
begin
 select * into p from private.purchase_documents where preview_id=(ctx->>'purchase_preview_id')::uuid and org_id=org and center_id=center and private.p07_same_person(org,person_id,target);
 select * into v from core.previews where org_id=org and id=p.preview_id and operation='sale_apply_v1';
 if p.preview_id is null or v.id is null or not exists(select 1 from private.preview_payloads x where x.preview_id=v.id and x.expires_at>clock_timestamp()) or p.product_version_id is distinct from (ctx#>>'{subject,id}')::uuid or ctx#>>'{subject,type}'<>'product_versions' or ctx->>'gate'<>'sale' then perform private.fail('NOT_FOUND');end if;
 return p;
end$function$;
