begin;
-- User decision 25 December 2026: a gated tick with nothing due ends inside its
-- start transaction. It still counts the skipped tick, writes the idle health
-- result and runs the bounded Cron history walk, but no longer commits the empty
-- claim, execute, advance, finish and unlock steps one by one.
do $patch$
declare body text:=pg_get_functiondef('private.ops_tick_step(text,text,jsonb)'::regprocedure);
 old_idle text:=$a$   ctx:=ctx||jsonb_build_object('org',null,'has_scope',false);
  end if;$a$;
 new_idle text:=$a$   -- Nothing is due: the tick ends here, in the start transaction.
   perform private.ops_due_tick(lane,false,0);
   perform private.ops_finish(lane,'idle',null,0,0,0);
   perform pg_catalog.pg_advisory_unlock(lock_id);
   return null;
  end if;$a$;
begin
 if array_length(string_to_array(body,old_idle),1)<>2 then raise exception 'Ops idle tick anchor drift';end if;
 execute replace(body,old_idle,new_idle);
end$patch$;
revoke all on function private.ops_tick_step(text,text,jsonb) from public,anon,authenticated,service_role;
commit;
