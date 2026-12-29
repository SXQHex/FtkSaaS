CREATE OR REPLACE FUNCTION private.lesson_start(org uuid, center uuid, r jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare ss core.sessions;d jsonb;agreement uuid;bindings jsonb:='[]';ver bigint;actual timestamptz:=(r->>'actual_started_at')::timestamptz;
begin
 select * into ss from core.sessions q where q.org_id=org and q.center_id=center and q.id=(r->>'session_id')::uuid for update;
 if ss.id is null then perform private.fail('NOT_FOUND');end if;
 if ss.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 if not isfinite(actual) or actual>clock_timestamp() or length(btrim(r->>'reason'))=0 then perform private.fail('VALIDATION_FAILED');end if;
 if ss.state<>'planned' or ss.attendance_state<>'open' then perform private.fail('INVALID_STATE_TRANSITION');end if;
 perform private.attendance_window_assert(ss);
 if ss.actual_started_at is not null then perform private.fail('INVALID_STATE_TRANSITION');end if;
 if private.lesson_plan(org)->>'name'<>'starter' then
  perform private.require_feature(org,'F20');
  for d in select x from jsonb_array_elements(private.legacy_schedule_defaults(org,ss.class_id,
   coalesce((select jsonb_agg(jsonb_build_object('person_id',a.person_id,'duty',a.duty)) from core.session_assignments a where a.org_id=org and a.session_id=ss.id and a.state='active'),'[]'),ss.assignment_mode='legacy')) x where x->>'duty'='instructor' loop
   select a.agreement_id into agreement from core.session_assignments a where a.org_id=org and a.session_id=ss.id and a.state='active'
    and a.duty='instructor' and a.person_id=(d->>'person_id')::uuid and a.offer_id is not null;
   if agreement is null then continue;end if;
   bindings:=bindings||jsonb_build_array(jsonb_build_object('person_id',d->'person_id','agreement_id',agreement));
  end loop;
 end if;
 update core.sessions q set actual_started_at=actual,started_agreements=bindings,version=q.version+1 where q.org_id=org and q.id=ss.id returning version into ver;
 return ver;
end$function$;
