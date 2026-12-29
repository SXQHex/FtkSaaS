CREATE OR REPLACE FUNCTION private.schedule_page(op text, r jsonb, org uuid, actor uuid, center uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare sort_name text:=coalesce(r#>>'{page,sort}',case when op='calendar_get_v1' then 'starts_at_asc' else 'created_at_asc' end);
 lim int:=coalesce((r#>>'{page,limit}')::int,50);scope_hash text;cur jsonb;at_time timestamptz;last_id uuid;last_kind text;items jsonb;token text;last_item jsonb;
 pref jsonb:=coalesce(r->'_calendar_preferences','{}'::jsonb);last_score bigint:=0;has_more boolean:=false;
 time_filter text:=case when op='reservation_list_v1' then r->>'time_filter' end;filter_at timestamptz:=statement_timestamp();
 lo timestamptz:=(r#>>'{interval,starts_at}')::timestamptz;hi timestamptz:=(r#>>'{interval,ends_at}')::timestamptz;
begin
 if time_filter is not null and time_filter not in ('all','upcoming','past') then perform private.fail('VALIDATION_FAILED');end if;
 if lim<1 or lim>200 or (lo is not null and (hi is null or lo>=hi)) then perform private.fail('VALIDATION_FAILED');end if;
 if (op='calendar_get_v1' and sort_name not in ('starts_at_asc','recommendation_desc')) or (op='reservation_list_v1' and sort_name not in ('created_at_asc','created_at_desc','starts_at_asc')) then perform private.fail('VALIDATION_FAILED');end if;
 scope_hash:=encode(extensions.digest((jsonb_build_object('request',r-'request_id'-'page','actor',actor,'operation',op,'sort',sort_name)||case when time_filter is not null then jsonb_build_object('time_filter_at',filter_at) else '{}'::jsonb end)::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'UTF8')::jsonb;
   if time_filter is not null then
    filter_at:=(cur->>'time_filter_at')::timestamptz;
    if filter_at is null or not isfinite(filter_at) then perform private.fail('VALIDATION_FAILED');end if;
    scope_hash:=encode(extensions.digest((jsonb_build_object('request',r-'request_id'-'page','actor',actor,'operation',op,'sort',sort_name)||case when time_filter is not null then jsonb_build_object('time_filter_at',filter_at) else '{}'::jsonb end)::text,'sha256'),'hex');
   end if;
   if jsonb_typeof(cur) is distinct from 'object' or cur->>'scope' is distinct from scope_hash or cur->>'at' is null or cur->>'id' is null or cur->>'kind' is null then perform private.fail('VALIDATION_FAILED');end if;
   at_time:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;last_kind:=cur->>'kind';last_score:=coalesce((cur->>'score')::bigint,0);if last_score<0 then perform private.fail('VALIDATION_FAILED');end if;
   if not isfinite(at_time) or last_kind not in ('session','event','reservation') then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 if op='calendar_get_v1' then
  if r?'resource_person_id' then
   if r#>>'{resource,kind}' is distinct from 'room' then perform private.fail('VALIDATION_FAILED');end if;
   perform private.starter_request_guard(op,jsonb_build_object('center_id',center,
    'resource',jsonb_build_object('kind','person','id',r->'resource_person_id')),org);
  end if;
  if (r->'include_management_labels'='true'::jsonb or r->'include_series'='true'::jsonb) and r->'include_session_summary' is distinct from 'true'::jsonb
   then perform private.fail('VALIDATION_FAILED');end if;
 end if;
 if op='calendar_get_v1' and coalesce((r->>'needs_instructor')::bool,false) and (center is null or not private.center_grant(org,actor,center,'schedule.manage')) then perform private.fail('FORBIDDEN');end if;
 if op='calendar_get_v1' then
  with visible as materialized (
   select c.*,private.calendar_preference_score(pref,c.discipline_id) as preference_score
   from private.schedule_calendar_window(org,actor,center,lo,hi) c
   where (center is null or c.center_id=center) and c.starts_at<hi and c.ends_at>lo
   and (r->>'resource_person_id' is null or private.calendar_person_matches(org,c.center_id,c.id,c.kind,(r->>'resource_person_id')::uuid)) and (not coalesce((r->>'needs_instructor')::bool,false) or (c.kind='session' and private.session_needs_instructor(org,c.id)))
   and private.calendar_interest_match(pref,c.center_id,c.discipline_id,c.discipline_ids)
   and (cur is null or (-private.calendar_preference_score(pref,c.discipline_id),c.starts_at,c.id,c.kind)>(-last_score,at_time,last_id,last_kind))
   and (r->>'resource' is null or r->'resource'='null'::jsonb
    or exists(select 1 from core.resource_bookings b where b.org_id=org and b.state='active' and b.resource_kind=r#>>'{resource,kind}' and b.resource_id=(r#>>'{resource,id}')::uuid and ((c.kind='session' and b.session_id=c.id) or (c.kind='event' and b.event_id=c.id)))
    or (r#>>'{resource,kind}'='person' and (
     (c.kind='session' and (exists(select 1 from core.session_assignments a where a.org_id=org and a.session_id=c.id and a.person_id=(r#>>'{resource,id}')::uuid and a.state='active') or exists(select 1 from core.class_assignments a join core.sessions s on s.org_id=a.org_id and s.class_id=a.class_id and s.center_id=a.center_id where s.org_id=org and s.id=c.id and s.assignment_mode='legacy' and not a.requires_session_offer and a.person_id=(r#>>'{resource,id}')::uuid and a.state='active')))
     or (c.kind='event' and exists(select 1 from core.event_assignments a where a.org_id=org and a.event_id=c.id and a.person_id=(r#>>'{resource,id}')::uuid)))))
   order by preference_score desc,c.starts_at,c.id,c.kind limit lim+1
  ), page as (
   select * from visible order by preference_score desc,starts_at,id,kind limit lim
  ), managers as materialized (
   select k.center_id,private.center_grant(org,actor,k.center_id,'schedule.manage') as enabled
   from (select distinct center_id from page where kind='session') k
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'type',c.kind,'center_id',c.center_id,'starts_at',c.starts_at,'ends_at',c.ends_at,'title',c.title,
   'capacity',case when c.kind='session' then h.capacity when c.nominal is null then jsonb_build_object('kind','unlimited')
   else jsonb_build_object('nominal',c.nominal,'maximum',c.maximum) end,
   'resources',coalesce((select jsonb_agg(jsonb_build_object('kind',b.resource_kind,'id',b.resource_id) order by b.resource_kind,b.resource_id)
    from core.resource_bookings b where b.org_id=org and b.state='active' and ((c.kind='session' and b.session_id=c.id) or (c.kind='event' and b.event_id=c.id))),'[]'::jsonb)) ||
   case when c.kind='session' then jsonb_build_object('discipline_id',c.discipline_id) else jsonb_build_object('discipline_ids',c.discipline_ids) end || case when c.kind='session' and m.enabled and private.session_needs_instructor(org,c.id)
    then jsonb_build_object('management_attention','instructor_required') else '{}'::jsonb end ||
   jsonb_build_object('_at',c.starts_at,'_kind',c.kind,'_preference_score',c.preference_score) order by c.preference_score desc,c.starts_at,c.id,c.kind),'[]'::jsonb),
   (select count(*)>lim from visible) into items,has_more from page c left join managers m on m.center_id=c.center_id
   left join private.capacity_view(org,array(select id from page where kind='session'),clock_timestamp()) h
    on c.kind='session' and h.session_id=c.id;
 else
  select coalesce(jsonb_agg(x.item order by case when sort_name='created_at_desc' then x.at_time end desc,
   case when sort_name<>'created_at_desc' then x.at_time end,
   case when sort_name='created_at_desc' then x.id end desc,case when sort_name<>'created_at_desc' then x.id end) ,'[]'::jsonb) into items from (
   select v.id,case when sort_name='starts_at_asc' then s.starts_at else v.created_at end at_time,
   jsonb_build_object('id',v.id,'session_id',v.session_id,'person_id',v.person_id,'subscriber_number',private.subscriber_number(org,v.person_id),'state',v.state,'mode',v.mode,'version',v.version,'booking_category',v.booking_category,
   '_at',case when sort_name='starts_at_asc' then s.starts_at else v.created_at end,'_kind','reservation') item
   from core.reservations v join core.sessions s on s.org_id=v.org_id and s.id=v.session_id and s.center_id=v.center_id
   where v.org_id=org and private.center_accessible(org,v.center_id) and (center is null or v.center_id=center)
   and (r->>'person_id' is null or v.person_id=(r->>'person_id')::uuid)
   and (r->>'session_id' is null or v.session_id=(r->>'session_id')::uuid)
   and (r->>'reservation_id' is null or v.id=(r->>'reservation_id')::uuid)
   and (lo is null or (s.starts_at<hi and s.ends_at>lo))
   and (time_filter is null or time_filter='all' or (time_filter='upcoming' and s.starts_at>=filter_at) or (time_filter='past' and s.starts_at<filter_at))
   and (private.is_org_reader(org,actor) or private.is_manager(org,actor,v.center_id) or private.schedule_staff(org,actor,v.center_id)
    or private.p07_same_person(org,v.person_id,actor) or (v.state in ('active','completed') and private.session_assignee(org,actor,s.id)))
   and (cur is null or (sort_name='created_at_desc' and (v.created_at,v.id)<(at_time,last_id))
    or (sort_name<>'created_at_desc' and (case when sort_name='starts_at_asc' then s.starts_at else v.created_at end,v.id)>(at_time,last_id)))
   order by case when sort_name='created_at_desc' then v.created_at end desc,
    case when sort_name='starts_at_asc' then s.starts_at when sort_name='created_at_asc' then v.created_at end,
    case when sort_name='created_at_desc' then v.id end desc,
    case when sort_name<>'created_at_desc' then v.id end
   limit lim+1
  ) x;
 end if;
 if jsonb_array_length(items)>lim then
  items:=items-(jsonb_array_length(items)-1);
  has_more:=true;
 end if;
 if has_more then
  last_item:=items->(lim-1);
  token:=encode(convert_to(jsonb_build_object('scope',scope_hash,'time_filter_at',case when time_filter is not null then filter_at end,'at',last_item->>'_at','id',last_item->>'id','kind',last_item->>'_kind','score',last_item->>'_preference_score')::text,'UTF8'),'hex');
 end if;
 select coalesce(jsonb_agg(v-'_at'-'_kind'-'_preference_score' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality a(v,n);
 if op='reservation_list_v1' and coalesce((r->>'include_source_summary')::bool,false) then
  select coalesce(jsonb_agg(x||jsonb_build_object('source_summary',private.reservation_source_summary(org,(select v.center_id from core.reservations v where v.org_id=org and v.id=(x->>'id')::uuid),actor,(x->>'id')::uuid)) order by n),'[]')
   into items from jsonb_array_elements(items) with ordinality t(x,n);
 end if;
 if op='calendar_get_v1' and r->'include_session_summary'='true'::jsonb then
  with page as materialized (
   select x,n,(x->>'id')::uuid id,(x->>'center_id')::uuid center_id from jsonb_array_elements(items) with ordinality t(x,n)
  )
  select coalesce(jsonb_agg(p.x||case when s.summary is null then '{}'::jsonb else jsonb_build_object('session_summary',
   s.summary||case when coalesce((r->>'include_management_labels')::boolean,false) then
    case when private.member_summary_enabled(org,array['session_get_v1'],
     jsonb_build_object('org_id',org,'center_id',p.center_id,'session_id',p.id))
    then private.calendar_management_labels(org,actor,p.center_id,p.id) else '{}'::jsonb end else '{}'::jsonb end
   ||case when k.kind is null then '{}'::jsonb else jsonb_build_object('series_kind',k.kind) end) end order by p.n),'[]'::jsonb)
  into items from page p left join private.calendar_session_summaries(org,actor,
   array(select id from page where x->>'type'='session')) s on p.x->>'type'='session' and s.session_id=p.id and s.center_id=p.center_id
   left join private.calendar_series_kinds(org,case when r->'include_series'='true'::jsonb then
    array(select id from page where x->>'type'='session') else '{}'::uuid[] end) k on k.session_id=s.session_id;
 elsif op='reservation_list_v1' and r->'include_self_summary'='true'::jsonb then
  select coalesce(jsonb_agg(x||case when s.summary is not null then jsonb_build_object('self_summary',s.summary)
   else '{}'::jsonb end order by n),'[]'::jsonb)
  into items
  from jsonb_array_elements(items) with ordinality t(x,n)
  cross join lateral (select private.reservation_self_summary(org,actor,(x->>'id')::uuid) summary offset 0) s;
 end if;
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',case when time_filter is not null then filter_at else now() end);
end$function$;
