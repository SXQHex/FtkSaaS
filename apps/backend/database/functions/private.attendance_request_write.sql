CREATE OR REPLACE FUNCTION private.attendance_request_write(r jsonb, org uuid, center uuid, person uuid, account uuid, request_id uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s core.sessions:=private.attendance_request_session(r,org,center,person);
 current_revision bigint; current_request private.attendance_correction_requests;
begin
 select q.* into s from core.sessions q where q.org_id=org and q.center_id=center and q.id=s.id for update;
 select max(c.revision) into current_revision from core.attendance_closures c where c.org_id=org and c.session_id=s.id;
 if s.attendance_state<>'closed' or current_revision is null then perform private.fail('INVALID_STATE_TRANSITION');end if;
 if r?'correction_request_id' then
  select a.* into current_request from private.attendance_correction_requests a where a.id=request_id and a.org_id=org and a.session_id=s.id for update;
  if current_request.version is distinct from (r->>'expected_version')::bigint or current_request.closure_revision<>current_revision
   then perform private.fail('VERSION_CONFLICT');end if;
  if current_request.state<>'pending' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  update private.attendance_correction_requests set state=r->>'decision',version=version+1,reviewed_at=statement_timestamp()
   where attendance_correction_requests.id=request_id returning version into current_request.version;
  return current_request.version;
 end if;
 if (r->>'closure_revision')::bigint is distinct from current_revision then perform private.fail('VERSION_CONFLICT');end if;
 insert into private.attendance_correction_requests(id,org_id,center_id,session_id,account_id,instructor_id,closure_revision,reason)
  values(request_id,org,center,s.id,account,person,current_revision,btrim(r->>'reason'))
 on conflict(org_id,session_id,instructor_id,closure_revision) do nothing;
 if not found then perform private.fail('OPEN_OPERATIONS_EXIST');end if;
 return 1;
end$function$;
