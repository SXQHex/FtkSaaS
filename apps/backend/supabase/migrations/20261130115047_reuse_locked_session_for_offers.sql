begin;

do $migration$
declare
 worker text:=pg_get_functiondef('private.p01_worker_execute(text,jsonb,uuid[])'::regprocedure);
 anchor text:='    if not private.p01_wait_eligible(org,s,w.person_id) or not private.capacity_can_hold(org,s.id,w.booking_category) then continue;end if;';
begin
 if cardinality(string_to_array(worker,anchor))<>2 then raise exception 'Unexpected offer candidate selection'; end if;
 -- The worker holds this session and has checked its job lease after the wait.
 -- Capacity is recalculated after each offer so the next category sees the new hold.
 execute replace(worker,anchor,$sql$    if not private.p01_wait_eligible(org,s,w.person_id) then continue; end if;
    begin
     perform private.capacity_check_locked_session(s,w.booking_category,false);
    exception when sqlstate 'P0001' then
     if sqlerrm in ('CAPACITY_FULL','VALIDATION_FAILED','POLICY_NOT_CONFIGURED') then continue; end if;
     raise;
    end;$sql$);
end$migration$;

drop function private.capacity_can_hold(uuid,uuid,text);

commit;
