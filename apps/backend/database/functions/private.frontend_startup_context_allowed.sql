CREATE OR REPLACE FUNCTION private.frontend_startup_context_allowed(value jsonb, account uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare org uuid;center uuid;discipline uuid;person uuid;schema jsonb;
begin
 if value='null'::jsonb then return true;end if;
 select f->'schema' into schema from jsonb_array_elements(private.frontend_settings_fields()) f where f->>'scope'='user' and f->>'key'='startup_context';
 if not coalesce(private.frontend_setting_valid(value,schema),false) then return false;end if;
 org:=(value->>'org_id')::uuid;center:=(value->>'center_id')::uuid;discipline:=(value->>'discipline_id')::uuid;
 person:=private.person_for(org,account);
 if person is null or not exists(select 1 from core.people p where p.org_id=org and p.id=person and p.state='active')
  or not exists(select 1 from core.organizations o where o.id=org and o.state='active') or private.access_mode(org)='closed' then return false;end if;
 if center is null then return discipline is null;end if;
 if not private.center_accessible(org,center) or not (private.is_org_reader(org,person) or private.is_manager(org,person,center)
  or exists(select 1 from private.person_center_relationships c where c.org_id=org and c.center_id=center and c.person_id=person and c.state='active')) then return false;end if;
 if discipline is null then return true;end if;
 return exists(select 1 from core.disciplines d join core.center_disciplines c on c.org_id=d.org_id and c.discipline_id=d.id
  where d.org_id=org and d.id=discipline and d.state='active' and c.center_id=center and c.state='active');
end$function$;
