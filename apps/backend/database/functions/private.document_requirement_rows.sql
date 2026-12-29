CREATE OR REPLACE FUNCTION private.document_requirement_rows(p_org uuid, p_center uuid, p_actor uuid, p_account uuid)
 RETURNS SETOF private.document_directory_fact
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select encode(extensions.digest(c.person_id::text||c.row_key||q.n::text,'sha256'),'hex'),'requirement'::text,
  c.person_id,p.display_name,c.context,(q.x->>'id')::uuid,(q.x->>'version_id')::uuid,(q.x->>'accepted')::bool,
  case when (q.x->>'accepted')::bool then 'valid' when a.id is not null then 'outdated' else 'missing' end,
  a.id,a.document_version_id,a.accepted_at,a.document_version_id=(q.x->>'version_id')::uuid
 from (
  select x.* from private.document_active_contexts(p_org,p_center,null) x where x.context?'purchase_preview_id'
   or x.context->>'gate'=any(array(select r.operation from core.document_requirements r where r.org_id=p_org))
 ) c join core.people p on p.org_id=p_org and p.id=c.person_id and p.state='active'
 cross join lateral jsonb_array_elements(private.document_management_requirements(p_org,p_center,p_actor,p_account,c.person_id,c.context)) with ordinality q(x,n)
 left join lateral (
  select a.* from core.document_acceptances a join core.document_versions v on v.org_id=a.org_id and v.id=a.document_version_id
  left join private.digital_document_acceptances d on d.org_id=a.org_id and d.acceptance_id=a.id
  where a.org_id=p_org and private.p07_same_person(p_org,a.person_id,c.person_id) and v.document_id=(q.x->>'id')::uuid and a.context->>'gate'=c.context->>'gate'
   and (not (c.context?'purchase_preview_id' and exists(select 1 from core.document_versions rv join private.digital_document_contents dc on dc.org_id=rv.org_id and dc.file_id=rv.file_id where rv.org_id=p_org and rv.id=(q.x->>'version_id')::uuid)) or a.context=c.context and a.document_version_id=(q.x->>'version_id')::uuid)
   and (not (q.x->>'accepted')::bool or d.rendered_document_id is null or private.rendered_document_valid(d.rendered_document_id))
  order by (a.document_version_id=(q.x->>'version_id')::uuid) desc,a.accepted_at desc,a.id desc limit 1
 ) a on true
 order by c.created_at,c.row_key,c.person_id,q.n
$function$;
