CREATE OR REPLACE FUNCTION private.public_form_binding_validate(r jsonb, patch jsonb, actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare org uuid:=(r->>'org_id')::uuid;center uuid:=case when r->>'scope'='center' then (r->>'center_id')::uuid else null end;
 binding jsonb:=patch->'public_application_form';other jsonb;
begin
 if not patch?'public_application_form' or binding='null'::jsonb then return;end if;
 perform private.p05_configuration(org,center,actor,case when center is null then '{"kind":"organization"}'::jsonb else jsonb_build_object('kind','center','center_id',center) end);
 if private.public_form_source(binding,org,center) is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 -- One form is one consent source; another page cannot silently redefine it.
 if exists(select 1 from private.setting_entries e join private.frontend_settings s using(scope_key)
  where e.field='public_application_form' and e.entry_key=binding->>'form_id' and s.scope_key<>case when center is null then 'organization:'||org else 'center:'||org||':'||center end
  and s.values#>'{public_application_form,consents}' is distinct from binding->'consents') then perform private.fail('INVALID_STATE_TRANSITION');end if;
end$function$;
