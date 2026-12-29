CREATE OR REPLACE FUNCTION private.document_management_requirements(p_org uuid, p_center uuid, p_actor uuid, p_account uuid, p_target uuid, ctx jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare r jsonb:=jsonb_build_object('person_id',p_target,'context',ctx);facts jsonb;
begin
 facts:=private.checked_document_context(p_org,p_center,p_actor,p_target,r);
 return private.p05_requirements(p_org,p_target,ctx,facts);
exception when sqlstate 'P0001' then
 if sqlerrm in ('NOT_FOUND','FORBIDDEN','PLAN_FEATURE_UNAVAILABLE','PLAN_LIMIT_REACHED') then return '[]'::jsonb;end if;raise;
end$function$;
