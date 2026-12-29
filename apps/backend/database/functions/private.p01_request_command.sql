CREATE OR REPLACE FUNCTION private.p01_request_command(op text, r jsonb, org uuid, center uuid, actor uuid, auth_id uuid, auth_session uuid, operation uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare q core.lesson_requests;a core.request_alternatives;s core.sessions;entity_id uuid:=private.new_id(ids,2);ver bigint:=1;i int:=20;x jsonb;
 starts timestamptz;ends timestamptz;instructor uuid;answer jsonb;chosen_session uuid;chosen_reservation uuid;related jsonb:='[]';mid int:=cardinality(ids)/2;
begin
 if op='lesson_request_create_v1' then
  perform private.p01_request_window(org,center,(r->>'requested_start')::timestamptz,r,actor);
  if (r->>'requested_start')::timestamptz<=clock_timestamp() or (r->>'duration_minutes')::bigint<=0 then perform private.fail('VALIDATION_FAILED');end if;
  if not exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=(r->>'person_id')::uuid and kind='student' and state='active') then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
  if not exists(select 1 from core.center_disciplines c join core.disciplines d on d.org_id=c.org_id and d.id=c.discipline_id where c.org_id=org and c.center_id=center and c.discipline_id=(r->>'discipline_id')::uuid and c.state='active' and d.state='active') then perform private.fail('NOT_FOUND');end if;
  instructor:=(r->>'preferred_instructor_id')::uuid;
  if instructor is not null then perform private.p01_request_instructor(org,center,instructor);end if;
  if exists(select 1 from core.lesson_requests where org_id=org and center_id=center and person_id=(r->>'person_id')::uuid and discipline_id=(r->>'discipline_id')::uuid and requested_start=(r->>'requested_start')::timestamptz and duration_minutes=(r->>'duration_minutes')::bigint and state in ('pending','alternative_offered')) then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
  insert into core.lesson_requests(id,org_id,center_id,person_id,format,requested_start,duration_minutes,preferred_instructor_id,state,discipline_id,student_note)
   values(entity_id,org,center,(r->>'person_id')::uuid,'private',(r->>'requested_start')::timestamptz,(r->>'duration_minutes')::bigint,instructor,'pending',(r->>'discipline_id')::uuid,r->>'student_note');
 else
  select * into q from core.lesson_requests where org_id=org and center_id=center and id=(r->>'lesson_request_id')::uuid for update;
  if not found then perform private.fail('NOT_FOUND');end if;entity_id:=q.id;
  if q.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  if q.state not in ('pending','alternative_offered') or (q.expires_at is not null and q.expires_at<=clock_timestamp()) then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if op in ('lesson_request_withdraw_v1','lesson_request_reject_v1') then
   update core.lesson_requests set state=case when op='lesson_request_withdraw_v1' then 'withdrawn' else 'rejected' end,version=version+1 where org_id=org and id=q.id returning version into ver;
   update core.request_alternatives set state='superseded',version=version+1 where org_id=org and request_id=q.id and state in ('offered','accepted');
  elsif op='lesson_request_offer_alternative_v1' then
   if jsonb_array_length(r->'alternatives')=0 then perform private.fail('VALIDATION_FAILED');end if;
   update core.request_alternatives set state='superseded',version=version+1 where org_id=org and request_id=q.id and state in ('offered','accepted');
   for x in select * from jsonb_array_elements(r->'alternatives') loop
    starts:=(x#>>'{interval,starts_at}')::timestamptz;ends:=(x#>>'{interval,ends_at}')::timestamptz;instructor:=(x->>'instructor_id')::uuid;
    if starts<=clock_timestamp() or ends<=starts then perform private.fail('VALIDATION_FAILED');end if;
    perform private.p01_request_window(org,center,starts,r,actor);
    if instructor is not null then perform private.p01_request_instructor(org,center,instructor);end if;
    insert into core.request_alternatives(id,org_id,center_id,request_id,starts_at,ends_at,instructor_id,state)
     values(private.new_id(ids,i),org,center,q.id,starts,ends,instructor,'offered');i:=i+1;
   end loop;
   update core.lesson_requests set state='alternative_offered',version=version+1 where org_id=org and id=q.id returning version into ver;
  elsif op='lesson_request_accept_alternative_v1' then
   select * into a from core.request_alternatives where org_id=org and center_id=center and request_id=q.id and id=(r->>'alternative_id')::uuid for update;
   if not found then perform private.fail('NOT_FOUND');end if;
   if q.state<>'alternative_offered' or a.state<>'offered' or a.starts_at<=clock_timestamp() then perform private.fail('INVALID_STATE_TRANSITION');end if;
   perform private.p01_request_window(org,center,a.starts_at,r,actor);
   if a.instructor_id is not null then perform private.p01_request_instructor(org,center,a.instructor_id);end if;
   update core.request_alternatives set state='superseded',version=version+1 where org_id=org and request_id=q.id and state='accepted';
   update core.request_alternatives set state='accepted',selected_at=clock_timestamp(),version=version+1 where org_id=org and id=a.id;
   update core.lesson_requests set version=version+1 where org_id=org and id=q.id returning version into ver;
  elsif op='lesson_request_approve_v1' then
   starts:=q.requested_start;ends:=starts+make_interval(mins=>q.duration_minutes::int);instructor:=q.preferred_instructor_id;
   if q.state='alternative_offered' then
    select * into a from core.request_alternatives where org_id=org and request_id=q.id and state='accepted' and selected_at is not null;
    if not found then perform private.fail('INVALID_STATE_TRANSITION');end if;starts:=a.starts_at;ends:=a.ends_at;instructor:=a.instructor_id;
   end if;
   if starts<=clock_timestamp() then perform private.fail('INVALID_STATE_TRANSITION');end if;
   if ((r->>'session_id' is null)::int+(nullif(r->'session','null') is null)::int)<>1 then perform private.fail('VALIDATION_FAILED');end if;
   if r->>'session_id' is null then
    if r#>>'{session,format}'<>'private' or (r#>>'{session,discipline_id}')::uuid<>q.discipline_id or (r#>>'{session,interval,starts_at}')::timestamptz<>starts or (r#>>'{session,interval,ends_at}')::timestamptz<>ends then perform private.fail('VALIDATION_FAILED');end if;
    answer:=private.execute_operation('session_create_v1',(r->'session')||jsonb_build_object('client_api_version',1,'request_id',r->'request_id','org_id',org,'center_id',center,'operation_key',private.new_id(ids,61)),auth_id,auth_session,ids[65:mid],null);
    if answer->>'_internal_retry'='uuid_bank_exhausted' then raise exception using errcode='54000',message='UUID_BANK_EXHAUSTED';end if;
    if not coalesce((answer->>'ok')::bool,false) then perform private.fail(answer#>>'{error,code}');end if;
    chosen_session:=(answer#>>'{data,primary_id}')::uuid;
   else chosen_session:=(r->>'session_id')::uuid;end if;
   select * into s from core.sessions where org_id=org and center_id=center and id=chosen_session for update;
   if not found then perform private.fail('NOT_FOUND');end if;
   if s.format<>'private' or s.discipline_id<>q.discipline_id or s.starts_at<>starts or s.ends_at<>ends then perform private.fail('VALIDATION_FAILED');end if;
   if instructor is not null and not exists(select 1 from core.session_assignments where org_id=org and session_id=s.id and person_id=instructor and duty='instructor' and state='active') then perform private.fail('VALIDATION_FAILED');end if;
   -- Call the existing writer: plan, resource, capacity, window,
   -- participation, rights/negative-limit guards remain authoritative.
   answer:=private.execute_operation('reservation_create_v1',jsonb_build_object('client_api_version',1,'request_id',r->'request_id','org_id',org,'center_id',center,'operation_key',private.new_id(ids,62),'session_id',s.id,'person_id',q.person_id,'mode','flexible','booking_category',r->'booking_category'),auth_id,auth_session,ids[mid+1:cardinality(ids)],null);
   if answer->>'_internal_retry'='uuid_bank_exhausted' then raise exception using errcode='54000',message='UUID_BANK_EXHAUSTED';end if;
   if not coalesce((answer->>'ok')::bool,false) then perform private.fail(answer#>>'{error,code}');end if;
   chosen_reservation:=(answer#>>'{data,primary_id}')::uuid;
   perform private.p01_request_documents(org,chosen_reservation);
   update core.lesson_requests set state='approved',reservation_id=chosen_reservation,version=version+1 where org_id=org and id=q.id returning version into ver;
   related:=jsonb_build_array(jsonb_build_object('type','sessions','id',s.id),jsonb_build_object('type','reservations','id',chosen_reservation));
  end if;
 end if;
 return jsonb_build_object('operation_id',operation,'primary_id',entity_id,'version',ver,'replayed',false,'related',related);
end$function$;
