CREATE OR REPLACE FUNCTION private.settlement_dispatch(op text, r jsonb, org uuid, account uuid, person uuid, operation uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare primary_id uuid:=private.new_id(ids,2);ver bigint:=1;target uuid:=(r->>'person_id')::uuid;center uuid:=(r->>'center_id')::uuid;scope jsonb;
 q private.settlement_requests;prior private.settlement_requests;rec private.settlement_records;al private.settlement_allocations;m private.settlement_movements;
 proposal jsonb:=r->'proposal';selected jsonb;line jsonb;idx int:=30;record_id uuid;amount bigint;result jsonb;items jsonb;
 lim int:=coalesce((r#>>'{page,limit}')::int,50);last_time timestamptz;last_id uuid;cur jsonb;token text;hash text;
begin
 scope:=private.settlement_authorize(op,r,org,account,person);
 if r ? 'operation_key' and length(btrim(r->>'reason'))=0 then perform private.fail('VALIDATION_FAILED');end if;
 if op in('settlement_authority_set_v1','settlement_delegation_set_v1') then
  insert into private.settlement_authority_versions(org_id) values(org) on conflict do nothing;
  select version into ver from private.settlement_authority_versions where org_id=org for update;
  if ver<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if op='settlement_delegation_set_v1' then center:=null;end if;
  update private.settlement_authority_versions set version=version+1 where org_id=org returning version into ver;
  update private.settlement_grants g set granted=(r->>'granted')::bool,version=ver where g.org_id=org and g.person_id=target and g.center_id is not distinct from center;
  if not found then insert into private.settlement_grants values(org,target,center,(r->>'granted')::bool,ver);end if;
  primary_id:=org;
 elsif op='settlement_authority_get_v1' then
  select coalesce((select version from private.settlement_authority_versions where org_id=org),1) into ver;
  select jsonb_build_object('org_id',org,'person_id',target,'subscriber_number',private.subscriber_number(org,target),'version',ver,
  'delegation_allowed',case when person=(select owner_person_id from core.organizations where id=org) or person=target then
   private.has_role(org,target,'org_manager') and exists(select 1 from private.settlement_grants g where g.org_id=org and g.person_id=target and g.center_id is null and g.granted) else false end,
  'center_grants',coalesce((select jsonb_agg(jsonb_build_object('center_id',c.id,'granted',coalesce(g.granted,false) and private.has_role(org,target,'center_manager',c.id)) order by c.id)
    from core.centers c left join private.settlement_grants g on g.org_id=c.org_id and g.center_id=c.id and g.person_id=target
    where c.org_id=org and (center is null or c.id=center) and (private.is_org_reader(org,person) or private.is_manager(org,person,c.id))),'[]'::jsonb)) into result;
 elsif op='settlement_request_submit_v1' then
  perform private.assert_center(org,(r->>'to_center_id')::uuid);
  if (r->>'from_center_id')::uuid=(r->>'to_center_id')::uuid then perform private.fail('VALIDATION_FAILED');end if;
  if not private.center_accessible(org,(r->>'to_center_id')::uuid) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
  if r->>'previous_id' is not null then
   select * into prior from private.settlement_requests x where x.org_id=org and x.id=(r->>'previous_id')::uuid;
   if prior.id is null or prior.from_center_id<>(r->>'from_center_id')::uuid or prior.to_center_id<>(r->>'to_center_id')::uuid or prior.currency<>r->>'currency' then perform private.fail('NOT_FOUND');end if;
   if prior.version<>(r->>'previous_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
   if prior.state='pending' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  end if;
  selected:=private.settlement_validate(org,(r->>'from_center_id')::uuid,(r->>'to_center_id')::uuid,r->>'currency',proposal);
  insert into private.settlement_requests(id,org_id,from_center_id,to_center_id,currency,state,initiator_account_id,reason,previous_id,proposal,dependencies,plan_snapshot,initiator_authority)
   values(primary_id,org,(r->>'from_center_id')::uuid,(r->>'to_center_id')::uuid,r->>'currency','pending',account,r->>'reason',prior.id,proposal,selected,
   private.settlement_plan_dependency(org,(r->>'from_center_id')::uuid,(r->>'to_center_id')::uuid),scope);
 elsif op in('settlement_request_withdraw_v1','settlement_request_decide_v1') then
  select * into q from private.settlement_requests x where x.org_id=org and x.id=(r->>'settlement_request_id')::uuid for update;
  if q.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if q.state<>'pending' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if op='settlement_request_decide_v1' and r->>'decision'='approve' then
   if not private.center_accessible(org,q.from_center_id) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
   if q.plan_snapshot is distinct from private.settlement_plan_dependency(org,q.from_center_id,q.to_center_id) then perform private.fail('PREVIEW_STALE');end if;
   if not exists(select 1 from core.role_assignments ar join core.account_links lk on lk.id=ar.account_link_id and lk.org_id=ar.org_id
     join private.settlement_grants ag on ag.org_id=ar.org_id and ag.person_id=ar.person_id and ag.center_id=ar.scope_center_id
     where ar.org_id=org and ar.id=(q.initiator_authority->>'manager_role_id')::uuid and ar.version=(q.initiator_authority->>'manager_role_version')::bigint
     and ar.state='active' and lk.state='active' and lk.verified_at is not null and ag.granted and ag.version=(q.initiator_authority->>'settlement_grant_version')::bigint) then perform private.fail('PREVIEW_STALE');end if;
   selected:=private.settlement_validate(org,q.from_center_id,q.to_center_id,q.currency,q.proposal);
   if selected is distinct from q.dependencies then perform private.fail('PREVIEW_STALE');end if;
   record_id:=private.new_id(ids,20);
   insert into private.settlement_records(id,org_id,request_id,kind,amount_minor,currency,approved_by_account_id,original_record_id)
    values(record_id,org,q.id,q.proposal->>'kind',(q.proposal->>'amount_minor')::bigint,q.currency,account,(q.proposal->>'original_record_id')::uuid);
   for line in select e from jsonb_array_elements(selected) e loop
    amount:=(line->>'amount_minor')::bigint;
    select * into m from private.settlement_movements x where x.org_id=org and x.id=(line->>'movement_id')::uuid for update;
    if q.proposal->>'kind'='correction' then
     select * into al from private.settlement_allocations x where x.org_id=org and x.id=(line->>'allocation_id')::uuid for update;
     update private.settlement_allocations set unreversed_minor=unreversed_minor-amount,version=version+1 where org_id=org and id=al.id;
     update private.settlement_movements set open_minor=open_minor+amount,version=version+1 where org_id=org and id=m.id;
    else
     update private.settlement_movements set open_minor=open_minor-amount,version=version+1 where org_id=org and id=m.id;
    end if;
    insert into private.settlement_allocations(id,org_id,record_id,movement_id,side,amount_minor,unreversed_minor,previous_id)
     values(private.new_id(ids,idx),org,record_id,m.id,line->>'side',amount,case when q.proposal->>'kind'='correction' then 0 else amount end,
     case when q.proposal->>'kind'='correction' then al.id end);
    insert into private.settlement_movements(id,org_id,debtor_center_id,creditor_center_id,currency,amount_minor,open_minor,kind,previous_id,operation_id)
     values(private.new_id(ids,idx+1),org,case when q.proposal->>'kind'='correction' then m.debtor_center_id else m.creditor_center_id end,
     case when q.proposal->>'kind'='correction' then m.creditor_center_id else m.debtor_center_id end,q.currency,amount,0,
     case when q.proposal->>'kind'='correction' then 'payment_reversal' when q.proposal->>'kind'='offset' then 'offset' else 'payment' end,m.id,operation);
    idx:=idx+2;
   end loop;
   if q.proposal->>'kind'='correction' then update private.settlement_records set version=version+1 where org_id=org and id=(q.proposal->>'original_record_id')::uuid;end if;
  end if;
  update private.settlement_requests set state=case when op='settlement_request_withdraw_v1' then 'withdrawn' when r->>'decision'='approve' then 'approved' else 'rejected' end,
   decision_account_id=case when op='settlement_request_decide_v1' then account end,
   decision_authority=case when op='settlement_request_decide_v1' then scope end,reason=r->>'reason',version=version+1
   where org_id=org and id=q.id returning version into ver;primary_id:=q.id;
 elsif op='settlement_request_get_v1' then
  select * into q from private.settlement_requests x where x.org_id=org and x.id=(r->>'settlement_request_id')::uuid and center in(x.from_center_id,x.to_center_id);
  if q.id is null then perform private.fail('NOT_FOUND');end if;
  result:=private.settlement_request_view(org,q.id);
 else
  if coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
  hash:=md5(jsonb_build_object('actor',account,'op',op,'request',r-'request_id'-'page')::text);
  if r#>>'{page,cursor}' is not null then
   begin
    cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
    if cur->>'scope' is distinct from hash then perform private.fail('VALIDATION_FAILED');end if;
    last_time:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;
   exception when others then perform private.fail('VALIDATION_FAILED');end;
  end if;
  if op='settlement_movements_list_v1' then
   select coalesce(jsonb_agg(jsonb_build_object('data',to_jsonb(x)-'operation_id'-'org_id','at',x.created_at,'id',x.id) order by x.created_at,x.id),'[]') into items from(
    select m.* from private.settlement_movements m where m.org_id=org and center in(m.debtor_center_id,m.creditor_center_id) and m.currency=r->>'currency'
    and(last_id is null or (m.created_at,m.id)>(last_time,last_id)) order by m.created_at,m.id limit lim+1)x;
   -- Money is a decimal string, including open balances.
   select coalesce(jsonb_agg(jsonb_set(jsonb_set(e,'{data,amount_minor}',to_jsonb(e#>>'{data,amount_minor}')),'{data,open_minor}',to_jsonb(e#>>'{data,open_minor}')) order by ord),'[]') into items
   from jsonb_array_elements(items) with ordinality t(e,ord);
  else
   select coalesce(jsonb_agg(jsonb_build_object('data',private.settlement_request_view(org,x.id),'at',x.created_at,'id',x.id) order by x.created_at,x.id),'[]') into items from(
    select z.* from private.settlement_requests z where z.org_id=org and center in(z.from_center_id,z.to_center_id)
    and(last_id is null or (z.created_at,z.id)>(last_time,last_id)) order by z.created_at,z.id limit lim+1)x;
  end if;
  if jsonb_array_length(items)>lim then
   items:=items-(jsonb_array_length(items)-1);token:=encode(convert_to(jsonb_build_object('scope',hash,'at',items->-1->'at','id',items->-1->'id')::text,'utf8'),'hex');
  end if;
  result:=jsonb_build_object('items',coalesce((select jsonb_agg(e->'data' order by ord) from jsonb_array_elements(items) with ordinality t(e,ord)),'[]'),
   'next_cursor',token,'as_of',clock_timestamp());
 end if;
 if result is null then result:=jsonb_build_object('operation_id',operation,'primary_id',primary_id,'version',ver,'replayed',false)||case when op in('settlement_authority_set_v1','settlement_delegation_set_v1') then jsonb_build_object('related','[]'::jsonb) else '{}'::jsonb end;end if;
 return jsonb_build_object('data',result,'primary_id',primary_id,'subject','organizations','audit',jsonb_build_object('step_authority',scope||jsonb_build_object('actor_account_id',account),'settlement_request_id',case when op like 'settlement_request_%' then primary_id end),
 'notify_person',case when op='settlement_request_decide_v1' then private.person_for(org,q.initiator_account_id) else person end);
end$function$;
