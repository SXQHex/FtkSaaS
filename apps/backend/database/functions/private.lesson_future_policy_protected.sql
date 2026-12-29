CREATE OR REPLACE FUNCTION private.lesson_future_policy_protected(org uuid, reservation uuid, reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare v core.reservations;ss core.sessions;l jsonb;p core.policy_versions;k text;lim bigint;before_lim bigint;
begin
 select * into v from core.reservations q where q.org_id=org and q.id=reservation;
 if v.booking_obligation is null then return false;end if;
 select * into ss from core.sessions q where q.org_id=org and q.id=v.session_id;
 if reason is null then return private.lesson_future_policy_protected(org,reservation,'credit_limit_exceeded') or private.lesson_future_policy_protected(org,reservation,'debt_policy');end if;
 if reason='credit_limit_exceeded' then
  l:=private.lesson_limits(org,v.center_id,v.person_id,ss.discipline_id);lim:=(l->>'effective_limit')::bigint;before_lim:=(v.booking_obligation#>>'{limits,effective_limit}')::bigint;
  if lim is null or before_lim is null or lim>=before_lim then return false;end if;
  foreach k in array array['negative_default','negative_upper'] loop
   select * into p from private.policy_at(org,v.center_id,k,clock_timestamp());
   -- Publication preceded this booking, but activation followed its actual authorization.
   if p.id is not null and p.created_at<=(v.booking_obligation->>'captured_at')::timestamptz
    and p.effective_at>(v.booking_obligation->>'captured_at')::timestamptz
    and v.booking_obligation#>>array['policies',k] is distinct from p.id::text then
    return not exists(select 1 from core.credit_deficits d where d.org_id=org and d.center_id=v.center_id and private.p07_same_person(org,d.person_id,v.person_id) and d.discipline_id=ss.discipline_id
     and d.state in('reserved','consumed') and d.created_at>p.effective_at);
   end if;
  end loop;
 elsif reason='debt_policy' then
  select * into p from private.policy_at(org,v.center_id,'debt_participation',clock_timestamp());
  if coalesce((v.booking_obligation->>'debt_participation')::bool,false) then return false;end if;
  return p.id is not null and coalesce((p.value->>'value')::bool,false) and p.created_at<=(v.booking_obligation->>'captured_at')::timestamptz
   and p.effective_at>(v.booking_obligation->>'captured_at')::timestamptz
   and not exists(select 1 from core.debts d where d.org_id=org and private.p07_same_person(org,d.person_id,v.person_id) and private.debt_remaining(org,d.id)>0 and d.created_at>p.effective_at);
 end if;return false;
end$function$;
