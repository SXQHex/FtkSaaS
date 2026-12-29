CREATE OR REPLACE FUNCTION private.p05_publication_check(r jsonb, org uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare affected jsonb:=private.p05_publication_affected(r,org);p core.previews;data private.preview_payloads;ack jsonb;expected jsonb;
begin
 if r->'impact_approval' is null then if jsonb_array_length(affected)>0 then perform private.fail('PREVIEW_STALE');end if;return affected;end if;
 select * into p from core.previews where org_id=org and id=(r#>>'{impact_approval,preview,id}')::uuid for update;
 select * into data from private.preview_payloads where preview_id=p.id;
 if p.id is null or p.actor_account_id<>account or p.operation<>'document_version_publish_v1' or p.state<>'current' or data.expires_at<=clock_timestamp() or data.token_hash is distinct from encode(extensions.digest(r#>>'{impact_approval,preview,token}','sha256'),'hex')
 or private.p05_publication_dependencies(r,org,actor,account,affected) is distinct from p.dependencies then perform private.fail('PREVIEW_STALE');end if;
 if data.payload?'counts' and data.payload->'counts' is distinct from private.publication_counts(r,org,actor,account,affected) then perform private.fail('PREVIEW_STALE');end if;
 select coalesce(jsonb_agg(x->'subject' order by x#>>'{subject,type}',x#>>'{subject,id}'),'[]'::jsonb) into expected from jsonb_array_elements(affected) x;
 select coalesce(jsonb_agg(x order by x->>'type',x->>'id'),'[]'::jsonb) into ack from jsonb_array_elements(r#>'{impact_approval,accepted_subjects}') x;
 if ack is distinct from expected then perform private.fail('VALIDATION_FAILED');end if;
 update core.previews set state='applied',version=version+1 where id=p.id;return affected;
end$function$;
