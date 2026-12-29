CREATE OR REPLACE FUNCTION private.studio_setup_list(r jsonb, account uuid, platform boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
 queue boolean:=coalesce((r->>'platform_queue')::boolean,false);
 bounds private.offset_page_cursor;
 result jsonb;
begin
 if queue and not platform then perform private.fail('FORBIDDEN');end if;
 bounds:=private.offset_page_bounds(r->'page','studio-setup:'||account||':'||queue||
  coalesce(':'||(r->>'setup_request_id'),''));
 with eligible as materialized (
  select s
  from private.studio_setup_requests s
  where (r->>'setup_request_id' is null or s.id=(r->>'setup_request_id')::uuid)
   and ((queue and s.organization_id is null and exists(
    select 1 from core.accounts a join auth.users u on u.id=a.auth_user_id
    where a.id=s.account_id and a.state='active' and u.email_confirmed_at is not null and u.deleted_at is null
     and (u.banned_until is null or u.banned_until<statement_timestamp())
   ) and not exists(select 1 from core.account_links l where l.account_id=s.account_id and l.state='active'))
   or (not queue and s.account_id=account))
 ), size as (select count(*) n from eligible),
 selected as (
  select s from eligible order by (s).created_at,(s).id limit bounds.page_limit offset bounds.page_offset
 )
 select private.offset_page_result(
  (select coalesce(jsonb_agg(private.studio_setup_view(p.s) order by (p.s).created_at,(p.s).id),'[]') from selected p),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(row(
     (e.s).id,(e.s).account_id,(e.s).name,(e.s).created_at,(e.s).organization_id))),
     ''::bytea order by (e.s).created_at,(e.s).id),''::bytea)),'hex') from eligible e)
  end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(private.studio_setup_view(e.s) order by (e.s).created_at,(e.s).id),'[]')::text) from eligible e)
  end,statement_timestamp())
 into result from size;
 return result;
end$function$;
