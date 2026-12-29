CREATE OR REPLACE FUNCTION private.p05_publication_preview(r jsonb, org uuid, actor uuid, account uuid, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare affected jsonb:=private.p05_publication_affected(r,org);dep jsonb;counts jsonb;result jsonb;pid uuid:=private.new_id(ids,2);token text:=aux->>'token';scope_hash text;
begin
 if token is null then perform private.fail('INTEGRITY_VIOLATION');end if;
 if r?'digital_content' then perform private.digital_document_hash(r->'digital_content');else if not exists(select 1 from core.files where org_id=org and id=(r->>'file_id')::uuid and state='ready') then perform private.fail('VALIDATION_FAILED');end if;end if;
 perform private.check_document_scope(org,(r#>>'{scope,center_id}')::uuid,q) from jsonb_array_elements(r->'requirements') q;
 counts:=private.publication_counts(r,org,actor,account,affected);
 dep:=private.p05_publication_dependencies(r,org,actor,account,affected);scope_hash:=md5(jsonb_build_object('actor',account,'org',org,'request',r-'request_id')::text);
 result:=jsonb_build_object('id',pid,'token',token,'scope_hash',scope_hash,'dependencies',dep,'effects','[]'::jsonb,'blockers','[]'::jsonb,'expires_at',clock_timestamp()+interval '15 minutes');
 insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state) values(pid,org,account,'document_version_publish_v1',scope_hash,dep,result-'token','current');
 insert into private.preview_payloads(preview_id,payload,expires_at,token_hash) values(pid,jsonb_build_object('request',r,'affected',affected,'counts',counts),(result->>'expires_at')::timestamptz,encode(extensions.digest(token,'sha256'),'hex'));
 return jsonb_build_object('data',jsonb_build_object('preview',result,'affected',affected,'preserves_reservations',true)||counts,'primary_id',pid,'subject','previews');
end$function$;
