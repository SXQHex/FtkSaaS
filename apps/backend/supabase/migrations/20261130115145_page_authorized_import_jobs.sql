begin;

-- Ordinary imports and CRM imports share the import grant. The latter also
-- requires the CRM feature and live application access for this center.
create function private.require_crm_import_scope(org uuid,center uuid,actor uuid)
returns void language plpgsql stable security invoker set search_path='' as $$
begin
 perform private.require_feature(org,'F21');
 perform private.crm_application_access('{}',org,center,actor);
end$$;

create or replace function private.crm_import_access(org uuid,center uuid,actor uuid,writing boolean default true)
returns void language plpgsql stable security invoker set search_path='' as $$
begin
 perform private.p06_import_access(org,center,actor,writing);
 perform private.require_crm_import_scope(org,center,actor);
end$$;

create function private.crm_import_directory_visible(org uuid,center uuid,actor uuid)
returns boolean language plpgsql stable security invoker set search_path='' as $$
begin
 perform private.require_crm_import_scope(org,center,actor);
 return true;
exception when sqlstate 'P0001' then
 if sqlerrm in ('FORBIDDEN','NOT_FOUND','PLAN_FEATURE_UNAVAILABLE','BILLING_OPERATION_RESTRICTED','SERVICE_UNAVAILABLE') then
  return false;
 end if;
 raise;
end$$;

create type private.import_directory_item as (
 job_id uuid,created_at timestamptz,state text,phase text,progress_count bigint,
 total_count bigint,preview_id uuid,safe_error_code text,kind text
);

create or replace function private.import_directory(r jsonb,p_org uuid,p_center uuid,p_actor uuid,p_account uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare cfg private.p06_configuration; result jsonb; bounds private.offset_page_cursor;
begin
 perform private.p06_import_access(p_org,p_center,p_actor,false);
 bounds:=private.offset_page_bounds(r->'page',encode(extensions.digest(
  jsonb_build_object('account',p_account,'actor',p_actor,'request',r-'request_id'-'page')::text,'sha256'),'hex'));
 select * into cfg from private.p06_configuration where org_id=p_org;
 with jobs as materialized (
  select row(j.id,j.created_at,j.state,c.phase,c.progress_count,c.total_count,j.preview_id,c.safe_error_code,
   coalesce(j.mapping->>'kind','students'))::private.import_directory_item item
  from core.import_jobs j join private.p06_jobs c on c.job_id=j.id and c.org_id=j.org_id
   and c.center_id=j.center_id and c.account_id=j.requester_account_id and c.operation='import_rows_process_v1'
  where j.org_id=p_org and j.center_id=p_center and j.requester_account_id=p_account
   and (r->>'state' is null or j.state=r->>'state')
   and case when c.request#>>'{mapping,kind}'='crm_applications' or j.mapping->>'kind'='crm_applications'
    then (select private.crm_import_directory_visible(p_org,p_center,p_actor)) else true end
 ), selected as (
  select item from jobs order by (item).created_at,(item).job_id limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from jobs)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(item) order by (item).created_at,(item).job_id),'[]') from selected),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(item)),''::bytea
    order by (item).created_at,(item).job_id),''::bytea)),'hex') from jobs) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(item) order by (item).created_at,(item).job_id),'[]')::text) from jobs) end,
  statement_timestamp()) into result from size;
 return result||jsonb_build_object('limits',case when cfg.org_id is not null then
  jsonb_build_object('max_bytes',cfg.max_import_bytes,'max_rows',cfg.max_import_rows) end);
end$$;

do $migration$
declare
 definition text:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 anchor text:=$sql$elsif p_operation='import_directory_get_v1' then perform private.p06_import_access(org,center,person,false);$sql$;
begin
 if cardinality(string_to_array(definition,anchor))<>2 then raise exception 'Unexpected import directory permission dispatch'; end if;
 -- The directory checks before reading. Early original-authorization and receipt
 -- paths still need this gate when they return without invoking the directory.
 execute replace(definition,anchor,$sql$elsif p_operation='import_directory_get_v1' then
  if mutable or p_aux->>'phase'='p06_authorize_original' then perform private.p06_import_access(org,center,person,false); end if;$sql$);
end$migration$;

revoke all on function private.require_crm_import_scope(uuid,uuid,uuid),
 private.crm_import_directory_visible(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.require_crm_import_scope(uuid,uuid,uuid),
 private.crm_import_directory_visible(uuid,uuid,uuid) to service_role;

commit;
