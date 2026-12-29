CREATE OR REPLACE FUNCTION private.p07_managed_file_held(f core.files, object_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if private.p07_storage_import_held(f,object_id) then return true;end if;
 if f.purpose='import' then return private.p07_linked_import_source_held(f);end if;
 return exists(select 1 from core.retention_holds h where
  (h.subject_table in ('accounts','core.accounts') and h.subject_id=private.p07_managed_file_owner(f))
  or (h.org_id=f.org_id and h.subject_table in ('p05_files','private.p05_files') and h.subject_id=f.id));
end$function$;
