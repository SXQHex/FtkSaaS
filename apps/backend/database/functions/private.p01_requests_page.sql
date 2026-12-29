CREATE OR REPLACE FUNCTION private.p01_requests_page(r jsonb, org uuid, actor uuid, center uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare lim int:=coalesce((r#>>'{page,limit}')::int,50);h text;cur jsonb;last_at timestamptz;last_id uuid;items jsonb;token text;v jsonb;
 status_filter text:=coalesce(r->>'status','all');summary jsonb;
 manager bool:=private.is_manager(org,actor,center) or private.staff_grant(org,actor,center,'request.resolve') or private.staff_grant(org,actor,center,'request.write');
begin
 if not private.center_accessible(org,center) then perform private.fail('NOT_FOUND');end if;
 if status_filter not in ('all','pending','alternative_offered','resolved') or (r ? 'catalog' and (r ? 'status' or r ? 'include_summary')) then perform private.fail('VALIDATION_FAILED');end if;
 if lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 if not manager and not private.is_org_reader(org,actor) and not exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and private.p07_same_person(org,person_id,actor) and kind='student' and state='active') then perform private.fail('FORBIDDEN');end if;
 if r ? 'requested_start' then
  if r->>'operation'<>'lesson_request_create_v1' or ((r#>'{selector,key}')-'requested_start')<>'{}'::jsonb then perform private.fail('VALIDATION_FAILED');end if;
  return jsonb_build_object('items','[]'::jsonb,'next_cursor',null,'window_assessment',
    private.request_window_assessment(org,center,(r->>'requested_start')::timestamptz,statement_timestamp()));
 end if;
 if r ? 'catalog' then return private.p01_request_catalog(r,org,actor,center);end if;
 h:=md5(jsonb_build_object('actor',actor,'request',r-'request_id'-'page')::text);
 if r#>>'{page,cursor}' is not null then
  begin cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'id' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 select coalesce(jsonb_agg(x.item order by x.created_at,x.id),'[]'::jsonb) into items from (
  select q.created_at,q.id,jsonb_build_object('operation',r->'operation','entity',jsonb_build_object('type','lesson_requests','id',q.id),'exists',true,'state',q.state,'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','lesson_requests','id',q.id),'version',q.version)),'as_of',clock_timestamp(),'current',null,'request_detail',(to_jsonb(q)-'org_id'-'student_note')||
  case when q.student_note is not null and (private.p07_same_person(org,actor,q.person_id)
   or private.is_manager(org,actor,center) or private.staff_grant(org,actor,center,'request.resolve'))
  then jsonb_build_object('student_note',q.student_note) else '{}'::jsonb end||jsonb_build_object('subscriber_number',private.subscriber_number(org,q.person_id),'alternatives',coalesce((select jsonb_agg(to_jsonb(a)-'org_id'-'center_id' order by a.created_at,a.id) from core.request_alternatives a where a.org_id=org and a.center_id=center and a.request_id=q.id),'[]'::jsonb))) item
  from core.lesson_requests q where q.org_id=org and q.center_id=center
  and (manager or private.is_org_reader(org,actor) or private.p07_same_person(org,q.person_id,actor))
  and (r->>'lesson_request_id' is null or q.id=(r->>'lesson_request_id')::uuid)
  and (r->>'person_id' is null or q.person_id=(r->>'person_id')::uuid)
  and (r->>'discipline_id' is null or q.discipline_id=(r->>'discipline_id')::uuid)
  and (status_filter='all' or (status_filter='resolved' and q.state in ('approved','rejected','withdrawn','expired')) or q.state=status_filter)
  and (last_id is null or (q.created_at,q.id)>(last_at,last_id)) order by q.created_at,q.id limit lim+1
 ) x;
 if jsonb_array_length(items)>lim then
  items:=items-(jsonb_array_length(items)-1);v:=items->(jsonb_array_length(items)-1);
  token:=encode(convert_to(jsonb_build_object('scope',h,'at',v#>>'{request_detail,created_at}','id',v#>>'{request_detail,id}')::text,'utf8'),'hex');
 end if;
 if coalesce((r->>'include_summary')::bool,false) then
  select jsonb_build_object('pending',count(*) filter(where q.state='pending'),'alternative_offered',count(*) filter(where q.state='alternative_offered'),
   'approved',count(*) filter(where q.state='approved'),'rejected',count(*) filter(where q.state='rejected')) into summary
  from core.lesson_requests q where q.org_id=org and q.center_id=center
  and (manager or private.is_org_reader(org,actor) or private.p07_same_person(org,q.person_id,actor))
  and (r->>'lesson_request_id' is null or q.id=(r->>'lesson_request_id')::uuid)
  and (r->>'person_id' is null or q.person_id=(r->>'person_id')::uuid)
  and (r->>'discipline_id' is null or q.discipline_id=(r->>'discipline_id')::uuid)
 and q.state in ('pending','alternative_offered','approved','rejected');
 end if;
 return jsonb_build_object('items',items,'next_cursor',token)||case when summary is not null then jsonb_build_object('lesson_request_summary',summary) else '{}'::jsonb end;
end$function$;
