CREATE OR REPLACE FUNCTION private.p06_available_seconds(org uuid, center uuid, kind text, resource uuid, s timestamp with time zone, e timestamp with time zone)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with tz as(select timezone from core.centers where org_id=org and id=center),
 days as(select d::date d,tz.timezone from tz cross join lateral generate_series(least((s at time zone tz.timezone)::date,(e at time zone tz.timezone)::date)::timestamp,greatest((s at time zone tz.timezone)::date,(e at time zone tz.timezone)::date)::timestamp,interval '1 day') d),
 rules as(select case when r.id is not null then private.availability_day_window(d.d,r.local_start,r.local_end,d.timezone)
  when kind='person' then tstzrange(d.d::timestamp at time zone d.timezone,(d.d+1)::timestamp at time zone d.timezone,'[)') end span
 from days d left join (select * from core.availability_rules where state='active') r on r.org_id=org and r.center_id=center and r.resource_kind=kind and r.resource_id=resource and d.d>=r.valid_from and (r.valid_until is null or d.d<r.valid_until) and extract(isodow from d.d)::bigint=any(r.weekdays)),
 available as(select coalesce(range_agg(span*tstzrange(s,e,'[)')),'{}'::tstzmultirange) spans from rules where span&&tstzrange(s,e,'[)')),
 exceptions as(select coalesce(range_agg(tstzrange(greatest(s,x.starts_at),least(e,x.ends_at),'[)')),'{}'::tstzmultirange) spans from (select * from core.availability_exceptions where state='active') x where x.org_id=org and x.center_id=center and x.resource_kind=kind and x.resource_id=resource and x.starts_at<e and x.ends_at>s)
 select coalesce(sum(extract(epoch from upper(v)-lower(v))),0) from available a cross join exceptions x cross join lateral unnest(a.spans-x.spans) v
$function$;
