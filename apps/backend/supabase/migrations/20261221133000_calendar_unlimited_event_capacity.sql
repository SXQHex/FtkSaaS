begin;

-- Events with no room may have unlimited capacity (nominal/maximum both null).
-- The calendar must answer with the published EventCapacity shape, never a
-- {"nominal":null,"maximum":null} object that the response contract rejects.
do $calendar$
declare
 source text:=pg_get_functiondef('private.schedule_page(text,jsonb,uuid,uuid,uuid)'::regprocedure);
 prior text:=$prior$else jsonb_build_object('nominal',c.nominal,'maximum',c.maximum) end$prior$;
begin
 if cardinality(string_to_array(source,prior))<>2 then
  raise exception 'Unexpected schedule_page event capacity projection';
 end if;
 execute replace(source,prior,$updated$when c.nominal is null then jsonb_build_object('kind','unlimited')
   else jsonb_build_object('nominal',c.nominal,'maximum',c.maximum) end$updated$);
end
$calendar$;

commit;
