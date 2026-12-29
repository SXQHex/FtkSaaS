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
