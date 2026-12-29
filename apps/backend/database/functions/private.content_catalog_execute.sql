CREATE OR REPLACE FUNCTION private.content_catalog_execute(op text, r jsonb, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare t private.content_templates;data jsonb;allow_agreements boolean:=false;bounds private.offset_page_cursor;
begin
 if op='content_catalog_save_v1' then
  t:=private.content_store(r,private.new_id(ids,2));
  data:=jsonb_build_object('operation_id',private.new_id(ids,3),'primary_id',t.id,'version',t.revision,'replayed',false,'related','[]'::jsonb);
 elsif op='content_catalog_get_v1' and r?'page' then
  begin perform private.require_feature((r->>'org_id')::uuid,'F20');allow_agreements:=true;
  exception when sqlstate 'P0001' then if sqlerrm<>'PLAN_FEATURE_UNAVAILABLE' then raise;end if;end;
  bounds:=private.offset_page_bounds(r->'page',md5((r-'request_id'-'page')::text));
  with catalog as materialized (
   select c.id,c.created_at,c.code,c.channel,c.language,c.version,c.revision,coalesce(nullif(c.content->>'name',''),c.code) as name,
    case when i.template_id is not null then 'invalidated' when z.template_id is not null then 'retired' else c.state end state
   from private.content_templates c left join private.content_retirements z on z.template_id=c.id
   left join private.content_invalidations i on i.template_id=c.id
   where c.scope_key=r->>'scope_key' and c.org_id=(r->>'org_id')::uuid and c.center_id=(r->>'center_id')::uuid and c.channel='document'
    and (c.code like 'document.%' or c.code like 'notice.sharing.%' or allow_agreements and c.code='instructor.agreement')
  ), selected as (select * from catalog order by created_at,id limit bounds.page_limit offset bounds.page_offset)
  select private.offset_page_result('[]',bounds,count(*),case when bounds.has_cursor or count(*)>bounds.page_limit then
   'v2:'||encode(sha256(string_agg(sha256(pg_catalog.record_send(q)),''::bytea order by created_at,id)),'hex') end,null,statement_timestamp())
   ||jsonb_build_object('entries',(select coalesce(jsonb_agg(to_jsonb(x)-'created_at'-'id' order by x.created_at,x.id),'[]') from selected x))
   into data from catalog q;
 else
  select jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(c)||jsonb_build_object('retired',exists(select 1 from private.content_retirements x where x.template_id=c.id),
   'invalidated',exists(select 1 from private.content_invalidations x where x.template_id=c.id)) order by c.language,c.version),'[]'::jsonb)) into data
  from private.content_templates c where c.scope_key=r->>'scope_key' and c.code=r->>'code' and c.channel=r->>'channel';
 end if;
 return jsonb_build_object('data',data,'primary_id',t.id,'subject','content_templates','version',t.revision);
end$function$;
