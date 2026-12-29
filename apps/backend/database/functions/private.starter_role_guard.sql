CREATE OR REPLACE FUNCTION private.starter_role_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
begin
 perform 1 from core.organizations where id=new.org_id for update;
 if tg_op='UPDATE' and old.role='instructor' and old.account_link_id is null and new.person_id<>old.person_id
 and to_jsonb(new)-'person_id'-'version'=to_jsonb(old)-'person_id'-'version'
 and private.p07_person_root(new.org_id,old.person_id)=new.person_id then return new;end if;
 if private.current_plan_name(new.org_id)='starter' and new.state='active' and new.role in ('instructor','staff','assistant') then
  if new.role<>'instructor' then
   -- Canonical merge may move an already active legacy role after its verified link.
   -- This does not activate a role, change its scope, or grant a Starter staff licence.
   if tg_op='UPDATE' then
    if old.state='active' and to_jsonb(new)-'person_id'-'version'=to_jsonb(old)-'person_id'-'version' and exists(select 1 from core.account_links l where l.id=new.account_link_id and l.org_id=new.org_id and l.person_id=new.person_id and l.state='active' and l.verified_at is not null) then return new;end if;
   end if;
   perform private.fail('PLAN_FEATURE_UNAVAILABLE');
  end if;
  perform private.starter_claim_instructor(new.org_id,new.scope_center_id,new.person_id);
  perform private.assert_starter_instructor_slot(new.org_id,new.person_id);
 end if;
 return new;
end$function$;
