CREATE OR REPLACE FUNCTION private.p07_merge_conflicts(org uuid, source uuid, target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare ids uuid[]:=private.p07_person_members(org,source)||private.p07_person_members(org,target);blocks jsonb:='[]';ref record;bad boolean;
begin
 if (select count(*) from core.account_links l where l.org_id=org and l.person_id=any(ids) and l.state='active')>1 then blocks:=blocks||jsonb_build_array(jsonb_build_object('code','ACCOUNT_LINK_CONFLICT','retryable',false));end if;
 -- Conflicting live bookings must be resolved explicitly by their own commands.
 for ref in select * from (values('session_assignments','session_id','active'),('reservations','session_id','active'),('event_registrations','event_id','active'),('waitlist_entries','session_id','waiting'),('seat_offers','session_id','active')) v(tab,key,state) loop
  execute format('select exists(select 1 from core.%I where org_id=$1 and person_id=any($2) and state=$3 group by %I having count(*)>1)',ref.tab,ref.key) into bad using org,ids,ref.state;
  if bad then blocks:=blocks||jsonb_build_array(jsonb_build_object('code','RESERVATION_EXISTS','retryable',false));exit;end if;
 end loop;
 if exists(select 1 from core.resource_bookings a join core.resource_bookings b on b.org_id=a.org_id and b.id>a.id and b.resource_kind='person' and b.state='active' and b.resource_id<>a.resource_id and b.resource_id=any(ids) and tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(a.starts_at,a.ends_at,'[)') where a.org_id=org and a.resource_kind='person' and a.resource_id=any(ids) and a.state='active') then blocks:=blocks||jsonb_build_array(jsonb_build_object('code','RESOURCE_CONFLICT','retryable',false));end if;
 if exists(select 1 from (select * from core.availability_rules where state='active') a join (select * from core.availability_rules where state='active') b on b.org_id=a.org_id and b.center_id=a.center_id and b.resource_kind='person' and b.resource_id<>a.resource_id and b.resource_id=any(ids) where a.org_id=org and a.resource_kind='person' and a.resource_id=any(ids)) then blocks:=blocks||jsonb_build_array(jsonb_build_object('code','VALIDATION_FAILED','retryable',false));end if;
 if exists(select 1 from core.negative_limit_overrides p where p.org_id=org and p.person_id in (source,target) group by p.center_id,p.discipline_id having count(distinct p.limit_count)>1) then blocks:=blocks||jsonb_build_array(jsonb_build_object('code','VALIDATION_FAILED','retryable',false));end if;
 if exists(select 1 from core.permission_overrides p where p.org_id=org and p.person_id=any(ids) group by p.center_id,p.permission having count(distinct p.enabled)>1) or exists(select 1 from private.settlement_grants p where p.org_id=org and p.person_id=any(ids) group by p.center_id having count(distinct p.granted)>1) then blocks:=blocks||jsonb_build_array(jsonb_build_object('code','VALIDATION_FAILED','retryable',false));end if;
 return blocks;
end$function$;
