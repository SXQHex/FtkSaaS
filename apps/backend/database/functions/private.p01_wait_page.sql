CREATE OR REPLACE FUNCTION private.p01_wait_page(r jsonb, org uuid, actor uuid, center uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare items jsonb;lim int:=coalesce((r#>>'{page,limit}')::int,50);h text;cur jsonb;last_at timestamptz;last_id uuid;token text;v jsonb;
begin
 if lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 h:=md5(jsonb_build_object('actor',actor,'scope',r-'request_id'-'page')::text);
 if r#>>'{page,cursor}' is not null then
  begin cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'id' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 select coalesce(jsonb_agg(x.item order by x.created_at,x.id),'[]'::jsonb) into items from (
  select w.created_at,w.id,jsonb_build_object('operation',r->'operation','entity',jsonb_build_object('type','waitlist_entries','id',w.id),'exists',true,'state',w.state,'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','waitlist_entries','id',w.id),'version',w.version)),'as_of',clock_timestamp(),'current',null,'waitlist_detail',(to_jsonb(w)-'org_id'-'reservation_source_at_join'-'resolved_at')||jsonb_build_object('awaiting_offer_policy',w.state='waiting' and (select d.minutes is null from private.wait_offer_minutes(org,w.center_id,statement_timestamp()) d),'subscriber_number',private.subscriber_number(org,w.person_id),'offers',coalesce((select jsonb_agg((to_jsonb(o)-'org_id'-'center_id'-'resolved_at')||jsonb_build_object('subscriber_number',private.subscriber_number(org,o.person_id)) order by o.created_at,o.id) from core.seat_offers o where o.org_id=org and o.entry_id=w.id),'[]'::jsonb))) item
  from core.waitlist_entries w where w.org_id=org and w.center_id=center and w.session_id=(r->>'session_id')::uuid and w.person_id=(r->>'person_id')::uuid
  and (r->>'entry_id' is null or w.id=(r->>'entry_id')::uuid)
  and (last_id is null or (w.created_at,w.id)>(last_at,last_id)) order by w.created_at,w.id limit lim+1
 ) x;
 if jsonb_array_length(items)>lim then
  items:=items-(jsonb_array_length(items)-1);v:=items->(jsonb_array_length(items)-1);
  token:=encode(convert_to(jsonb_build_object('scope',h,'at',v#>>'{waitlist_detail,created_at}','id',v#>>'{waitlist_detail,id}')::text,'utf8'),'hex');
 end if;
 return jsonb_build_object('items',items,'next_cursor',token);
end$function$;
