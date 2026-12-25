-- XREQ-099: the operations list shows work that passes a preview or runs for a
-- while, not every write. kind=tracked is that one set: its rows, cards, total,
-- search and pages are all read from it.
begin;
-- The preview an operation settled. An approval names a preview without applying it.
create function private.tracking_applied_preview(op text,r jsonb) returns uuid
language sql immutable security invoker set search_path='' as $$
 select case when op not like '%\_approve\_v1' escape '\' then coalesce(r#>>'{preview,id}',r#>>'{impact_approval,id}',r#>>'{impact_approval,preview,id}')::uuid end
$$;
revoke all on function private.tracking_applied_preview(text,jsonb) from public,anon,authenticated;
grant execute on function private.tracking_applied_preview(text,jsonb) to service_role;

do $patch$
declare b text;x text[];
begin
 b:=pg_get_functiondef('private.tracking_directory(jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[])'::regprocedure);
 -- Other kinds keep the whole directory in their summary unless they ask for their own.
 foreach x slice 1 in array array[
  ['shown:=case when r->>''summary_scope''=''kind''','shown:=case when r->>''kind''=''tracked'' or r->>''summary_scope''=''kind'''],
  ['q.business_reference,c.operation,c.request,c.subject,c.account_id,','q.business_reference,c.operation,c.request,c.subject,c.account_id,s.applied_preview,'],
  ['  where shown in (''all'',''operation'') and c.org_id=p_org','  cross join lateral (select case when shown=''tracked'' then private.tracking_applied_preview(c.operation,c.request) end applied_preview) s
  where (shown in (''all'',''operation'') or shown=''tracked'' and (s.applied_preview is not null or c.operation=''product_publish_v1'')) and c.org_id=p_org'],
  -- An operation outside the interval or the search still stands for its preview, so it is left out later.
  ['   and (not r?''interval'' or q.created_at>=starts and q.created_at<ends)
 ), events as materialized (','   and (shown=''tracked'' or not r?''interval'' or q.created_at>=starts and q.created_at<ends)
 ), events as materialized ('],
  ['  select b.* from base b where (b.granted or b.own) and case when','  select b.*,m.matched from base b cross join lateral (select case when'],
  ['where l.title ilike pattern or p.display_name ilike pattern) end
 )','where l.title ilike pattern or p.display_name ilike pattern) end matched offset 0) m
  where (b.granted or b.own) and (m.matched or shown=''tracked'' and b.kind=''operation'')
 )'],
  [' ), entries as (',' ), skipped as materialized (
  select ''preview''::text kind,q.applied_preview id from receipts q join authorized a on a.kind=''operation'' and a.id=q.id where q.applied_preview is not null
  union all
  select ''operation'',q.id from receipts q join authorized a on a.kind=''operation'' and a.id=q.id
  where shown=''tracked'' and (a.matched is not true or r?''interval'' and not (q.created_at>=starts and q.created_at<ends))
 ), entries as ('],
  [' joined from entries e) z',' joined from entries e where not exists(select 1 from skipped k where k.kind=e.kind and k.id=e.id)) z'],
  ['(coalesce(r->>''kind'',''all'')=''all'' or','(coalesce(r->>''kind'',''all'') in (''all'',''tracked'') or']
 ] loop
  if cardinality(string_to_array(b,x[1]))<>2 then raise exception 'XREQ-099 anchor %',x[1];end if;
  b:=replace(b,x[1],x[2]);
 end loop;
 foreach x slice 1 in array array[['preview','3'],['job','1'],['automation_run','1']] loop
  if cardinality(string_to_array(b,'shown in (''all'','''||x[1]||''')'))<>x[2]::int+1 then raise exception 'XREQ-099 kind anchor %',x[1];end if;
  b:=replace(b,'shown in (''all'','''||x[1]||''')','shown in (''all'',''tracked'','''||x[1]||''')');
 end loop;
 execute b;
end
$patch$;
commit;
