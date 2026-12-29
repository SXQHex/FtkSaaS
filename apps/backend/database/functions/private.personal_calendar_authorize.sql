CREATE OR REPLACE FUNCTION private.personal_calendar_authorize(op text, r jsonb, account uuid, aux jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare link private.personal_calendar_links;org uuid;previous uuid;person uuid;requested_center uuid;
begin
 if op='calendar_links_get_v1' then return;end if;
 if op='calendar_link_create_v1' then org:=(r#>>'{organization_scope,org_id}')::uuid;
 else select * into link from private.personal_calendar_links where id=(r->>'link_id')::uuid and account_id=account;if not found then perform private.fail('NOT_FOUND');end if;org:=link.org_id;
  if op='calendar_link_rotate_v1' and org is distinct from (r#>>'{organization_scope,org_id}')::uuid then perform private.fail('NOT_FOUND');end if;end if;
 if op<>'calendar_link_revoke_v1' then
  person:=private.personal_calendar_person(org,account);
  requested_center:=(r#>>'{organization_scope,center_id}')::uuid;
  if op='calendar_link_create_v1' then
   if (r->'kinds'='["studio_program"]'::jsonb) is distinct from (requested_center is not null)
    or (r->'kinds' ? 'studio_program' and r->'kinds'<>'["studio_program"]'::jsonb) then perform private.fail('VALIDATION_FAILED');end if;
  elsif requested_center is distinct from link.studio_center_id then perform private.fail('NOT_FOUND');end if;
  if requested_center is not null then perform private.studio_calendar_authorize(org,person,requested_center);end if;
  if aux->>'calendar_token_hash' is null or aux->>'calendar_token_hash'!~'^[a-f0-9]{64}$' then perform private.fail('SERVICE_UNAVAILABLE');end if;
  if op='calendar_link_rotate_v1' and link.state<>'active' then perform private.fail('NOT_FOUND');end if;
  -- Replaying an older credential command must not restore a replaced/revoked secret.
  select h.link_id into previous from core.operation_receipts o join private.personal_calendar_history h on h.operation_id=o.id
   where o.org_id is null and o.actor_account_id=account and o.operation=op and o.key_hash=encode(extensions.digest(r->>'operation_key','sha256'),'hex') and o.state='succeeded';
  if previous is not null and not exists(select 1 from private.personal_calendar_links where id=previous and account_id=account and state='active' and token_hash=aux->>'calendar_token_hash') then perform private.fail('NOT_FOUND');end if;
 else
  -- Revocation remains possible after org membership or subscription closes.
  perform 1 from core.organizations where id=org for update;
 end if;
end$function$;
