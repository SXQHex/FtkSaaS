begin;
-- XREQ-098: a record whose subject has no known name says nothing in its place.
-- The title is left out, not returned as a table code; the optional field keeps
-- its published type, so a reader of the current contract needs no change.
do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 a:='coalesce(label.title,label.person_display,a.subject_table) subject_title';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 title anchor';end if;
 b:=replace(b,a,'coalesce(label.title,label.person_display) subject_title');
 a:='jsonb_agg(to_jsonb(x.item)||jsonb_build_object(''subject_context''';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'XREQ-098 item anchor';end if;
 execute replace(b,a,'jsonb_agg(to_jsonb(x.item)-case when to_jsonb(x.item)->>''subject_title'' is null then ''subject_title'' else '''' end||jsonb_build_object(''subject_context''');
end
$patch$;
commit;
