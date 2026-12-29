CREATE OR REPLACE FUNCTION private.settings_media_get(r jsonb, org uuid, account uuid, person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare skey text:=private.settings_media_access(r,org,account,person);result jsonb;
begin
 select jsonb_build_object('asset',private.settings_media_metadata(a.id,a.mime,octet_length(a.body),a.checksum),'data_base64',replace(encode(a.body,'base64'),E'\n','')) into result from private.settings_media_current c join private.settings_media_assets a on a.id=c.asset_id and a.scope_key=c.scope_key where c.scope_key=skey;
 if result is null then perform private.fail('NOT_FOUND');end if;return result;
end$function$;
