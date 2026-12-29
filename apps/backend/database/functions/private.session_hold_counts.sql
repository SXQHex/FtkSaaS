CREATE OR REPLACE FUNCTION private.session_hold_counts(p_org uuid, sids uuid[], at_time timestamp with time zone)
 RETURNS TABLE(session_id uuid, reservations bigint, offers bigint, trials bigint, male bigint, female bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with holds as (
  select b.session_id,b.active_count reservations,0::bigint offers,0::bigint trials,b.male_count male,b.female_count female
  from private.session_booking_counts b where b.org_id=$1 and b.session_id=any($2) and b.active_count>0
  union all
  select h.session_id,0,count(*) filter(where h.source='seat'),count(*) filter(where h.source='trial'),
   count(*) filter(where h.booking_category in ('male','leader')),count(*) filter(where h.booking_category in ('female','follower'))
  from private.session_occupancy_sources h
  where h.org_id=$1 and h.session_id=any($2) and h.source<>'reservation' and h.expires_at>$3 group by h.session_id
 )
 select h.session_id,sum(h.reservations)::bigint,sum(h.offers)::bigint,sum(h.trials)::bigint,
        sum(h.male)::bigint,sum(h.female)::bigint from holds h group by h.session_id
$function$;
