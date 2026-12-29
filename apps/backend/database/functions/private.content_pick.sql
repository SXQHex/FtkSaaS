CREATE OR REPLACE FUNCTION private.content_pick(sk text, code text, channel text, languages text[], source_version text DEFAULT NULL::text)
 RETURNS private.content_templates
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select c from private.content_templates c where c.scope_key=$1 and c.code=$2 and c.channel=$3 and c.state='published'
 and ($5 is null or c.source_version=$5) and c.language=any($4) and not exists(select 1 from private.content_retirements x where x.template_id=c.id) and not exists(select 1 from private.content_invalidations x where x.template_id=c.id)
 order by array_position($4,c.language),c.version desc limit 1
$function$;
