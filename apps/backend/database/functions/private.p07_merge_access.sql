CREATE OR REPLACE FUNCTION private.p07_merge_access(op text, r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare payload jsonb;snap jsonb;source uuid;target uuid;preview core.previews;allowed boolean;c uuid;
begin
 if op='person_merge_preview_v1' then source:=(r->>'source_id')::uuid;target:=(r->>'target_id')::uuid;
 else
  select p.* into preview from core.previews p where p.org_id=org and p.id=(r#>>'{preview,id}')::uuid and p.operation='person_merge_preview_v1' and exists(select 1 from private.preview_payloads v where v.preview_id=p.id and (v.token_hash=encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex') or (op='person_merge_approve_v1' and r#>>'{preview,token}'=private.merge_approval_ticket(org,p.id,account,(r->>'approval_center_id')::uuid))));
  if not found then perform private.fail('NOT_FOUND');end if;
  select p.payload into payload from private.preview_payloads p where p.preview_id=preview.id;
  source:=(payload->>'source_id')::uuid;target:=(payload->>'target_id')::uuid;
  if op='person_merge_apply_v1' and preview.actor_account_id<>account then perform private.fail('FORBIDDEN');end if;
 end if;
 if source=target or not exists(select 1 from core.people p where p.org_id=org and p.id=source) or not exists(select 1 from core.people p where p.org_id=org and p.id=target) then perform private.fail('NOT_FOUND');end if;
 snap:=private.p07_merge_snapshot(org,source,target);
 if op='person_merge_approve_v1' then
  c:=(r->>'approval_center_id')::uuid;
  if not snap->'centers' ? c::text or not private.is_manager(org,actor,c) then perform private.fail('FORBIDDEN');end if;
 elsif center is not null then
  if not private.is_manager(org,actor,center) or (jsonb_array_length(snap->'centers')>0 and not snap->'centers' ? center::text) then perform private.fail('FORBIDDEN');end if;
 else
  select exists(select 1 from core.centers c where c.org_id=org and (jsonb_array_length(snap->'centers')=0 or snap->'centers' ? c.id::text) and private.is_manager(org,actor,c.id)) into allowed;
  if not allowed then perform private.fail('FORBIDDEN');end if;
 end if;
 return jsonb_build_object('source_id',source,'target_id',target,'snapshot',snap,'preview_id',preview.id,'payload',payload);
end$function$;
