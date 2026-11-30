begin;

create function private.import_student_preview(payload jsonb,duplicate_key boolean,already_applied boolean) returns jsonb
language sql immutable security invoker set search_path='' as $function$
select jsonb_build_object('display_name',case when jsonb_typeof(payload->'display_name')='string' then left(payload->>'display_name',500) end,
 'contacts',coalesce((select jsonb_agg(jsonb_build_object('kind',x->>'kind','value',left(x->>'value',320)) order by n)
 from jsonb_array_elements(case when jsonb_typeof(payload->'contacts')='array' then payload->'contacts' else '[]'::jsonb end) with ordinality t(x,n)
 where n<=20 and x->>'kind' in ('phone','email') and jsonb_typeof(x->'value')='string'),'[]'),
 'warnings',to_jsonb(array_remove(array[
 case when duplicate_key then 'duplicate_source_key' end,
 case when already_applied then 'source_already_applied' end],null)))
$function$;

CREATE OR REPLACE FUNCTION private.import_row_discovery(row_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
select private.import_student_preview(r.payload,
  exists(select 1 from core.import_rows d where d.org_id=r.org_id and d.job_id=r.job_id and d.id<>r.id and d.source_key=r.source_key),
  exists(select 1 from private.p06_sources s where s.org_id=r.org_id and s.source_namespace=r.source_namespace and s.source_key=r.source_key))
 from core.import_rows r where r.id=row_id
$function$;

create function private.crm_import_source_fields(j core.import_jobs,source_key text,source_url jsonb,row_number bigint) returns jsonb
language sql immutable security invoker set search_path='' as $function$
select jsonb_build_object('channel','legacy_import','form_key',j.source_namespace,'source_namespace',j.source_namespace,'source_key',source_key,'source_url',source_url,'file_checksum',j.file_checksum,'import_job_id',j.id,'row_number',row_number)
$function$;

CREATE OR REPLACE FUNCTION private.crm_import_source(row_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
select private.crm_import_source_fields(j,r.source_key,r.payload->'source_url',r.row_number)
 from core.import_rows r join core.import_jobs j on j.org_id=r.org_id and j.id=r.job_id where r.id=row_id
$function$;

create function private.import_rows_page(r jsonb,j core.import_jobs,actor uuid,account uuid) returns jsonb
language plpgsql security invoker set search_path='' as $function$
declare
 bounds private.offset_page_cursor:=private.offset_page_bounds(r->'page',md5(jsonb_build_object('account',account,'request',r-'page'-'request_id')::text));
 details boolean:=coalesce((r->>'include_details')::boolean,false);
 crm boolean:=coalesce(j.mapping->>'kind'='crm_applications',false);
 result jsonb;
begin
 if crm then perform private.crm_import_access(j.org_id,j.center_id,actor,false);end if;
 with matched as materialized (
  select x.row_number,x.state,x.error_code,x.source_namespace,x.source_key,x.field_errors,
   case when details or crm then x.payload end payload
  from core.import_rows x where x.org_id=j.org_id and x.center_id=j.center_id and x.job_id=j.id
   and (r->>'state' is null or x.state=r->>'state')
   and (r->>'query' is null or x.source_key ilike '%'||(r->>'query')||'%' or x.payload->>'display_name' ilike '%'||(r->>'query')||'%')
 ), duplicate_keys as materialized (
  -- Preview warnings cover the entire job, including rows outside the search.
  select x.source_key from core.import_rows x where details and x.org_id=j.org_id and x.job_id=j.id
  group by x.source_key having count(*)>1
 ), intake as materialized (
  select x.row_number,private.crm_import_body(x.payload) body from matched x where crm and x.state in ('valid','applied')
 ), contacts as materialized (
  select i.*,jsonb_build_array(i.body->>'phone') phone_key,jsonb_build_array(i.body->>'email') email_key from intake i
 ), phones as materialized (
  select k,private.crm_phone_matches(j.org_id,j.center_id,actor,k->>0) value from (select distinct phone_key k from contacts) p
 ), emails as materialized (
  select k,private.crm_import_email_matches(j.org_id,j.center_id,actor,k->>0) value from (select distinct email_key k from contacts) e
 ), listed as materialized (
  select x.row_number,(select v from (select x.row_number,x.state,x.error_code,
   coalesce(case when x.state='applied' and s.center_id=j.center_id then s.created_references end,'[]'::jsonb) created_references) v) item,
   (case when crm then jsonb_build_object('application',case when c.row_number is not null then
    jsonb_build_object('intake',c.body,'source',private.crm_import_source_fields(j,x.source_key,x.payload->'source_url',x.row_number))||p.value||e.value end,
    'source_key',left(x.source_key,500),'field_errors',to_jsonb(x.field_errors)) else '{}'::jsonb end)||
   (case when details then jsonb_build_object('student_preview',private.import_student_preview(x.payload,d.source_key is not null,s.source_key is not null)) else '{}'::jsonb end) extra
  from matched x left join private.p06_sources s on (details or x.state='applied') and s.org_id=j.org_id and s.source_namespace=x.source_namespace and s.source_key=x.source_key
  left join duplicate_keys d on d.source_key=x.source_key
  left join contacts c on c.row_number=x.row_number left join phones p on p.k=c.phone_key left join emails e on e.k=c.email_key
 ), selected as (
  select * from listed x order by x.row_number limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from listed)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item)||x.extra order by x.row_number),'[]') from selected x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)||pg_catalog.jsonb_send(x.extra)),''::bytea order by x.row_number),''::bytea)),'hex') from listed x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item)||x.extra order by x.row_number),'[]')::text) from listed x) end,clock_timestamp()) into result from size;
 return result;
