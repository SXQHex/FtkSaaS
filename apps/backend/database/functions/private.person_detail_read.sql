CREATE OR REPLACE FUNCTION private.person_detail_read(r jsonb, org uuid, center uuid, person uuid, center_manager boolean, organization_reader boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
 target uuid:=(r->>'person_id')::uuid;
 contacts_visible boolean;
 result jsonb;
begin
 if not exists(select 1 from core.people p where p.org_id=org and p.id=target) then
  perform private.fail('NOT_FOUND');
 end if;

 contacts_visible:=organization_reader or case when center_manager and target<>person then
  private.person_operational_scope_matches(org,center,target,true) or private.p07_same_person(org,target,person)
 else
  private.p07_same_person(org,target,person) or private.person_operational_access(org,person,center,target)
 end;
 if not contacts_visible and not private.person_assigned_access(org,person,center,target) then
  perform private.fail('NOT_FOUND');
 end if;

 result:=private.person_projection(org,target,center,contacts_visible,true);
 if coalesce((r->>'include_member_summary')::boolean,false) then
  if center is null then perform private.fail('VALIDATION_FAILED');end if;
  result:=result||jsonb_build_object('member_summary',
   case when r->'include_profile_details'='true'::jsonb then
    private.member_profile_summary(org,center,person,target,private.member_page_summary(org,center,person,target))
   else private.member_page_summary(org,center,person,target) end);
 end if;
 if coalesce((r->>'include_membership_date')::boolean,false) then
  if center is null then perform private.fail('VALIDATION_FAILED');end if;
  result:=result||jsonb_build_object('membership_started_at',(
   select min(c.started_at) from core.center_relationships c
   where c.org_id=org and c.center_id=center and c.kind='student'
    and c.person_id=any(private.p07_person_members(org,target))
  ));
 end if;
 if r?'profile_payment_page' then
  result:=result||jsonb_build_object('profile_payments',private.member_profile_payment_page(org,center,person,target,r->'profile_payment_page'));
 end if;
 if r->'include_person_details'='true'::jsonb then
  if not contacts_visible or center is null or not (private.p07_same_person(org,person,target)
   or private.person_operational_access(org,person,center,target)) then perform private.fail('FORBIDDEN');end if;
  select result||jsonb_build_object('gender',p.gender,'gender_source',p.gender_source,'birth_date',p.birth_date,'preferred_role',x.preferred_role)
  into result from private.studio_person_details p left join core.center_relationships x on x.org_id=org and x.center_id=center and x.person_id=p.id and x.kind='student' and x.state='active'
  where p.org_id=org and p.id=(result->>'id')::uuid;
 end if;
 return result;
end$function$;
