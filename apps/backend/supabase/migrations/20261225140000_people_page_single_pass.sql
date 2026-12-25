begin;
-- User decision 25 December 2026: the people list does each page step once.
-- 1. The contacts CTE was inlined under the page join, so every contact's
--    field policy ran again for every listed person. It is now materialized.
-- 2. The next lesson checked live authorization for every future session of the
--    center before looking at the member's bookings. Only the sessions a member
--    is actively booked in are now candidates; every authorization, feature and
--    booking condition still applies to them unchanged.
do $patch$
declare body text;
 projection constant regprocedure:='private.people_page_projection(uuid,uuid,uuid[],boolean[])'::regprocedure;
 summary constant regprocedure:='private.member_page_summary(uuid,uuid,uuid,uuid)'::regprocedure;
 contacts_old constant text:=$a$), contacts as ($a$;
 contacts_new constant text:=$a$), contacts as materialized ($a$;
 lesson_old constant text:=$a$   from core.sessions s where s.org_id=org and s.center_id=center
    and s.state='planned'$a$;
 lesson_new constant text:=$a$   from (
    select x.* from core.sessions x where x.org_id=org and x.center_id=center
     and x.id in (select b.session_id from core.reservations b where b.org_id=org and b.center_id=center
      and b.person_id=any(members) and b.state='active')
    offset 0 -- keeps the per-session authorization below off unbooked sessions
   ) s where s.org_id=org and s.center_id=center
    and s.state='planned'$a$;
begin
 body:=pg_get_functiondef(projection);
 if array_length(string_to_array(body,contacts_old),1)<>2 then raise exception 'People page contacts anchor drift';end if;
 execute replace(body,contacts_old,contacts_new);
 body:=pg_get_functiondef(summary);
 if array_length(string_to_array(body,lesson_old),1)<>2 then raise exception 'Member next lesson anchor drift';end if;
 execute replace(body,lesson_old,lesson_new);
end$patch$;
revoke all on function private.people_page_projection(uuid,uuid,uuid[],boolean[]),private.member_page_summary(uuid,uuid,uuid,uuid) from public,anon,authenticated;
commit;
