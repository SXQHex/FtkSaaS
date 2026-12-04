-- Apply the participant notification choice saved with the session-change preview.
begin;
do $patch$
declare
 body text:=pg_get_functiondef('private.execute_schedule_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,uuid,uuid,uuid)'::regprocedure);
 notice_call text:=$old$   idx:=private.session_change_participant_notices(org,center,person,operation_id,before_rows,p_ids,idx);$old$;
begin
 if array_length(string_to_array(body,notice_call),1)<>2 then
  raise exception 'Session change participant notice anchor drift';
 end if;
 execute replace(body,notice_call,$new$   if (preview_data.payload#>'{request,notify_members}') is distinct from 'false'::jsonb then
    idx:=private.session_change_participant_notices(org,center,person,operation_id,before_rows,p_ids,idx);
   end if;$new$);
end
$patch$;
commit;
