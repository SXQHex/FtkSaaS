CREATE OR REPLACE FUNCTION private.earnings_read(org uuid, center uuid, account uuid, r jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare scope_hash text:=md5(jsonb_build_object('actor',account,'request',r-'request_id'-'page')::text);cur jsonb;last_time timestamptz;last_id uuid;items jsonb;lim int:=coalesce((r#>>'{page,limit}')::int,50);token text;
begin
 if (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from scope_hash then perform private.fail('VALIDATION_FAILED');end if;
   last_time:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 select coalesce(jsonb_agg(x.data order by x.created_at,x.id),'[]') into items from(
  select e.created_at,e.id,private.earning_view(e) data
  from core.earnings e left join lateral(select sum(x.amount_minor) paid from core.earning_allocations x where x.org_id=e.org_id and x.earning_id=e.id) a on true
  where e.org_id=org and (center is null or e.center_id=center) and private.p07_same_person(org,e.person_id,(r->>'person_id')::uuid)
   and (not r?'interval' or (e.created_at>=(r#>>'{interval,starts_at}')::timestamptz and e.created_at<(r#>>'{interval,ends_at}')::timestamptz))
   and (last_id is null or (e.created_at,e.id)>(last_time,last_id)) order by e.created_at,e.id limit lim+1
 ) x;
 if jsonb_array_length(items)>lim then items:=items-(jsonb_array_length(items)-1);token:=encode(convert_to(jsonb_build_object('scope',scope_hash,'at',items->-1->'created_at','id',items->-1->'id')::text,'utf8'),'hex');end if;
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',clock_timestamp());
end$function$;
