CREATE OR REPLACE FUNCTION private.digital_agreement_execute(op text, r jsonb, org uuid, center uuid, person uuid, account uuid, operation uuid, ids uuid[], session uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare a core.instructor_agreements;e private.digital_agreement_acceptances;facts jsonb;h text;result jsonb;t private.content_templates;s private.rendered_documents;body jsonb;link uuid;
begin
 perform private.digital_agreement_access(op,r,org,center,person);
 select * into a from core.instructor_agreements where org_id=org and id=(r->>'agreement_id')::uuid;
 facts:=private.digital_agreement_view(a);h:=encode(extensions.digest(convert_to(facts::text,'UTF8'),'sha256'),'hex');
 if op='instructor_agreement_accept_v1' then
  if r?'expected_version' and a.version is distinct from (r->>'expected_version')::bigint or r?'source_content_hash' and h is distinct from r->>'source_content_hash' then perform private.fail('VERSION_CONFLICT');end if;
  if r?'displayed_content' or r?'displayed_content_hash' or not r?'rendered_document_id' then perform private.fail('VALIDATION_FAILED');end if;
  select * into s from private.rendered_documents where org_id=org and id=(r->>'rendered_document_id')::uuid and agreement_id=a.id and center_id=center and source_content_hash=h;
  if s.id is null or not private.rendered_document_valid(s.id) then perform private.fail('NOT_FOUND');end if;
  select l.id into link from core.account_links l where l.org_id=org and l.account_id=account and l.person_id=person and l.state='active' and l.verified_at is not null;
  if link is null then perform private.fail('ACCOUNT_LINK_REQUIRED');end if;
  insert into private.digital_agreement_acceptances(id,org_id,agreement_id,person_id,account_id,operation_id,rendered_document_id,center_id,account_link_id,auth_session_id)
   values(private.new_id(ids,2),org,a.id,person,account,operation,s.id,center,link,session) on conflict(org_id,agreement_id,account_id) do nothing;
  select * into e from private.digital_agreement_acceptances where org_id=org and agreement_id=a.id and account_id=account;
  if e.rendered_document_id is distinct from s.id then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
  result:=jsonb_build_object('operation_id',operation,'primary_id',a.id,'version',a.version,'replayed',false,'related',jsonb_build_array(jsonb_build_object('type','instructor_agreements','id',a.id)));
 else
  select * into e from private.digital_agreement_acceptances where org_id=org and agreement_id=a.id and private.p07_same_person(org,person_id,a.person_id) order by accepted_at,id limit 1;
  -- An existing presentation remains pinned even after another translation publishes.
  select * into s from private.rendered_documents where org_id=org and agreement_id=a.id and source_content_hash=h order by created_at,id limit 1;
  if s.id is null then
   t:=private.content_pick('center:'||org||':'||center,'instructor.agreement','document',private.content_languages(org,private.p07_person_root(org,a.person_id),'document'),a.id::text);
   if t.id is not null then
    body:=private.content_render(t,jsonb_build_object('facts',facts::text));
    insert into private.rendered_documents(id,org_id,center_id,template_id,agreement_id,content,language,source_version,content_hash,source_content_hash)
     values(private.new_id(ids,12),org,center,t.id,a.id,body,t.language,a.id::text,private.digital_document_hash(body),h) returning * into s;
   end if;
  end if;
  result:=jsonb_build_object('agreement',facts,'source_content_hash',h,'acceptance',private.agreement_acceptance_view(e),'rendered_document',case when s.id is not null then private.rendered_document_view(s) end,'document_error',case when s.id is null then 'POLICY_NOT_CONFIGURED' end);
 end if;
 return jsonb_build_object('data',result,'primary_id',a.id,'subject','instructor_agreements','version',a.version);
end$function$;
