CREATE OR REPLACE FUNCTION private.settings_media_asset(skey text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select private.settings_media_metadata(a.id,a.mime,octet_length(a.body),a.checksum)
 from private.settings_media_current c join private.settings_media_assets a on a.id=c.asset_id and a.scope_key=c.scope_key where c.scope_key=$1
$function$;
