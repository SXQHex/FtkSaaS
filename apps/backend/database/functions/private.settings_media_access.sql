CREATE OR REPLACE FUNCTION private.settings_media_access(r jsonb, org uuid, account uuid, person uuid)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare skey text;target uuid;item jsonb;
begin
 if r->>'scope'='user' then
  if org is not null then perform private.fail('VALIDATION_FAILED');end if;skey:='user:'||account;
 elsif r->>'scope'='organization' then
  if org is null or person is null then perform private.fail('NOT_FOUND');end if;skey:='organization:'||org;
 elsif r->>'scope'='event_participant' then
  perform private.require_feature(org,'F29');
  select x into item from jsonb_array_elements(private.event_shared_participants(org,(r->>'event_id')::uuid,person)) x
   where x->>'person_id'=((r->>'person_id')::uuid)::text and x#>>'{photo,id}'=((r->>'asset_id')::uuid)::text;
  if item is null then perform private.fail('NOT_FOUND');end if;
  select l.account_id into target from core.account_links l join core.accounts a on a.id=l.account_id and a.state='active'
   where l.org_id=org and l.person_id=(r->>'person_id')::uuid and l.state='active' and l.verified_at is not null;
  if target is null then perform private.fail('NOT_FOUND');end if;skey:='user:'||target;
 elsif r->>'scope'='lesson_participant' then
  perform private.require_feature(org,'F08');
  select x into item from jsonb_array_elements(private.session_shared_participants(org,(r->>'session_id')::uuid,person)) x where x->>'person_id'=((r->>'person_id')::uuid)::text and x#>>'{photo,id}'=((r->>'asset_id')::uuid)::text;
  if item is null then perform private.fail('NOT_FOUND');end if;
  select l.account_id into target from core.account_links l join core.accounts a on a.id=l.account_id and a.state='active' where l.org_id=org and l.person_id=(r->>'person_id')::uuid and l.state='active' and l.verified_at is not null;
  if target is null then perform private.fail('NOT_FOUND');end if;skey:='user:'||target;
 else perform private.fail('VALIDATION_FAILED');end if;
 if (private.settings_media_asset(skey)->>'id')::uuid is distinct from (r->>'asset_id')::uuid then perform private.fail('NOT_FOUND');end if;
 return skey;
end$function$;
