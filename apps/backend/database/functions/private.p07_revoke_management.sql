CREATE OR REPLACE FUNCTION private.p07_revoke_management(r jsonb, org uuid, center uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare op text:=r->>'operation';k jsonb:=r#>'{selector,key}';lim int:=coalesce((r#>>'{page,limit}')::int,50);cur jsonb;last_at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();read_at timestamptz:=asof;account uuid;
 h text;result jsonb;items jsonb;summary jsonb;token text;last_item jsonb;
begin
 if op='account_link_remove_v1' and k->>'view'='people' then
  select l.account_id into account from core.account_links l where l.org_id=org and l.person_id=actor and l.state='active' and l.verified_at is not null;
  return private.account_person_directory(r,org,center,actor,account);
 end if;
 if k->>'directory' is distinct from 'center' then return private.p07_revoke_management_person(r,org,center,actor);end if;
 if center is null or r#>>'{selector,operation}' is distinct from op or op not in ('account_access_revoke_v1','account_link_remove_v1') or r->'entity' is not null and r->'entity'<>'null'::jsonb then perform private.fail('VALIDATION_FAILED');end if;
 if lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 perform private.assert_center(org,center);
 if op='account_link_remove_v1' and not private.is_manager(org,actor,center) then perform private.fail('FORBIDDEN');end if;
 if op='account_access_revoke_v1' and not (private.is_manager(org,actor,center) or private.staff_grant(org,actor,center,'invite.student') or private.has_role(org,actor,'instructor',center) or private.staff_grant(org,actor,center,'person.manage')) then
  -- Default native student invitation staff grant has no explicit override row.
  if not private.has_role(org,actor,'staff',center) then perform private.fail('FORBIDDEN');end if;
 end if;
 if private.access_mode(org)='bootstrap' then perform private.fail('SUBSCRIPTION_NOT_STARTED');end if;
 if private.access_mode(org)='closed' then perform private.fail('SERVICE_UNAVAILABLE');end if;
 select l.account_id into account from core.account_links l where l.org_id=org and l.person_id=actor and l.state='active' and l.verified_at is not null;
 h:=encode(extensions.digest(jsonb_build_object('account',account,'request',r-'request_id'-'page')::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if cur->>'scope' is distinct from h or last_at is null or last_id is null or asof is null or not isfinite(last_at) or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 with link_roots as materialized (
  select x.id from private.account_directory_center_roots(org,center) x where op='account_link_remove_v1'
 ), eligible as materialized(
  select i.id,i.created_at,case when i.state='pending' and i.expires_at<=read_at then 'expired' else i.state end state,private.directory_person_name(org,center,actor,i.person_id) display_name
   from core.invitations i join core.people p on p.org_id=i.org_id and p.id=private.p07_person_root(org,i.person_id)
   where op='account_access_revoke_v1' and i.org_id=org and i.center_id=center and i.created_at<=asof and private.can_invite(org,actor,center,i.person_id)
    and (k->>'query' is null or strpos(lower(private.directory_person_name(org,center,actor,i.person_id)),lower(k->>'query'))>0)
  union all
  select l.id,l.created_at,l.state,private.directory_person_name(org,center,actor,l.person_id) display_name from core.account_links l join core.people p on p.org_id=l.org_id and p.id=private.p07_person_root(org,l.person_id)
   where op='account_link_remove_v1' and l.org_id=org and l.created_at<=asof
    and exists(select 1 from link_roots x where x.id=p.id)
    and (k->>'query' is null or strpos(lower(private.directory_person_name(org,center,actor,l.person_id)),lower(k->>'query'))>0)
 ), counts as(select state,count(*) n from eligible group by state),matched as materialized(select * from eligible where k->>'status' is null or k->>'status'='all' or state=k->>'status' or (op='account_access_revoke_v1' and ((k->>'status'='open' and state='pending') or (k->>'status'='closed' and state in ('expired','accepted','revoked'))))),
 bounded as materialized(select * from matched where cur is null or (created_at,id)>(last_at,last_id) order by created_at,id limit lim+1),
 page as(select * from bounded order by created_at,id limit lim)
 select coalesce((select jsonb_agg(private.access_directory_item(op,org,center,actor,account,p.id,read_at)||jsonb_build_object('_at',p.created_at) order by p.created_at,p.id) from page p),'[]'::jsonb),
  jsonb_build_object('total',(select count(*) from eligible),'filtered',(select count(*) from matched),'by_state',coalesce((select jsonb_agg(jsonb_build_object('state',state,'count',n) order by state) from counts),'[]'::jsonb)),
  case when (select count(*) from bounded)>lim then 'more' end into items,summary,token;
 if token is not null then last_item:=items->-1;token:=encode(convert_to(jsonb_build_object('scope',h,'at',last_item->'_at','id',last_item#>'{entity,id}','as_of',asof)::text,'utf8'),'hex');end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality a(x,n);
 result:=jsonb_build_object('items',items,'next_cursor',token,'as_of',read_at,'access_summary',summary);
 return jsonb_build_object('data',result,'subject','people');
end$function$;
