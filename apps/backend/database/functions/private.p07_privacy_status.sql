CREATE OR REPLACE FUNCTION private.p07_privacy_status(r jsonb, account uuid, aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare j private.p07_privacy_jobs;p core.privacy_requests;org uuid:=(r->>'org_id')::uuid;manifest jsonb;
begin
 select * into j from private.p07_privacy_jobs where id=(r->>'job_id')::uuid and org_id is not distinct from org;
 if j.id is null then return null;end if;
 if r->>'center_id' is not null then perform private.fail('NOT_FOUND');end if;
 select * into p from core.privacy_requests where id=j.request_id;
 if org is null then
  if p.requester_account_id is distinct from account then perform private.fail('NOT_FOUND');end if;
  perform private.p07_lifecycle_reauth(account,aux);
 elsif not exists(select 1 from core.organizations o join core.account_links l on l.org_id=o.id and l.person_id=o.owner_person_id where o.id=org and l.account_id=account and l.state='active' and l.verified_at is not null) then perform private.fail('NOT_FOUND');end if;
 if p.state='cancelled' then return jsonb_build_object('id',j.id,'state',j.state,'progress_count',0,'total_count',null,'result_reference',jsonb_build_object('type','privacy_requests','id',p.id),'safe_error_code',null);end if;
 select scopes into manifest from private.p07_privacy_manifests where request_id=p.id;
 return jsonb_build_object('id',j.id,'state',j.state,'progress_count',0,'total_count',null,'result_reference',jsonb_build_object('type','privacy_requests','id',p.id),'safe_error_code',case when p.state='partial' then 'RESULT_NOT_CONFIRMED' end,'privacy',jsonb_build_object('profile_erasure',manifest#>'{database,profile}','request_state',p.state,'completed_at',p.completed_at,'pending_scopes',coalesce((select jsonb_agg(k order by k) from jsonb_each(manifest) e(k,v) where v->>'state'='pending'),case when org is null then '["database","auth","storage","exports","backups"]'::jsonb else '["database","storage","exports","backups"]'::jsonb end)));
end$function$;
