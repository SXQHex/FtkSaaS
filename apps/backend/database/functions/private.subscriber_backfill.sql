CREATE OR REPLACE FUNCTION private.subscriber_backfill(org uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare student record;
begin
 perform 1 from core.organizations o where o.id=org for update;
 if not found then perform private.fail('NOT_FOUND');end if;
 for student in
  select private.p07_person_root(org,r.person_id) pid,min(r.created_at) first_at
  from private.person_center_relationships r where r.org_id=org and r.kind='student'
  group by private.p07_person_root(org,r.person_id) order by first_at,pid
 loop
  if student.pid is not null then perform private.subscriber_allocate(org,student.pid);end if;
 end loop;
end$function$;
