begin;

create function private.session_series(p_session core.sessions) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
 program core.program_versions;
 creation_rows jsonb;
 series jsonb;
 unknown constant jsonb:='{"kind":"unknown"}';
begin
 if p_session.program_id is null then
  if exists(select 1 from core.audit_events a
   where a.org_id=p_session.org_id and a.subject_table='sessions' and a.subject_id=p_session.id
    and a.action in ('session_create_v1','replacement_session_create_v1')) then
   return '{"kind":"single"}';
  end if;
  return unknown;
 end if;

 select p.* into program from core.program_versions p
 where p.org_id=p_session.org_id and p.center_id=p_session.center_id
  and p.id=p_session.program_id and p.class_id=p_session.class_id;
 if not found or program.timezone is null or not isfinite(program.starts_on)
  or not isfinite(program.ends_on) or program.starts_on>=program.ends_on then
  return unknown;
 end if;
 select (array_agg(a.occurrences))[1] into creation_rows
 from (
  select e.diff->'after' occurrences from core.audit_events e
  where e.org_id=p_session.org_id and e.subject_table='program_versions' and e.subject_id=program.id
   and e.action='program_apply_v1'
  limit 2
 ) a having count(*)=1;
 if jsonb_typeof(creation_rows) is distinct from 'array' then return unknown;end if;
 -- A complete weekly schedule cannot span more than one empty week on
 -- either side of its recorded occurrences.
 if program.ends_on-program.starts_on>7*(jsonb_array_length(creation_rows)+1) then return unknown;end if;

 with dates as (
  select d::date scheduled_on,row_number() over(order by d) ordinal,
   count(*) over() total,max(d::date) over() last_session_on
  from generate_series(program.starts_on::timestamp,(program.ends_on-1)::timestamp,interval '1 day') d
  where extract(isodow from d)=any(program.weekdays)
 ), original as materialized (
  select e.row->>'id' id,(e.row->>'starts_at')::timestamptz at time zone program.timezone local_at
  from jsonb_array_elements(creation_rows) e(row)
  where e.row->>'program_id'=program.id::text and e.row->>'center_id'=program.center_id::text
   and e.row->>'class_id'=program.class_id::text
 ), matched as materialized (
  select o.id,d.* from dates d join original o on o.local_at=d.scheduled_on+program.local_start::time
 ), complete as (
  select count(*) total from matched
  having count(*)=jsonb_array_length(creation_rows)
   and count(distinct scheduled_on)=count(*) and count(distinct id)=count(*)
 )
 select jsonb_build_object('kind','weekly','program_version_id',program.id,
  'ordinal',m.ordinal,'total',m.total,'scheduled_on',m.scheduled_on,'weekdays',program.weekdays,
  'local_start',program.local_start,'timezone',program.timezone,'last_session_on',m.last_session_on)
 into series
 from matched m join complete c on c.total=m.total
 where m.id=p_session.id::text;
 return coalesce(series,unknown);
exception when data_exception then
 -- Some legacy audit rows lack a usable creation snapshot.
 return unknown;
end
$$;

revoke all on function private.session_series(core.sessions) from public,anon,authenticated;
grant execute on function private.session_series(core.sessions) to service_role;

do $patch$
declare
 target regprocedure:='private.execute_schedule_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,uuid,uuid,uuid)'::regprocedure;
 body text;
 anchor constant text:=$old$   if r->'include_center_id'='true'::jsonb then
    out:=out||jsonb_build_object('center_id',ses.center_id);
   end if;$old$;
begin
 body:=pg_get_functiondef(target);
 if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Session series read anchor changed';end if;
 execute replace(body,anchor,anchor||$new$
   if r->'include_series'='true'::jsonb then
    out:=out||jsonb_build_object('series',private.session_series(ses));
   end if;$new$);
end
$patch$;

commit;
