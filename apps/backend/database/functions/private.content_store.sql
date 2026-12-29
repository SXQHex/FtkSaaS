CREATE OR REPLACE FUNCTION private.content_store(r jsonb, new_id uuid)
 RETURNS private.content_templates
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare t private.content_templates;sk text:=r->>'scope_key';action text:=r->>'action';
begin
 if action not in ('draft','publish','retire','invalidate') or action is null then perform private.fail('VALIDATION_FAILED');end if;
 -- Reusing the immutable published notice only needs a shared row lock.
 if action='publish' and r->>'channel'='document' and r->>'code' like 'notice.sharing.%' then
  select c.* into t from private.content_templates c
  where c.scope_key=sk and c.code=r->>'code' and c.channel='document' and c.language=r->>'language'
   and c.version=(r->>'version')::bigint and c.source_version=r->>'source_version' and c.state='published'
  for share;
 end if;
 if t.id is null then
  -- A missing publication or a draft must be re-read under the existing writer lock.
 perform pg_advisory_xact_lock(hashtextextended('content.'||sk||':'||(r->>'code')||':'||(r->>'channel')||':'||(r->>'language'),0));
 select * into t from private.content_templates c where c.scope_key=sk and c.code=r->>'code' and c.channel=r->>'channel' and c.language=r->>'language' and c.version=(r->>'version')::bigint and (c.source_version=r->>'source_version' or c.channel<>'document') for update;
 end if;
 if action in ('retire','invalidate') then
  if t.id is null or t.state<>'published' then perform private.fail('NOT_FOUND');end if;
  if action='retire' then insert into private.content_retirements(template_id) values(t.id) on conflict do nothing;else insert into private.content_invalidations(template_id) values(t.id) on conflict do nothing;end if;return t;
 end if;
 perform private.content_source_guard(r);
 perform private.content_validate(r->>'code',r->>'channel',r->>'language',r->'content');
 if t.state='published' then
  if t.content is distinct from r->'content' or t.source_version is distinct from r->>'source_version' then perform private.fail('VERSION_CONFLICT');end if;
  return t;
 end if;
 if t.id is null then
  if coalesce((r->>'expected_revision')::bigint,0)<>0 then perform private.fail('VERSION_CONFLICT');end if;
  insert into private.content_templates(id,scope_key,org_id,center_id,code,channel,language,version,source_version,content,state,published_at)
  values(new_id,sk,(r->>'org_id')::uuid,(r->>'center_id')::uuid,r->>'code',r->>'channel',r->>'language',(r->>'version')::bigint,r->>'source_version',r->'content',case when action='publish' then 'published' else 'draft' end,case when action='publish' then clock_timestamp() end) returning * into t;
 else
  if t.revision is distinct from (r->>'expected_revision')::bigint or t.source_version is distinct from r->>'source_version' then perform private.fail('VERSION_CONFLICT');end if;
  update private.content_templates c set content=r->'content',state=case when action='publish' then 'published' else 'draft' end,published_at=case when action='publish' then clock_timestamp() end,revision=c.revision+1 where c.id=t.id returning * into t;
 end if;
 return t;
end$function$;
