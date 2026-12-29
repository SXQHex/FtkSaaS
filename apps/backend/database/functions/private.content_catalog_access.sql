CREATE OR REPLACE FUNCTION private.content_catalog_access(r jsonb, org uuid, center uuid, person uuid, platform boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare sk text:=r->>'scope_key';
begin
 if r?'page' then
  if org is null or center is null or sk is distinct from 'center:'||org||':'||center or r?'code' or r?'channel' then perform private.fail('FORBIDDEN');end if;
  perform private.p05_configuration(org,center,person,jsonb_build_object('kind','center','center_id',center));
  perform private.require_feature(org,'F30');
 elsif sk='platform' then
  if org is not null or center is not null or not platform then perform private.fail('FORBIDDEN');end if;
 elsif org is not null and center is null and sk='organization:'||org and r->>'channel'='email' and r->>'code'~'^automation\.[a-z0-9_.-]{1,100}$' then
  -- Organization automation email copy: reminder/transactional only, F24 and org configuration authority.
  perform private.p05_configuration(org,null,person,'{"kind":"organization"}'::jsonb);perform private.require_feature(org,'F24');
 elsif org is not null and sk=(case when center is null then 'organization:'||org else 'center:'||org||':'||center end) then
  if r->>'channel'<>'document' or r->>'code' not like 'document.%' and r->>'code'<>'instructor.agreement' and r->>'code' not like 'notice.sharing.%' then perform private.fail('FORBIDDEN');end if;
  perform private.p05_configuration(org,center,person,case when center is null then '{"kind":"organization"}'::jsonb else jsonb_build_object('kind','center','center_id',center) end);
  perform private.require_feature(org,case when r->>'code'='instructor.agreement' then 'F20' else 'F30' end);
 else perform private.fail('FORBIDDEN');end if;
end$function$;
