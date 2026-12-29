CREATE OR REPLACE FUNCTION private.execute_configuration_operation(p_operation text, r jsonb, org uuid, center uuid, person uuid, actor_account uuid, record_id uuid, operation_id uuid, p_ids uuid[], p_aux jsonb, cm boolean, org_reader boolean, p_session_id uuid)
 RETURNS private.operation_result
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
 version_n bigint:=1;
 subject text:='organizations';
 out jsonb;
 entry jsonb;
 limit_n bigint;
 selected uuid;
 token text;
 scope_hash text;
 audit_delta jsonb;
 start_at timestamptz;
 terms jsonb;
begin
 case p_operation
 when 'discipline_save_v1' then
  if r->>'discipline_id' is null then insert into core.disciplines(id,org_id,name,state) values(record_id,org,r->>'name',r->>'state');
  else
   record_id:=(r->>'discipline_id')::uuid;
   update core.disciplines set name=r->>'name',state=r->>'state',version=version+1 where org_id=org and id=record_id and version=(r->>'expected_version')::bigint returning version into version_n;
   if not found then perform private.fail('VERSION_CONFLICT');end if;
  end if;subject:='disciplines';

 when 'center_discipline_set_v1' then
  if r->>'default_room_id' is not null then
   perform private.starter_assert_selected(org,'room',(r->>'default_room_id')::uuid);
   if not exists(select from core.rooms z where z.org_id=org and z.center_id=center and z.id=(r->>'default_room_id')::uuid and z.state='active' for share)
    then perform private.fail('NOT_FOUND');end if;
  end if;
  if not exists(select 1 from core.disciplines where org_id=org and id=(r->>'discipline_id')::uuid and state='active') then perform private.fail('NOT_FOUND');end if;
  select id into selected from core.center_disciplines where org_id=org and center_id=center and discipline_id=(r->>'discipline_id')::uuid;
  if found then
   update core.center_disciplines set state=r->>'state',
    paired=coalesce((r->>'paired')::boolean,paired),
    duration_minutes=case when r?'duration_minutes' then (r->>'duration_minutes')::integer else duration_minutes end,
    default_room_id=case when r?'default_room_id' then (r->>'default_room_id')::uuid else default_room_id end,version=version+1 where id=selected and version=(r->>'expected_version')::bigint returning version into version_n;
   if not found then perform private.fail('VERSION_CONFLICT');end if;record_id:=selected;
  else
   if r ? 'expected_version' then perform private.fail('VERSION_CONFLICT');end if;
   insert into core.center_disciplines(id,org_id,center_id,discipline_id,state,paired,duration_minutes,default_room_id)
    values(record_id,org,center,(r->>'discipline_id')::uuid,r->>'state',coalesce((r->>'paired')::boolean,false),
     (r->>'duration_minutes')::integer,(r->>'default_room_id')::uuid);
  end if;subject:='center_disciplines';

 when 'disciplines_list_v1' then
  if r->>'center_id' is not null then
   perform private.assert_center(org,(r->>'center_id')::uuid);
   if not org_reader and not private.program_editor(org,person,(r->>'center_id')::uuid) then perform private.fail('FORBIDDEN');end if;
  end if;

  if not org_reader and not exists(select 1 from core.centers c where c.org_id=org and c.state='active' and private.center_accessible(org,c.id) and private.program_editor(org,person,c.id)) then perform private.fail('FORBIDDEN');end if;
  if r#>>'{page,sort}' is not null and r#>>'{page,sort}'<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
  scope_hash:=encode(extensions.digest((r-'request_id'-'page')::text,'sha256'),'hex');entry:=null;
  if r#>>'{page,cursor}' is not null then
   begin entry:=convert_from(decode(r#>>'{page,cursor}','hex'),'UTF8')::jsonb;
    if jsonb_typeof(entry)<>'object' or entry->>'scope' is distinct from scope_hash or entry->>'at' is null or entry->>'id' is null then perform private.fail('VALIDATION_FAILED');end if;
    start_at:=(entry->>'at')::timestamptz;selected:=(entry->>'id')::uuid;
   exception when others then perform private.fail('VALIDATION_FAILED');end;
  end if;
  limit_n:=coalesce((r#>>'{page,limit}')::int,50);
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'state',x.state,'version',x.version,'_at',x.created_at) order by x.created_at,x.id),'[]'::jsonb) into out from
   (select d.* from core.disciplines d where d.org_id=org and (r->>'center_id' is null or exists(select 1 from core.center_disciplines local_d where local_d.org_id=org and local_d.discipline_id=d.id and local_d.center_id=(r->>'center_id')::uuid)) and (org_reader or (d.state='active' and exists(select 1 from core.center_disciplines cd join core.centers c on c.org_id=cd.org_id and c.id=cd.center_id where cd.org_id=org and cd.discipline_id=d.id and cd.state='active' and c.state='active' and private.center_accessible(org,c.id) and private.program_editor(org,person,c.id)))) and (entry is null or (d.created_at,d.id)>(start_at,selected)) order by d.created_at,d.id limit limit_n+1) x;
  token:=null;
  if jsonb_array_length(out)>limit_n then
   out:=out-(jsonb_array_length(out)-1);entry:=out->(jsonb_array_length(out)-1);
   token:=encode(convert_to(jsonb_build_object('scope',scope_hash,'at',entry->>'_at','id',entry->>'id')::text,'UTF8'),'hex');
  end if;
  select coalesce(jsonb_agg(v-'_at' order by n),'[]'::jsonb) into out from jsonb_array_elements(out) with ordinality a(v,n);
  if (r->>'include_studio')::bool then
   if center is null or not private.is_manager(org,person,center) then perform private.fail('FORBIDDEN');end if;
   -- Restrict both instructor joins to this page and tenant.
   with page as materialized (
    select v,n,cd.* from jsonb_array_elements(out) with ordinality t(v,n)
    join core.center_disciplines cd on cd.org_id=org and cd.center_id=center and cd.discipline_id=(v->>'id')::uuid
   ), plan_scope as materialized (
    select case when private.current_plan_name(org)='starter' then private.starter_scope(org) end chosen
   ), defaults as materialized (
    select private.program_preparation_duration(org,center) mins,
     case when count(*)=1 then (array_agg(only_room.id))[1] end room_id
    from (select u.id from core.rooms u where u.org_id=org and u.center_id=center and u.state='active'
      and ((select chosen from plan_scope) is null or u.id::text=(select chosen->>'room_id' from plan_scope)) limit 2) only_room
   ), links as (
    select pd.discipline_id,pd.person_id,null::uuid class_id from core.person_disciplines pd join page g using(discipline_id)
     where pd.org_id=org and pd.center_id=center and pd.kind='instructor' and pd.state='active'
    union all
    select cl.discipline_id,a.person_id,cl.id from core.classes cl join page g using(discipline_id)
     join core.class_assignments a on a.org_id=org and a.center_id=center and a.class_id=cl.id and a.state='active' and a.duty='instructor'
     where cl.org_id=org and cl.center_id=center and cl.state='active'
   ), teachers as (
    select l.discipline_id,jsonb_agg(jsonb_build_object('person_id',l.person_id,'class_id',l.class_id) order by l.person_id,l.class_id) duties
    from links l join core.role_assignments ra on ra.org_id=org and ra.scope_center_id=center and ra.person_id=l.person_id and ra.role='instructor' and ra.state='active'
    group by l.discipline_id
   )
   select coalesce(jsonb_agg(g.v||jsonb_build_object('studio',jsonb_build_object('version',g.version,'state',g.state,'paired',g.paired,
    'duration_minutes',g.duration_minutes,'default_room_id',rm.id,'suggested_room_id',coalesce(rm.id,def.room_id),
    'suggested_duration_minutes',coalesce(g.duration_minutes,def.mins),'instructors',coalesce(t.duties,'[]'))) order by g.n),'[]') into out
   from page g cross join defaults def left join teachers t using(discipline_id)
   left join core.rooms rm on rm.org_id=org and rm.center_id=center and rm.id=g.default_room_id and rm.state='active'
    and ((select chosen from plan_scope) is null or rm.id::text=(select chosen->>'room_id' from plan_scope));
  end if;
  out:=jsonb_build_object('items',out,'next_cursor',token);

 when 'policy_publish_v1' then
  if r->>'key'='sale_discount_percent_upper' and center is not null then perform private.fail('VALIDATION_FAILED');end if;

  terms:=private.lesson_dispatch(p_operation,r,org,center,actor_account,person,operation_id,p_ids,p_aux);
  out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';audit_delta:=terms->'audit';
  if terms#>>'{audit,request,reason}' is not null then r:=r||jsonb_build_object('reason',terms#>>'{audit,request,reason}');end if;

 when 'policies_get_v1' then
  if not org_reader and not cm then perform private.fail('FORBIDDEN');end if;
  select coalesce(jsonb_agg(jsonb_build_object('key',x.key,'scope',case when x.scope_center_id is null then jsonb_build_object('kind','organization') else jsonb_build_object('kind','center','center_id',x.scope_center_id) end,'value',case when x.key in ('request_window','reservation_window') and x.value->>'opens_minutes_before'=x.value->>'closes_minutes_before'
     then x.value||jsonb_build_object('closed',true) else x.value end,
    'effective_at',x.effective_at,'mandatory',x.mandatory,'version',x.version) ||
    case when x.key='waitlist_offer_minutes' then jsonb_build_object('offer_duration_usable',coalesce((x.value->>'value')::numeric between 1 and 2147483647,false))
     else '{}'::jsonb end order by x.key),'[]'::jsonb) into out
   from (select p.* from (select distinct p.key from core.policy_versions p where p.org_id=org and (jsonb_array_length(r->'keys')=0 or p.key in(select jsonb_array_elements_text(r->'keys')))) k cross join lateral private.policy_at(org,center,k.key,clock_timestamp()) p where p.id is not null) x;

 when 'settings_catalog_get_v1','settings_get_v1','settings_update_v1','settings_reset_preview_v1','settings_reset_apply_v1','settings_history_get_v1' then
  out:=private.frontend_settings_execute(p_operation,r,actor_account,person,operation_id,p_ids,coalesce(p_aux,'{}')||jsonb_build_object('catalog_session_id',p_session_id));record_id:=actor_account;subject:='accounts';
 else perform private.fail('NOT_FOUND');
 end case;
 if p_operation in ('discipline_save_v1','center_discipline_set_v1') then
  perform private.discipline_presentation_write(p_operation,r,org,center,record_id);
  if r?'presentation' then audit_delta:=coalesce(audit_delta,'{}'::jsonb)||jsonb_build_object('presentation',r->'presentation');end if;
 elsif p_operation='disciplines_list_v1' and coalesce((r->>'include_presentation')::boolean,false) then
  out:=jsonb_set(out,'{items}',coalesce((select jsonb_agg(x||jsonb_build_object('presentation',private.discipline_presentation_view(org,(x->>'id')::uuid,(r->>'center_id')::uuid)) order by n)
   from jsonb_array_elements(out->'items') with ordinality e(x,n)),'[]'::jsonb));
 end if;
 return row(out,record_id,version_n,subject,audit_delta,r,center,person)::private.operation_result;
end
$function$;
