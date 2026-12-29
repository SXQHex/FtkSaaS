CREATE OR REPLACE FUNCTION private.sharing_settings_access(r jsonb, account uuid, person uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare org uuid:=(r->>'org_id')::uuid;field text;provided jsonb;notice jsonb;link core.account_links;
begin
 if r?'sharing_consents' and (r->>'scope'<>'member' or r?'history_source') then perform private.fail('VALIDATION_FAILED');end if;
 -- Notice publishing and affirmative acceptance serialize before the ordinary
 -- scope lock. Withdrawal never needs the current notice or its publication gate.
 if org is not null and ((r->>'scope'='organization' and (r#>'{patch,sharing_notices}' is not null or r#>'{history_source,fields}' ? 'sharing_notices' or r?'preview'))
  or (r->>'scope'='center' and (r#>'{patch,sharing_restrictions}' is not null or r#>'{history_source,fields}' ? 'sharing_restrictions' or r?'preview'))
  or (r->>'scope'='member' and exists(select 1 from jsonb_each(coalesce(r->'patch','{}')) p
   where p.key in ('profile_visible','photo_visible','email_visible','phone_visible') and p.value='true')))
 then perform pg_advisory_xact_lock(hashtextextended('frontend.sharing.'||org,0));end if;
 if r->>'scope'<>'member' then return;end if;
 if r?'sharing_consents' then
  if jsonb_typeof(r->'sharing_consents') is distinct from 'array' or jsonb_array_length(r->'sharing_consents')>4
   or exists(select 1 from jsonb_array_elements(r->'sharing_consents') e group by e->>'field' having count(*)>1)
   or exists(select 1 from jsonb_array_elements(r->'sharing_consents') e where jsonb_typeof(e) is distinct from 'object'
    or not e ?& array['field','notice_hash','notice_revision'] or exists(select 1 from jsonb_object_keys(e) k where k not in ('field','notice_hash','notice_revision'))
    or coalesce(e->>'field','') not in ('profile_visible','photo_visible','email_visible','phone_visible')
    or coalesce(r->'patch'->(e->>'field'),'null')<>'true') then perform private.fail('VALIDATION_FAILED');end if;
 end if;
 for field in select p.key from jsonb_each(coalesce(r->'patch','{}')) p
  where p.key in ('profile_visible','photo_visible','email_visible','phone_visible') and p.value='true' loop
  select n into notice from jsonb_array_elements(private.sharing_notice_views(org,account)) n where n->>'field'=field;
  if notice is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  select e into provided from jsonb_array_elements(coalesce(r->'sharing_consents','[]')) e where e->>'field'=field;
  if provided is null then perform private.fail('VALIDATION_FAILED');end if;
  if provided->>'notice_hash' is distinct from notice->>'notice_hash' or provided->'notice_revision' is distinct from notice->'notice_revision' then perform private.fail('VERSION_CONFLICT');end if;
  select * into link from core.account_links l where l.org_id=org and l.account_id=account and l.person_id=person and l.state='active' and l.verified_at is not null;
  if not found then perform private.fail('ACCOUNT_LINK_REQUIRED');end if;
 end loop;
end$function$;
