CREATE OR REPLACE FUNCTION private.ops_identity(lane text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 if lane not in ('p01','p05','p06','p07','p07_privacy') or session_user::text is distinct from 'ftk_ops_'||lane or not pg_has_role(session_user,'ftk_'||lane||'_worker','member') then raise exception using errcode='P0001',message='FORBIDDEN';end if;
end$function$;
