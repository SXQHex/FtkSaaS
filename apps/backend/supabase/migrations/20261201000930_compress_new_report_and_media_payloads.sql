begin;

-- Existing values keep their original TOAST representation. Both formats decode
-- through the same bytea column, including after a mixed-version restore.
do $migration$
begin
 if exists (select 1 from pg_catalog.pg_settings
            where name='default_toast_compression' and 'lz4'=any(enumvals)) then
  alter table private.p06_export_files alter column body set compression lz4;
  alter table private.settings_media_assets alter column body set compression lz4;
 end if;
end $migration$;

commit;
