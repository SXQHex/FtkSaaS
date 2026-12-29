CREATE OR REPLACE FUNCTION private.p05_assert_documents(org uuid, center uuid, target uuid, ctx jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 -- An absent requirement must not add new person/center lifecycle checks to
 -- unrelated historical fixtures or to an organization without documents.
 if not exists(select 1 from core.documents d join lateral(select v.id from core.document_versions v where v.org_id=d.org_id and v.document_id=d.id and v.effective_at<=clock_timestamp() order by v.effective_at desc,v.created_at desc,v.id desc limit 1) v on true
 join core.document_requirements r on r.org_id=d.org_id and r.document_version_id=v.id where d.org_id=org and d.state='active' and r.operation=ctx->>'gate' and (d.scope_center_id is null or d.scope_center_id=center) and (coalesce(jsonb_array_length(r.scope->'center_ids'),0)=0 or r.scope->'center_ids' ? center::text)) then return;end if;
 if exists(select 1 from jsonb_array_elements(private.p05_requirements(org,target,ctx,private.p05_context(org,center,target,ctx))) x where not (x->>'accepted')::boolean and not (ctx->>'gate'='attendance' and exists(select 1 from private.p05_document_protections p where p.org_id=org and p.document_version_id=(x->>'version_id')::uuid and p.person_id=target and p.subject_type=ctx#>>'{subject,type}' and p.subject_id=(ctx#>>'{subject,id}')::uuid)
  or ctx->>'gate'='attendance' and exists(select 1 from core.document_versions d where d.org_id=org and d.id=(x->>'version_id')::uuid and (
   ctx#>>'{subject,type}'='reservations' and exists(select 1 from core.reservations v join core.sessions s on s.org_id=org and s.id=v.session_id
    where v.org_id=org and v.id=(ctx#>>'{subject,id}')::uuid and v.person_id=target and v.created_at<d.effective_at and s.ends_at<=d.effective_at)
   or ctx#>>'{subject,type}'='event_registrations' and exists(select 1 from core.event_registrations v join core.events e on e.org_id=org and e.id=v.event_id
    where v.org_id=org and v.id=(ctx#>>'{subject,id}')::uuid and v.person_id=target and v.created_at<d.effective_at and e.ends_at<=d.effective_at))))) then perform private.fail('DOCUMENT_REQUIRED');end if;
end$function$;
