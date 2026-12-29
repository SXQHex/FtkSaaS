CREATE OR REPLACE FUNCTION private.public_form_consent_evidence(p_org uuid, form uuid, proof jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s private.frontend_settings;source jsonb;entry jsonb;actual jsonb;evidence jsonb:='[]';
begin
 select f.* into s from private.setting_entries e join private.frontend_settings f using(scope_key)
 where e.field='public_application_form' and e.entry_key=form::text and f.scope_org_id=p_org
 and (f.scope_key='organization:'||p_org or (f.scope='center' and f.scope_key like 'center:'||p_org||':%')) order by f.scope_key limit 1;
 if not found then return '{}'::jsonb;end if;
 source:=private.public_form_source(s.values->'public_application_form',p_org,(select center_id from private.crm_intake_forms where id=form and org_id=p_org));
 if source is null then perform private.fail('SERVICE_UNAVAILABLE');end if;
 if exists(select 1 from jsonb_array_elements(proof) x where not exists(select 1 from jsonb_array_elements(source->'consents') y where y->>'purpose'=x->>'purpose' and y->>'version'=x->>'version')) then perform private.fail('VALIDATION_FAILED');end if;
 for entry in select * from jsonb_array_elements(source->'consents') loop
  select x into actual from jsonb_array_elements(proof) x where x->>'purpose'=entry->>'purpose' and x->>'version'=entry->>'version';
  if (entry->>'required')::bool and (actual is null or actual->>'accepted'<>'true') then perform private.fail('VALIDATION_FAILED');end if;
  if actual is not null then evidence:=evidence||jsonb_build_array(entry-'content'-'required');end if;
 end loop;
 return jsonb_build_object('public_consents',evidence);
end$function$;
