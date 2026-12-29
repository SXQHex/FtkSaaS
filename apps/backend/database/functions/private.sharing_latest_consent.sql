CREATE OR REPLACE FUNCTION private.sharing_latest_consent(org uuid, account uuid, field text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select private.sharing_content_expand(jsonb_build_array(e))->0 from private.frontend_settings_history h cross join lateral jsonb_array_elements(h.sharing_consents) e
 where h.scope_key='member:'||$1||':'||$2 and e->>'field'=$3 order by h.at desc,h.id desc limit 1
$function$;
