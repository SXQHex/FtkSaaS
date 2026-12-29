CREATE OR REPLACE FUNCTION private.audit_attempt_record(p_operation text, r jsonb, p_org uuid, p_center uuid, p_account uuid, p_person uuid, p_session uuid, p_code text, p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare target record;source jsonb;source_op text;started timestamptz;agent text;
begin
 if p_org is null or p_person is null or p_account is null or p_id is null or not (r ? 'operation_key')
  or p_code is null or p_code !~ '^[A-Z][A-Z0-9_]{0,63}$'
  or p_code in ('TEMPORARY_FAILURE','OPERATION_IN_PROGRESS','AUTH_REQUIRED','SESSION_REVOKED','CLIENT_UPDATE_REQUIRED')
  or not exists(select 1 from private.runtime_operations o where o.name=p_operation)
  or not exists(select 1 from core.people p where p.org_id=p_org and p.id=p_person)
 then return;end if;
 if p_center is not null and not exists(select 1 from core.centers c where c.org_id=p_org and c.id=p_center) then p_center:=null;end if;
 if jsonb_typeof(r->'preview')='object' and r#>>'{preview,id}' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  select c.request,c.operation into source,source_op from private.p06_previews c where c.org_id=p_org and c.account_id=p_account and c.preview_id=(r#>>'{preview,id}')::uuid;
 end if;
 select * into target from private.audit_attempt_subject(p_operation,r);
 if target.subject_id is null and source is not null then select * into target from private.audit_attempt_subject(source_op,source);end if;
 select s.created_at,left(regexp_replace(to_jsonb(s)->>'user_agent','[[:cntrl:]]',' ','g'),400) into started,agent
 from auth.sessions s join core.accounts c on c.auth_user_id=s.user_id where s.id=p_session and c.id=p_account;
 insert into private.audit_attempts(id,org_id,center_id,actor_account_id,actor_person_id,action,subject_table,subject_id,error_code,session_id,session_started_at,device,request_fields)
 values(p_id,p_org,p_center,p_account,p_person,p_operation,target.subject_table,target.subject_id,p_code,
  case when started is not null then p_session end,started,nullif(btrim(agent),''),coalesce(private.audit_attempt_request_fields(r),private.audit_attempt_request_fields(source)))
 on conflict(id) do nothing;
 -- Every recorded attempt also sweeps a bounded batch of expired rows.
 perform private.audit_attempts_prune();
end$function$;
