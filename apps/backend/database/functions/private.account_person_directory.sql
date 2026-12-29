CREATE OR REPLACE FUNCTION private.account_person_directory(r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare k jsonb:=r#>'{selector,key}';raw jsonb;filtered jsonb;result jsonb;items jsonb;summary jsonb;at timestamptz:=clock_timestamp(); starter boolean;org_reader boolean;names_enabled boolean;actor_root uuid;
begin
 if center is null or not private.is_manager(org,actor,center) then perform private.fail('FORBIDDEN');end if;
 perform private.assert_center(org,center);
 if private.access_mode(org)='bootstrap' then perform private.fail('SUBSCRIPTION_NOT_STARTED');end if;
 if private.access_mode(org)='closed' then perform private.fail('SERVICE_UNAVAILABLE');end if;
 if k->>'directory' is distinct from 'center' or k->>'view' is distinct from 'people' or coalesce(k->>'status','all') not in ('linked','unlinked','all') then perform private.fail('VALIDATION_FAILED');end if;
 if r->'entity' is not null and r->'entity'<>'null'::jsonb then perform private.fail('VALIDATION_FAILED');end if;
 -- Resolve each participating identity once. Calling same_person inside a
 -- correlated EXISTS for every person/relationship pair made this directory
 -- quadratic, before its cursor page was even selected.
 starter:=private.current_plan_name(org)='starter';
 if not starter then
  org_reader:=private.is_org_reader(org,actor);
  actor_root:=private.p07_person_root(org,actor);
  names_enabled:=private.member_summary_enabled(org,array['person_get_v1'],jsonb_build_object('org_id',org,'center_id',center));
 end if;
 with roots as materialized(
  select x.id from private.account_directory_center_roots(org,center) x
 ), links as materialized(
  select distinct on (x.person_id) x.id,x.version,x.person_id
  from (
   select l.id,l.version,l.created_at,case when p.merged_into_id is null then p.id else private.p07_person_root(org,p.id) end person_id
   from core.account_links l join core.people p on p.org_id=l.org_id and p.id=l.person_id
   where l.org_id=org and l.state='active'
  ) x
  order by x.person_id,x.created_at,x.id
 ), eligible as materialized(
  select p.id,p.version,p.created_at,case
   when starter is distinct from false then private.directory_person_name(org,center,actor,p.id)
   when not names_enabled then null
   when org_reader or p.id=actor_root then p.display_name
   when private.person_operational_scope_matches(org,center,p.id,true) then p.display_name
   when private.person_assigned_access(org,actor,center,p.id) then p.display_name
   end display_name
  from core.people p join roots z on z.id=p.id where p.org_id=org and p.merged_into_id is null
   and (k->>'query' is null or lower(p.display_name) like private.people_substring_pattern(k->>'query'))
 ), rows as(
  select p.*,l.id link_id,l.version link_version from eligible p left join links l on l.person_id=p.id where p.display_name is not null
 ) select coalesce(jsonb_agg(jsonb_build_object('id',id,'version',version,'created_at',created_at,'display_name',display_name,'link_id',link_id,'link_version',link_version,
  'status',case when link_id is null then 'unlinked' else 'linked' end) order by created_at,id),'[]') into raw from rows;
 select coalesce(jsonb_agg(x order by n),'[]') into filtered from jsonb_array_elements(raw) with ordinality a(x,n) where coalesce(k->>'status','all')='all' or x->>'status'=k->>'status';
 select jsonb_build_object('total',jsonb_array_length(raw),'filtered',jsonb_array_length(filtered),'by_state',coalesce(jsonb_agg(jsonb_build_object('state',state,'count',n) order by state),'[]')) into summary
 from(select x->>'status' state,count(*) n from jsonb_array_elements(raw) x group by x->>'status') counts;
 result:=private.p06_page(filtered,r->'page',md5(jsonb_build_object('actor',actor,'account',account,'request',r-'request_id'-'page')::text),at);
 select coalesce(jsonb_agg(case when x->>'link_id' is not null then private.access_directory_item('account_link_remove_v1',org,center,actor,account,(x->>'link_id')::uuid,at)
  else jsonb_build_object('operation','account_link_remove_v1','entity',jsonb_build_object('type','people','id',x->'id'),'exists',true,'state','inactive',
   'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','people','id',x->'id'),'version',x->'version')),'as_of',at,
   'current',jsonb_build_object('operation','account_link_remove_v1','values',jsonb_build_object('person_id',x->'id','actionable',false))) end
  ||jsonb_build_object('access_detail',jsonb_build_object('kind','person_account','person_id',x->'id','display_name',x->'display_name','created_at',x->'created_at','linked',x->>'link_id' is not null,'can_send_invitation',private.directory_resend_allowed(org,center,actor,(x->>'id')::uuid))
   ||coalesce((select jsonb_build_object('linked_at',l.created_at,'last_used_on',u.last_used_on)
    from core.account_links l left join private.account_link_usage u on u.link_id=l.id
    where l.org_id=org and l.id=(x->>'link_id')::uuid),'{}'::jsonb)) order by n),'[]') into items from jsonb_array_elements(result->'items') with ordinality a(x,n);
 return jsonb_build_object('data',jsonb_set(result,'{items}',items)||jsonb_build_object('access_summary',summary),'subject','people');
end$function$;
