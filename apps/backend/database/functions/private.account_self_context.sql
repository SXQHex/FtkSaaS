CREATE OR REPLACE FUNCTION private.account_self_context(org uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare person uuid;members uuid[];scopes jsonb;
begin
 select private.p07_person_root(org,l.person_id) into person from core.account_links l
  join core.accounts a on a.id=l.account_id and a.state='active'
  where l.org_id=org and l.account_id=account and l.state='active' and l.verified_at is not null;
 if person is null or not exists(select 1 from core.people p where p.org_id=org and p.id=person and p.state='active') then return null;end if;
 members:=private.p07_person_members(org,person);
 select coalesce(jsonb_agg(jsonb_build_object('center_id',c.id,
  'student',enrolled.id is not null,
  'instructor',private.has_role(org,person,'instructor',c.id),
  'assistant',private.has_role(org,person,'assistant',c.id))||
  case when enrolled.preferred_role is not null then jsonb_build_object('preferred_role',enrolled.preferred_role) else '{}'::jsonb end order by c.id),'[]'::jsonb) into scopes
 from core.centers c left join lateral (
  select x.id,x.preferred_role from core.center_relationships x where x.org_id=org and x.center_id=c.id and x.person_id=any(members)
   and x.kind='student' and x.state='active' order by x.created_at desc,x.id limit 1
 ) enrolled on true where c.org_id=org and c.state='active' and private.center_accessible(org,c.id)
 and private.access_mode(org) in ('normal','grace') and (
  private.is_org_reader(org,person) or private.is_manager(org,person,c.id)
  or private.has_role(org,person,'staff',c.id) or private.has_role(org,person,'instructor',c.id) or private.has_role(org,person,'assistant',c.id)
  or enrolled.id is not null);
 return jsonb_build_object('person_id',person,'subscriber_number',private.subscriber_number(org,person),'centers',scopes);
end$function$;