end
$function$;

do $switch$
declare
 src text; start_at integer; end_at integer; old text; replacement text; target regprocedure;
begin
 target:='private.p06_import(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure;
 src:=pg_get_functiondef(target);
 start_at:=strpos(src,'  select coalesce(jsonb_agg(jsonb_build_object(''row_number'',x.row_number');
 end_at:=strpos(src,'  if r->>''include_apply_summary''=''true'' then');
 old:='where job_id=j.id and row_number=n::bigint and state=''valid''';
 if start_at=0 or end_at<=start_at or strpos(src,old)=0 then raise exception 'unexpected import list or approval definition';end if;
 src:=overlay(src placing E'  data:=private.import_rows_page(r,j,actor,account);pid:=j.id;\n' from start_at for end_at-start_at);
 execute replace(src,old,'where org_id=org and job_id=j.id and row_number=n::bigint and state=''valid''');
 for target,old,replacement in select * from (values
  ('private.p06_worker_execute'::regproc::regprocedure,'row_number=any(c.selected_row_numbers)','(case when cardinality(c.selected_row_numbers)<=25 then row_number=any(c.selected_row_numbers) else row_number in (select k::bigint from unnest(c.selected_row_numbers) k) end)'),
  ('private.tracking_job_result'::regproc::regprocedure,'x.row_number=any(c.selected_row_numbers)','(case when cardinality(c.selected_row_numbers)<=25 then x.row_number=any(c.selected_row_numbers) else x.row_number in (select k::bigint from unnest(c.selected_row_numbers) k) end)')
 ) t(proc,prior,updated) loop
  src:=pg_get_functiondef(target);
  if (length(src)-length(replace(src,old,'')))/length(old)<>(case when target::oid='private.p06_worker_execute'::regproc::oid then 2 else 1 end) then
   raise exception 'unexpected import selection in %',target;
  end if;
  execute replace(src,old,replacement);
 end loop;
end $switch$;

revoke all on function private.import_student_preview(jsonb,boolean,boolean),private.crm_import_source_fields(core.import_jobs,text,jsonb,bigint),private.import_rows_page(jsonb,core.import_jobs,uuid,uuid) from public,anon,authenticated;
grant execute on function private.import_student_preview(jsonb,boolean,boolean),private.crm_import_source_fields(core.import_jobs,text,jsonb,bigint),private.import_rows_page(jsonb,core.import_jobs,uuid,uuid) to service_role;

commit;
