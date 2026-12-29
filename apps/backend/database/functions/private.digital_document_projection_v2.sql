CREATE OR REPLACE FUNCTION private.digital_document_projection_v2(items jsonb, r jsonb, org uuid, target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare item jsonb;result jsonb:='[]';snap private.rendered_documents;e jsonb;
begin
 for item in select * from jsonb_array_elements(items) loop
  if exists(select 1 from private.digital_document_contents where org_id=org and file_id=(item#>>'{file,id}')::uuid) then
   item:=item||'{"content_kind":"digital"}';
   if (item#>>'{file,id}')::uuid=(r->>'content_file_id')::uuid then
    snap:=private.document_snapshot(org,(item->>'version_id')::uuid,target,r->'context');
    select private.digital_acceptance_view(a) into e from core.document_acceptances a where a.org_id=org and a.document_version_id=(item->>'version_id')::uuid and private.p07_same_person(org,a.person_id,target) and a.context=r->'context' order by a.accepted_at desc,a.id desc limit 1;
    item:=item||jsonb_build_object('rendered_document',private.rendered_document_view(snap),'digital_content',snap.content,'content_hash',snap.content_hash,'language',snap.language,'content',jsonb_build_object('mime','text/plain','encoding','base64','data',replace(encode(convert_to(snap.content->>'text','UTF8'),'base64'),E'\n','')));
    if e is not null then item:=item||jsonb_build_object('digital_acceptance',e);end if;
   end if;
  else item:=item||'{"content_kind":"file"}';end if;
  result:=result||jsonb_build_array(item);
 end loop;return result;
end$function$;
