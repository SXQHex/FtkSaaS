begin;
do $edit$
declare fn regprocedure:='private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure;
 src text:=pg_get_functiondef(fn);edit record;
begin
 for edit in select * from (values
  -- Five minutes absorbs a client clock that runs ahead, as in private.record_collection.
  ($old$  else
   insert into core.cash_movements(id,org_id,center_id,person_id,kind,amount_minor,currency,occurred_at,reason,operation_id)
   values(record_id,org,center,target,'refund'$old$,
   $new$  else
   if (r->>'occurred_at')::timestamptz>clock_timestamp()+interval '5 minutes' then perform private.fail('VALIDATION_FAILED');end if;
   insert into core.cash_movements(id,org_id,center_id,person_id,kind,amount_minor,currency,occurred_at,reason,operation_id)
   values(record_id,org,center,target,'refund'$new$),
  -- Serialization, deadlock and lock-timeout aborts leave no partial write; the same key can be retried.
  ($old$ if SQLSTATE<>'P0001' then state_name:='INTEGRITY_VIOLATION';end if;$old$,
   $new$ if SQLSTATE in ('40001','40P01','55P03') then state_name:='TEMPORARY_FAILURE';
 elsif SQLSTATE<>'P0001' then state_name:='INTEGRITY_VIOLATION';end if;$new$)
 ) x(prior,replacement) loop
  if array_length(string_to_array(src,edit.prior),1)<>2 then raise exception 'Unexpected source in %: %',fn,left(edit.prior,70);end if;
  src:=replace(src,edit.prior,edit.replacement);
 end loop;
 execute src;
end$edit$;
commit;
