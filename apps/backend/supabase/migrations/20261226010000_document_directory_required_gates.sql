begin;

-- The document directory resolved access, context and requirements for every active sale, reservation,
-- request, registration and waitlist entry of the center, even when no document of the organization is
-- required at that gate. Those contexts always produced no row. Skip them before the per-context work.
-- A purchase preview keeps the requirements it was issued with, so it is still resolved at any gate.
do $migration$
declare
 definition text := pg_get_functiondef('private.document_requirement_rows(uuid,uuid,uuid,uuid)'::regprocedure);
 anchor text := 'from private.document_active_contexts(p_org,p_center,null) c join';
begin
 if cardinality(string_to_array(definition,anchor)) <> 2 then raise exception 'Unexpected document requirement contexts'; end if;
 execute replace(definition,anchor,$sql$from (
  select x.* from private.document_active_contexts(p_org,p_center,null) x where x.context?'purchase_preview_id'
   or x.context->>'gate'=any(array(select r.operation from core.document_requirements r where r.org_id=p_org))
 ) c join$sql$);
end$migration$;

commit;
