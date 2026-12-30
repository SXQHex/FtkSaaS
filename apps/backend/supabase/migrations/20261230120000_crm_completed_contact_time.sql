begin;
-- Editing a completed contact moved its completion time, and the lead's last contact, to the moment of the edit.
do $edit$
declare fn regprocedure;src text;item record;
begin
 for item in select * from (values
  ('private.p04_command(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[])',
   $old$note=r->>'note',completed_at=case when r->>'kind' in ('contact','outcome') then clock_timestamp() end$old$,
   $new$note=r->>'note',completed_at=case when r->>'kind' in ('contact','outcome') then coalesce(completed_at,clock_timestamp()) end$new$),
  ('private.p04_command(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[])',
   $old$if r->>'kind' in ('contact','outcome') then update core.leads$old$,
   $new$if r->>'kind' in ('contact','outcome') and a.completed_at is null then update core.leads$new$),
  ('private.p05_person_activity(jsonb,uuid,uuid,uuid,uuid,uuid[])',
   $old$note=r->>'note',completed_at=case when r->>'kind' in ('contact','outcome') then clock_timestamp() end$old$,
   $new$note=r->>'note',completed_at=case when r->>'kind' in ('contact','outcome') then coalesce(completed_at,clock_timestamp()) end$new$)
 ) x(target,prior,next) loop
  fn:=item.target;src:=pg_get_functiondef(fn);
  if array_length(string_to_array(src,item.prior),1)<>2 then raise exception 'Unexpected source in %',fn;end if;
  execute replace(src,item.prior,item.next);
 end loop;
end$edit$;
commit;
