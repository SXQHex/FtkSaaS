begin;
-- Three attempts ended about 90 seconds after the first one, so a short provider outage lost the message.
-- Ten attempts with the same doubling wait spread over about four hours, inside the 23 hour idempotency limit.
do $edit$
declare fn regprocedure;src text;item record;
begin
 for item in select * from (values
  ('private.invitation_worker(jsonb,jsonb)','q.attempts>=3','q.attempts>=10'),
  ('private.invitation_worker(jsonb,jsonb)','and attempts<3 then','and attempts<10 then'),
  ('private.transactional_email_worker(jsonb,jsonb)','j.attempts>=3','j.attempts>=10'),
  ('private.transactional_email_worker(jsonb,jsonb)','and attempts<3 and','and attempts<10 and'),
  -- Clocks run slightly fast. These commands now allow the same five minutes as a new collection.
  ('private.p03_finance(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)',
   $old$(req#>>'{correction,occurred_at}')::timestamptz>clock_timestamp()$old$,
   $new$(req#>>'{correction,occurred_at}')::timestamptz>clock_timestamp()+interval '5 minutes'$new$),
  ('private.p03_finance(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)',
   $old$or (req->>'occurred_at')::timestamptz>clock_timestamp()$old$,
   $new$or (req->>'occurred_at')::timestamptz>clock_timestamp()+interval '5 minutes'$new$),
  ('private.p03_finance(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)',
   $old$(coalesce(r->>'occurred_at',r#>>'{correction,occurred_at}'))::timestamptz>clock_timestamp()$old$,
   $new$(coalesce(r->>'occurred_at',r#>>'{correction,occurred_at}'))::timestamptz>clock_timestamp()+interval '5 minutes'$new$),
  ('private.settlement_validate(uuid,uuid,uuid,text,jsonb)',
   $old$(proposal->>'occurred_at')::timestamptz>clock_timestamp()$old$,
   $new$(proposal->>'occurred_at')::timestamptz>clock_timestamp()+interval '5 minutes'$new$)
 ) x(target,prior,next) loop
  fn:=item.target;src:=pg_get_functiondef(fn);
  if array_length(string_to_array(src,item.prior),1)<>2 then raise exception 'Unexpected source in %',fn;end if;
  execute replace(src,item.prior,item.next);
 end loop;
end$edit$;
commit;
