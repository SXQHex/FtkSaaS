CREATE OR REPLACE FUNCTION private.tracking_import_source(p_org uuid, p_center uuid, p_account uuid, request jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('file_id',f.id,'file_name',case when x.filename<>f.id::text then x.filename end,'mapping',request->'mapping',
  'source_namespace',request->>'source_namespace','rerun_available',f.state='ready' and x.filename<>f.id::text)
 from core.files f join private.p06_files x on x.file_id=f.id
 where f.org_id=p_org and f.center_id=p_center and f.purpose='import' and request->>'file_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and f.id=(request->>'file_id')::uuid
$function$;
