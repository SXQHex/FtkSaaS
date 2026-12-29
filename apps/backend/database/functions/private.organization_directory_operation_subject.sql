CREATE OR REPLACE FUNCTION private.organization_directory_operation_subject(operation text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select case operation
  when 'audit_center_export_v1' then 'centers' when 'availability_save_v1' then 'availability_rules'
  when 'center_create_v1' then 'centers'
  when 'center_discipline_set_v1' then 'center_disciplines'
  when 'center_manager_assign_v1' then 'role_assignments'
  when 'class_save_v1' then 'classes'
  when 'discipline_save_v1' then 'disciplines'
  when 'document_accept_v1' then 'document_acceptances'
  when 'document_upload_prepare_v1' then 'files'
  when 'document_version_publish_v1' then 'document_versions'
  when 'file_upload_complete_v1' then 'files'
  when 'import_upload_prepare_v1' then 'files'
  when 'import_apply_v1' then 'import_jobs'
  when 'import_rows_process_v1' then 'import_jobs'
  when 'organization_export_start_v1' then 'report_jobs' when 'report_export_start_v1' then 'report_jobs' when 'report_build_v1' then 'report_jobs'
  when 'person_create_v1' then 'people'
  when 'product_publish_v1' then 'product_versions'
  when 'role_assign_v1' then 'role_assignments'
  when 'room_save_v1' then 'rooms'
  when 'sale_apply_v1' then 'sales'
  when 'sale_terminate_apply_v1' then 'sales'
  when 'settings_update_v1' then 'accounts'
  when 'student_activate_v1' then 'center_relationships'
 end
$function$;
