begin;

-- Keep the native keyset filters and cursor. The lookahead row answers only
-- whether another page exists; capacity, resources and labels belong to items.
do $calendar$
declare
 body text:=pg_get_functiondef('private.schedule_page(text,jsonb,uuid,uuid,uuid)'::regprocedure);
 projection text:=$sql$jsonb_build_object('id',c.id,'type',c.kind,'center_id',c.center_id,'starts_at',c.starts_at,'ends_at',c.ends_at,'title',c.title,
   'capacity',case when c.kind='session' then private.capacity_view(org,c.id) else jsonb_build_object('nominal',c.nominal,'maximum',c.maximum) end,
   'resources',coalesce((select jsonb_agg(jsonb_build_object('kind',b.resource_kind,'id',b.resource_id) order by b.resource_kind,b.resource_id)
    from core.resource_bookings b where b.org_id=org and b.state='active' and ((c.kind='session' and b.session_id=c.id) or (c.kind='event' and b.event_id=c.id))),'[]'::jsonb)) ||
   case when c.kind='session' then jsonb_build_object('discipline_id',c.discipline_id) else jsonb_build_object('discipline_ids',c.discipline_ids) end || private.session_management_attention(org,c.id,actor) ||
   jsonb_build_object('_at',c.starts_at,'_kind',c.kind,'_preference_score',private.calendar_preference_score(pref,c.discipline_id))$sql$;
 anchor text;
begin
 anchor:='last_score bigint:=0;';
 if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Calendar declaration changed';end if;
 body:=replace(body,anchor,anchor||'has_more boolean:=false;');
 anchor:=$sql$select coalesce(jsonb_agg(x.item order by x.preference_score desc,x.starts_at,x.id,x.kind),'[]'::jsonb) into items from (
   select private.calendar_preference_score(pref,c.discipline_id) preference_score,c.starts_at,c.id,c.kind,$sql$||projection||' as item';
 if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Calendar projection changed';end if;
 body:=replace(body,anchor,$sql$with visible as materialized (
   select c.*,private.calendar_preference_score(pref,c.discipline_id) as preference_score$sql$);
 anchor:=$sql$order by private.calendar_preference_score(pref,c.discipline_id) desc,c.starts_at,c.id,c.kind limit lim+1
  ) x;$sql$;
 if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Calendar page boundary changed';end if;
 body:=replace(body,anchor,$sql$order by preference_score desc,c.starts_at,c.id,c.kind limit lim+1
  ), page as (
   select * from visible order by preference_score desc,starts_at,id,kind limit lim
  )
  select coalesce(jsonb_agg($sql$||replace(projection,'private.calendar_preference_score(pref,c.discipline_id)','c.preference_score')||
  $sql$ order by c.preference_score desc,c.starts_at,c.id,c.kind),'[]'::jsonb),
   (select count(*)>lim from visible) into items,has_more from page c;$sql$);
 anchor:=$sql$items:=items-(jsonb_array_length(items)-1);last_item:=items->(lim-1);$sql$;
 if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Schedule continuation changed';end if;
 execute replace(body,anchor,$sql$items:=items-(jsonb_array_length(items)-1);
  has_more:=true;
 end if;
 if has_more then
  last_item:=items->(lim-1);$sql$);
end$calendar$;

do $discovery$
declare
 body text:=pg_get_functiondef('private.member_lesson_discovery(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 anchor text:=$sql$) select coalesce(jsonb_agg(private.member_lesson_item(org,center,actor,v.id,wait_enabled) order by v.starts_at,v.id),'[]') into items from visible v;
 if jsonb_array_length(items)>lim then
  items:=items-lim;$sql$;
begin
 if cardinality(string_to_array(body,'wait_enabled bool;'))<>2 or cardinality(string_to_array(body,anchor))<>2 then
  raise exception 'Member discovery page changed';
 end if;
 body:=replace(body,'wait_enabled bool;','wait_enabled bool;has_more boolean;');
 execute replace(body,anchor,$sql$), page as (
  select * from visible order by starts_at,id limit lim
 ) select coalesce(jsonb_agg(private.member_lesson_item(org,center,actor,v.id,wait_enabled) order by v.starts_at,v.id),'[]'),
  (select count(*)>lim from visible) into items,has_more from page v;
 if has_more then$sql$);
end$discovery$;

-- Both self and broader reads keep authorization and field masks in the same
-- statement snapshot. The extra candidate carries only a sort key and an ID.
do $people$
declare
 body text:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 projection text:=$sql$private.people_page_projection(org,center,array_agg(x.id order by x.created_at,x.id),array_agg((x.id=person or org_reader or (people_operational_reader and private.person_operational_scope_matches(org,center,x.id,cm))) order by x.created_at,x.id))$sql$;
 anchor text;
begin
 anchor:='people_operational_reader bool;';
 if cardinality(string_to_array(body,anchor))<>2 then raise exception 'People declaration changed';end if;
 body:=replace(body,anchor,anchor||'people_has_more boolean;');
 anchor:='select '||projection||$sql$ into out from
   (select p.* from core.people p where p.org_id=org and p.state='active'$sql$;
 if cardinality(string_to_array(body,anchor))<>3 then raise exception 'People projection changed';end if;
 body:=replace(body,anchor,$sql$with candidates as materialized (
   select p.id,p.created_at from core.people p where p.org_id=org and p.state='active'$sql$);
 anchor:=$sql$and (entry is null or (p.created_at,p.id)>(start_at,selected)) order by p.created_at,p.id limit limit_n+1) x;$sql$;
 if cardinality(string_to_array(body,anchor))<>3 then raise exception 'People page boundary changed';end if;
 body:=replace(body,anchor,$sql$and (entry is null or (p.created_at,p.id)>(start_at,selected)) order by p.created_at,p.id limit limit_n+1
  ), page as (
   select * from candidates order by created_at,id limit limit_n
  )
  select $sql$||projection||$sql$,(select count(*)>limit_n from candidates) into out,people_has_more from page x;$sql$);
 anchor:=$sql$into out,people_has_more from page x;
  end if;
  token:=null;
  if jsonb_array_length(out)>limit_n then
   out:=out-(jsonb_array_length(out)-1);entry:=out->(jsonb_array_length(out)-1);$sql$;
 if cardinality(string_to_array(body,anchor))<>2 then raise exception 'People continuation changed';end if;
 execute replace(body,anchor,$sql$into out,people_has_more from page x;
  end if;
  token:=null;
  if people_has_more then
   entry:=out->-1;$sql$);
end$people$;

commit;
