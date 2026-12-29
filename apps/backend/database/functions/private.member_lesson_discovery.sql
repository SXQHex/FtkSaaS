CREATE OR REPLACE FUNCTION private.member_lesson_discovery(r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare lo timestamptz:=(r#>>'{interval,starts_at}')::timestamptz;hi timestamptz:=(r#>>'{interval,ends_at}')::timestamptz;
 lim int:=coalesce((r#>>'{page,limit}')::int,50);stamp timestamptz:=statement_timestamp();h text;cur jsonb;last_at timestamptz;last_id uuid;items jsonb;token text;
 members uuid[];wait_enabled bool;has_more boolean;request jsonb;
begin
 if center is null or not private.center_accessible(org,center) then perform private.fail('NOT_FOUND');end if;
 members:=private.p07_person_members(org,actor);
 if not exists(select 1 from core.people p where p.org_id=org and p.id=actor and p.state='active')
  or not exists(select 1 from core.center_relationships c where c.org_id=org and c.center_id=center and c.person_id=any(members) and c.kind='student' and c.state='active') then perform private.fail('FORBIDDEN');end if;
 request:=r||jsonb_build_object('person_id',actor);
 if not private.member_summary_enabled(org,array['calendar_get_v1','reservation_create_v1'],request) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 wait_enabled:=private.member_summary_enabled(org,array['waitlist_join_v1'],request);
 if lo is null or hi is null or not isfinite(lo) or not isfinite(hi) or lo>=hi or lim<1 or lim>200
  or coalesce(r#>>'{page,sort}','starts_at_asc')<>'starts_at_asc' or r?'resource' or r?'needs_instructor'
  or coalesce((r->>'interest_filter')::bool,false) or coalesce((r->>'include_room_labels')::bool,false) or r->'include_session_summary'='true'::jsonb then perform private.fail('VALIDATION_FAILED');end if;
 h:=encode(extensions.digest(jsonb_build_object('actor',actor,'account',account,'org',org,'center',center,'request',r-'request_id'-'page','sort','starts_at_asc')::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'id' is null or cur->>'as_of' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;stamp:=(cur->>'as_of')::timestamptz;
   if not isfinite(last_at) or not isfinite(stamp) or stamp>statement_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 -- Exact current writer class-access rule: a closed class needs a class-specific
 -- purchased scope; broad org credits do not establish closed-class access.
 with visible as materialized (
  select s.id,s.starts_at from core.sessions s left join core.classes c on c.org_id=s.org_id and c.center_id=s.center_id and c.id=s.class_id
  where s.org_id=org and s.center_id=center and s.state='planned' and s.starts_at>=statement_timestamp() and s.actual_started_at is null
   and s.starts_at<hi and s.ends_at>lo and private.starter_session_allowed(org,s.id,true)
   and (s.class_id is null or c.external_open or exists(
    select 1 from core.sales sale join core.product_scopes sc on sc.org_id=sale.org_id and sc.product_version_id=sale.product_version_id
     where sale.org_id=org and sale.person_id=any(members) and sc.class_id=s.class_id and private.lesson_scope_matches(org,s.id,sale.product_version_id)))
   and (last_id is null or (s.starts_at,s.id)>(last_at,last_id))
  order by s.starts_at,s.id limit lim+1
 ), page as (
  select * from visible order by starts_at,id limit lim
 ) select coalesce(jsonb_agg(private.member_lesson_item(org,center,actor,v.id,wait_enabled,h.capacity) order by v.starts_at,v.id),'[]'),
  (select count(*)>lim from visible) into items,has_more from page v join private.capacity_view(org,array(select id from page),clock_timestamp()) h
    on h.session_id=v.id;
 if has_more then
  token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'starts_at','id',items->-1->'id','as_of',stamp)::text,'utf8'),'hex');
 end if;
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',stamp);
end$function$;
