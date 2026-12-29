CREATE OR REPLACE FUNCTION private.personal_calendar_execute(op text, r jsonb, account uuid, operation uuid, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare link private.personal_calendar_links;items jsonb;org uuid;
begin
 if op='calendar_links_get_v1' then
  select coalesce(jsonb_agg(private.personal_calendar_view(l) order by l.created_at,l.id),'[]') into items
  from private.personal_calendar_links l where l.account_id=account
   and (l.studio_center_id is null and not (r ? 'studio_program_scope') or
    (l.org_id=(r#>>'{studio_program_scope,org_id}')::uuid and l.studio_center_id=(r#>>'{studio_program_scope,center_id}')::uuid));
  return private.p06_page(items,r->'page','personal-calendar:'||account||coalesce(':'||(r->'studio_program_scope')::text,''),clock_timestamp());
 end if;
 if op='calendar_link_create_v1' then
  org:=(r#>>'{organization_scope,org_id}')::uuid;
  insert into private.personal_calendar_links(id,account_id,org_id,kinds,token_hash,studio_center_id)
  values(private.new_id(ids,11),account,org,array(select jsonb_array_elements_text(r->'kinds')),aux->>'calendar_token_hash',(r#>>'{organization_scope,center_id}')::uuid) returning * into link;
 else
  select * into link from private.personal_calendar_links where id=(r->>'link_id')::uuid and account_id=account for update;
  if link.id is null then perform private.fail('NOT_FOUND');end if;
  if link.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if link.state<>'active' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  update private.personal_calendar_links set token_hash=case when op='calendar_link_rotate_v1' then aux->>'calendar_token_hash' else token_hash end,
   state=case when op='calendar_link_revoke_v1' then 'revoked' else state end,version=version+1 where id=link.id returning * into link;
 end if;
 insert into private.personal_calendar_history(operation_id,account_id,link_id,action,version) values(operation,account,link.id,op,link.version);
 return jsonb_build_object('operation_id',operation,'primary_id',account,'replayed',false,'related','[]'::jsonb,'link',private.personal_calendar_view(link));
end$function$;
