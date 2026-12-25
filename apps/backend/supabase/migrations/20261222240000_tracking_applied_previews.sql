-- XREQ-098: an applied preview and the operation that applied it are one piece of
-- completed work. The card counts and lists the operation; the preview counts
-- only when its operation is not among the reader's rows.
begin;
do $patch$
declare b text;x text[];
begin
 b:=pg_get_functiondef('private.tracking_directory(jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[])'::regprocedure);
 foreach x slice 1 in array array[
  ['z.kind=''preview'' and z.native_state=''applied'' then ''completed'' end]','z.kind=''preview'' and z.native_state=''applied'' and not z.joined then ''completed'' end]'],
  ['else ''{}''::jsonb end extra from entries e) z','else ''{}''::jsonb end extra,
    e.kind=''preview'' and e.id in (select p.id from previews p join entries o on o.kind=''operation'' and o.id=(p.record->>''applied_operation_id'')::uuid) joined from entries e) z']
 ] loop
  if cardinality(string_to_array(b,x[1]))<>2 then raise exception 'XREQ-098 applied preview anchor %',x[1];end if;
  b:=replace(b,x[1],x[2]);
 end loop;
 execute b;
end
$patch$;
commit;
