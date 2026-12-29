CREATE OR REPLACE FUNCTION private.member_document_directory(r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare lim int:=coalesce((r#>>'{page,limit}')::int,50);h text;cur jsonb;last_at timestamptz;last_key text;items jsonb:='[]';token text;v record;requirements jsonb;stamp timestamptz:=statement_timestamp();members uuid[]:=private.p07_person_members(org,actor);
begin
 perform private.member_self_access(org,center,actor,array['document_requirements_get_v1']);
 if r?'context' or r?'person_id' or r?'content_file_id' or lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 h:=encode(extensions.digest(jsonb_build_object('actor',actor,'account',account,'request',r-'request_id'-'page','sort','created_at_asc')::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'key' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_key:=cur->>'key';
   if not isfinite(last_at) then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 for v in
  select created_at at_time,row_key,context ctx from (
   select created_at,row_key,context from private.document_active_contexts(org,center,actor)
   union all
   select created_at,row_key,context from private.event_registration_document_contexts(org,center,actor)
  ) contexts where last_key is null or (created_at,row_key)>(last_at,last_key) order by created_at,row_key
 loop
  requirements:=private.member_document_requirements(org,center,actor,account,v.ctx);
  if requirements is null or jsonb_array_length(requirements)=0 then continue;end if;
  if jsonb_array_length(items)=lim then
   token:=encode(convert_to(jsonb_build_object('scope',h,'at',last_at,'key',last_key)::text,'utf8'),'hex');exit;
  end if;
  items:=items||jsonb_build_array(jsonb_build_object('context',v.ctx,'requirements',requirements));last_at:=v.at_time;last_key:=v.row_key;
 end loop;
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',stamp);
end$function$;
