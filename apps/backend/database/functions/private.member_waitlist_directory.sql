CREATE OR REPLACE FUNCTION private.member_waitlist_directory(r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare k jsonb:=r#>'{selector,key}';view_name text:=k->>'view';lim int:=coalesce((r#>>'{page,limit}')::int,50);
 h text;cur jsonb;last_at timestamptz;last_id uuid;items jsonb;token text;v jsonb;stamp timestamptz:=statement_timestamp();members uuid[]:=private.p07_person_members(org,actor);
begin
 perform private.member_self_access(org,center,actor,array['waitlist_join_v1']);
 if r#>>'{selector,operation}' is distinct from 'waitlist_join_v1' or view_name is null or view_name not in ('entries','offers')
  or lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 if k->>'status' is not null and not (k->>'status'=any(case when view_name='entries' then array['all','waiting','offered','converted','left','closed'] else array['all','active','accepted','rejected','expired','withdrawn'] end)) then perform private.fail('VALIDATION_FAILED');end if;
 h:=encode(extensions.digest(jsonb_build_object('actor',actor,'account',account,'request',r-'request_id'-'page','sort','created_at_asc')::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'id' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;
   if not isfinite(last_at) then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 with candidates as (
  select w.id,w.joined_at at_time,w.state,w.id entry_id,null::uuid offer_id from core.waitlist_entries w
   where view_name='entries' and w.org_id=org and w.center_id=center and w.person_id=any(members)
  union all
  select o.id,o.created_at,o.state,o.entry_id,o.id from core.seat_offers o
   where view_name='offers' and o.org_id=org and o.center_id=center and o.person_id=any(members)
 ), visible as (
  select q.*,w,s from candidates q join core.waitlist_entries w on w.org_id=org and w.center_id=center and w.id=q.entry_id and w.person_id=any(members)
   join core.sessions s on s.org_id=org and s.center_id=center and s.id=w.session_id
  where (coalesce(k->>'status','all')='all' or q.state=k->>'status') and (last_id is null or (q.at_time,q.id)>(last_at,last_id))
   and (r->'entity' is null or r->'entity'='null'::jsonb or r->'entity'=jsonb_build_object('type',case when view_name='entries' then 'waitlist_entries' else 'seat_offers' end,'id',q.id))
 ) select coalesce(jsonb_agg(q.item order by q.at_time,q.id),'[]') into items from (
  select z.at_time,z.id,jsonb_build_object('operation','waitlist_join_v1','entity',jsonb_build_object('type',case when view_name='entries' then 'waitlist_entries' else 'seat_offers' end,'id',z.id),
   'exists',true,'state',z.state,'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','waitlist_entries','id',(z.w).id),'version',(z.w).version))
    ||coalesce((select jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','seat_offers','id',o.id),'version',o.version)) from core.seat_offers o where o.org_id=org and o.id=z.offer_id),'[]'),
   'as_of',stamp,'current',null,'waitlist_detail',(to_jsonb(z.w)-'org_id'-'reservation_source_at_join'-'resolved_at')||jsonb_build_object('offers',
    coalesce((select jsonb_build_array(to_jsonb(o)-'org_id'-'center_id'-'resolved_at') from core.seat_offers o where o.org_id=org and o.center_id=center and o.id=z.offer_id and o.person_id=any(members)),'[]')),
   'waitlist_session',jsonb_build_object('id',(z.s).id,'title',coalesce((select name from core.classes where org_id=org and id=(z.s).class_id),(select name from core.disciplines where org_id=org and id=(z.s).discipline_id)),
    'interval',jsonb_build_object('starts_at',(z.s).starts_at,'ends_at',(z.s).ends_at),'timezone',(select timezone from core.centers where org_id=org and id=center),'state',(z.s).state,'version',(z.s).version),'_at',z.at_time) item
  from visible z order by z.at_time,z.id limit lim+1
 ) q;
 if jsonb_array_length(items)>lim then items:=items-lim;v:=items->(lim-1);token:=encode(convert_to(jsonb_build_object('scope',h,'at',v->>'_at','id',v#>>'{entity,id}')::text,'utf8'),'hex');end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]') into items from jsonb_array_elements(items) with ordinality a(x,n);
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',stamp);
end$function$;
