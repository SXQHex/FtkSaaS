CREATE OR REPLACE FUNCTION private.schedule_offer_rows(o uuid, rows_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare d jsonb; a jsonb; keep jsonb; proposals jsonb:='[]'; result jsonb:='[]'; sid uuid;
 old_duty core.session_assignments; replace_id uuid; org_center uuid; changed boolean;
begin
 if private.lesson_plan(o)->>'name'='starter' then return rows_data;end if;
 for d in select x from jsonb_array_elements(rows_data) x order by x->>'id' loop
  if d?'_room_only' or not coalesce((d->>'_touch')::bool,true) and not coalesce((d->>'_capacity_touch')::bool,false) then result:=result||jsonb_build_array(d);continue;end if;
  sid:=(d->>'id')::uuid;org_center:=(d->>'center_id')::uuid;
  select exists(select from core.sessions s where s.org_id=o and s.id=sid and
   (s.starts_at<>(d->>'starts_at')::timestamptz or s.ends_at<>(d->>'ends_at')::timestamptz
    or private.schedule_snapshot(o,sid)->'resources' is distinct from d->'resources')) into changed;

  if changed then
   update private.instructor_offers z set state='superseded',version=z.version+1 where z.org_id=o and z.center_id=org_center
    and z.state='pending' and z.sessions @> jsonb_build_array(jsonb_build_object('session_id',sid));
  end if;
  keep:='[]';
  select a1.person_id into replace_id from core.session_assignments a1 where a1.org_id=o and a1.session_id=sid
   and a1.state='active' and a1.duty='instructor' and not exists(select from jsonb_array_elements(d->'assignments') y where y->>'person_id'=a1.person_id::text and y->>'duty'='instructor')
   order by a1.id limit 1;
  for a in select x from jsonb_array_elements(d->'assignments') x loop
   if a->>'duty'<>'instructor' then keep:=keep||jsonb_build_array(a);continue;end if;
   select * into old_duty from core.session_assignments q where q.org_id=o and q.session_id=sid and q.state='active'
    and q.person_id=(a->>'person_id')::uuid and q.duty='instructor';
   if old_duty.id is not null and not changed then
    keep:=keep||jsonb_build_array(a||jsonb_build_object('agreement_id',old_duty.agreement_id));
    if old_duty.offer_id is not null and old_duty.agreement_id=(a->>'agreement_id')::uuid then continue;end if;
   end if;
   proposals:=proposals||jsonb_build_array(jsonb_build_object('center_id',org_center,'person_id',a->'person_id',
    'agreement_id',a->'agreement_id','terms',a->'offer_terms','prior',case when not changed then replace_id end,
    'session_id',sid,'origin_class_assignment_id',a->'origin_class_assignment_id'));
   if replace_id is not null and not changed then
    keep:=keep||(select jsonb_agg(x) from jsonb_array_elements(private.schedule_snapshot(o,sid)->'assignments') x
      where x->>'person_id'=replace_id::text and x->>'duty'='instructor');
    replace_id:=null;
   end if;
  end loop;
  result:=result||jsonb_build_array(jsonb_set(d,'{assignments}',keep));
 end loop;
 return jsonb_build_object('rows',result,'offers',proposals);
end$function$;
