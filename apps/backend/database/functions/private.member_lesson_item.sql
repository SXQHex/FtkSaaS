CREATE OR REPLACE FUNCTION private.member_lesson_item(org uuid, center uuid, actor uuid, sid uuid, wait_enabled boolean, page_capacity jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.sessions;v core.reservations;w core.waitlist_entries;p core.policy_versions;instructors jsonb;rooms jsonb;window_data jsonb;own jsonb;waiting jsonb;
 opens timestamptz;closes timestamptz;stamp timestamptz:=statement_timestamp();members uuid[]:=private.p07_person_members(org,actor);
begin
 select * into s from core.sessions where org_id=org and center_id=center and id=sid;
 wait_enabled:=wait_enabled and (s.class_id is null or coalesce((select waitlist_enabled from core.classes where org_id=org and id=s.class_id),false));
 -- Effective session assignments (including legacy inheritance) without fees,
 -- agreements, account identity, contact details or participant information.
 select labels->'instructor_labels',labels->'room_labels' into instructors,rooms
 from private.member_lesson_labels(org,center,sid) labels;
 select * into p from private.policy_at(org,center,'reservation_window',stamp);
 if p.id is null or p.value->>'kind' is distinct from 'window' then
  window_data:=jsonb_build_object('state','not_configured','policy_version_id',null,'opens_at',null,'closes_at',null);
 else
  opens:=s.starts_at-make_interval(mins=>(p.value->>'opens_minutes_before')::int);
  closes:=least(s.starts_at,s.starts_at-make_interval(mins=>(p.value->>'closes_minutes_before')::int));
  window_data:=jsonb_build_object('state',case when stamp<opens then 'not_open' when stamp>=closes then 'closed' else 'open' end,'policy_version_id',p.id,'opens_at',opens,'closes_at',closes);
 end if;
 select * into v from core.reservations where org_id=org and center_id=center and session_id=sid and person_id=any(members)
  order by (state='active') desc,created_at desc,id desc limit 1;
 if v.id is not null then own:=jsonb_build_object('id',v.id,'version',v.version,'state',v.state,'mode',v.mode,
  'cancellation',private.member_lesson_cancellation(org,center,sid,v.id));end if;
 if wait_enabled then
  select * into w from core.waitlist_entries where org_id=org and center_id=center and session_id=sid and person_id=any(members) and state in ('waiting','offered')
   order by joined_at desc,id desc limit 1;
  if w.id is not null then
   waiting:=jsonb_build_object('id',w.id,'version',w.version,'state',w.state,'offer',(
    select jsonb_build_object('id',o.id,'version',o.version,'state',o.state,'expires_at',o.expires_at) from core.seat_offers o
     where o.org_id=org and o.center_id=center and o.entry_id=w.id and o.person_id=any(members) and o.state='active' and o.expires_at>stamp
     order by o.created_at desc,o.id desc limit 1));
  end if;
 end if;
 return jsonb_build_object('id',s.id,'type','session','center_id',center,'starts_at',s.starts_at,'ends_at',s.ends_at,
  'title',coalesce((select name from core.classes where org_id=org and id=s.class_id),(select name from core.disciplines where org_id=org and id=s.discipline_id)),
  'discipline_id',s.discipline_id,'capacity',page_capacity,
  'member_lesson',jsonb_build_object('version',s.version,'format',s.format,'state',s.state,'attendance_state',s.attendance_state,
   'instructor_labels',instructors,'room_labels',rooms,'booking_window',window_data,'cancellation',private.member_lesson_cancellation(org,center,sid),
   'own_reservation',own,'waitlist_enabled',wait_enabled,'own_waitlist',waiting));
end$function$;
