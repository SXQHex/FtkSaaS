begin;

-- Only the version identifiers are indexed. Ordered purchase and signing evidence
-- remains in its original row and follows the existing hold and erasure lifecycle.
alter table private.purchase_documents add constraint purchase_requirements_array
 check (jsonb_typeof(requirements) = 'array');
create index purchase_required_versions on private.purchase_documents using gin
 (jsonb_path_query_array(requirements,'$[*].version_id')) where requirements <> '[]'::jsonb;

do $migration$
declare
 source text:=pg_get_functiondef('private.organization_signed_document_archive_source'::regproc);
 prior text;
begin
 prior:=$prior$exists(select 1 from private.purchase_documents p cross join lateral jsonb_array_elements(p.requirements) x
   where p.org_id=target_org and x->>'version_id'=any(array(select v::text from unnest(version_ids) v)))$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_signed_document_archive_source definition';
 end if;
 source:=replace(source,prior,$updated$exists(select 1 from private.purchase_documents p
   where p.org_id=target_org and p.requirements <> '[]'::jsonb
    and jsonb_path_query_array(p.requirements,'$[*].version_id') ?| version_ids::text[])$updated$);
 execute source;
end $migration$;

commit;
