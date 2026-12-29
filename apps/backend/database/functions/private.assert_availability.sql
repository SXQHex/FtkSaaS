CREATE OR REPLACE FUNCTION private.assert_availability(org uuid, center uuid, kind text, resource uuid, starts timestamp with time zone, ends timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare tz text;first_day date;last_day date;coverage tstzmultirange;
begin
 if starts>=ends or not isfinite(starts) or not isfinite(ends) then perform private.fail('VALIDATION_FAILED');end if;
 if exists(select 1 from (select * from core.availability_exceptions where state='active') x where x.org_id=org and x.center_id=center and x.resource_kind=kind and x.resource_id=resource and x.starts_at<ends and x.ends_at>starts) then perform private.fail('RESOURCE_CONFLICT');end if;
 -- An instructor may accept work outside suggested hours. Active leave above is binding.
 if kind='person' then return;end if;
 if not exists(select 1 from (select * from core.availability_rules where state='active') a where a.org_id=org and a.center_id=center and a.resource_kind=kind and a.resource_id=resource) then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 select c.timezone into tz from core.centers c where c.org_id=org and c.id=center;if tz is null then perform private.fail('NOT_FOUND');end if;
 first_day:=least((starts at time zone tz)::date,(ends at time zone tz)::date);last_day:=greatest((starts at time zone tz)::date,(ends at time zone tz)::date);
 select coalesce(range_agg(private.availability_day_window(d::date,a.local_start,a.local_end,tz)),'{}'::tstzmultirange) into coverage
 from generate_series(first_day::timestamp,last_day::timestamp,interval '1 day') d
 join (select * from core.availability_rules where state='active') a on a.org_id=org and a.center_id=center and a.resource_kind=kind and a.resource_id=resource
 and extract(isodow from d)=any(a.weekdays) and d::date>=a.valid_from and (a.valid_until is null or d::date<a.valid_until);
 if not (coverage @> tstzrange(starts,ends,'[)')) then perform private.fail('RESOURCE_CONFLICT');end if;
end$function$;
