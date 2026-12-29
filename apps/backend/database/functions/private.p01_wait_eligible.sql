CREATE OR REPLACE FUNCTION private.p01_wait_eligible(org uuid, s core.sessions, pid uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if s.class_id is not null and not coalesce((select waitlist_enabled from core.classes where org_id=org and id=s.class_id),false) then return false;end if;
 if not exists(select 1 from core.people where org_id=org and id=pid and state='active') or not exists(select 1 from private.person_center_relationships where org_id=org and center_id=s.center_id and private.p07_same_person(org,person_id,pid) and kind='student' and state='active') then return false;end if;
 if exists(select 1 from core.reservations where org_id=org and session_id=s.id and private.p07_same_person(org,person_id,pid) and state='active') or exists(select 1 from core.session_assignments where org_id=org and session_id=s.id and private.p07_same_person(org,person_id,pid) and duty='assistant' and state='active') then return false;end if;
 if s.class_id is not null and not (select external_open from core.classes where org_id=org and id=s.class_id) and not exists(select 1 from core.sales x where x.org_id=org and private.p07_same_person(org,x.person_id,pid) and private.lesson_scope_matches(org,s.id,x.product_version_id)) then return false;end if;
 return true;
end$function$;
