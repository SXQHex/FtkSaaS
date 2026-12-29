begin;
-- XREQ-118: the calendar page resolves each program once instead of once per session.
create function private.program_series(p_org uuid,p_center uuid,p_class uuid,p_program uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
 program core.program_versions;
 creation_rows jsonb;
 series jsonb;
begin
 select p.* into program from core.program_versions p
 where p.org_id=p_org and p.center_id=p_center and p.id=p_program and p.class_id=p_class;
 if not found or program.timezone is null or not isfinite(program.starts_on)
  or not isfinite(program.ends_on) or program.starts_on>=program.ends_on then
  return '{}';
 end if;
 select (array_agg(a.occurrences))[1] into creation_rows
 from (
  select e.diff->'after' occurrences from core.audit_events e
  where e.org_id=p_org and e.subject_table='program_versions' and e.subject_id=program.id
   and e.action='program_apply_v1'
  limit 2
 ) a having count(*)=1;
 if jsonb_typeof(creation_rows) is distinct from 'array' then return '{}';end if;
 -- A complete weekly schedule cannot span more than one empty week on
 -- either side of its recorded occurrences.
 if program.ends_on-program.starts_on>7*(jsonb_array_length(creation_rows)+1) then return '{}';end if;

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
 select jsonb_object_agg(m.id,jsonb_build_object('kind','weekly','program_version_id',program.id,
  'ordinal',m.ordinal,'total',m.total,'scheduled_on',m.scheduled_on,'weekdays',program.weekdays,
  'local_start',program.local_start,'timezone',program.timezone,'last_session_on',m.last_session_on))
 into series
 from matched m join complete c on c.total=m.total;
 return coalesce(series,'{}');
exception when data_exception then
 -- Some legacy audit rows lack a usable creation snapshot.
 return '{}';
end
$$;

create or replace function private.session_series(p_session core.sessions) returns jsonb
language sql stable security invoker set search_path='' as $$
 select case
  when p_session.program_id is not null then coalesce(private.program_series(p_session.org_id,p_session.center_id,
   p_session.class_id,p_session.program_id)->p_session.id::text,'{"kind":"unknown"}')
  when exists(select 1 from core.audit_events a
   where a.org_id=p_session.org_id and a.subject_table='sessions' and a.subject_id=p_session.id
    and a.action in ('session_create_v1','replacement_session_create_v1')) then '{"kind":"single"}'::jsonb
  else '{"kind":"unknown"}'::jsonb end
$$;
revoke all on function private.program_series(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.program_series(uuid,uuid,uuid,uuid) to service_role;

create function pg_temp.edit_function(fn regprocedure,prior text,updated text) returns void language plpgsql as $$
declare src text:=pg_get_functiondef(fn);
begin
 if cardinality(string_to_array(src,prior))<>2 then raise exception 'Unexpected source in %',fn;end if;
 execute replace(src,prior,updated);
end$$;

create function private.calendar_series_kinds(p_org uuid,sids uuid[]) returns table(session_id uuid,kind text)
language sql stable security invoker set search_path='' as $$
 with programs as materialized (
  select k.*,private.program_series(p_org,k.center_id,k.class_id,k.program_id) series
  from (select distinct s.center_id,s.class_id,s.program_id from core.sessions s
   where s.org_id=p_org and s.id=any(sids) and s.program_id is not null) k
 )
 select s.id,case when s.program_id is null then private.session_series(s)->>'kind'
  else coalesce(k.series->s.id::text->>'kind','unknown') end
 from core.sessions s left join programs k
  on k.center_id=s.center_id and k.class_id=s.class_id and k.program_id=s.program_id
 where s.org_id=p_org and s.id=any(sids)
$$;
revoke all on function private.calendar_series_kinds(uuid,uuid[]) from public,anon,authenticated;
grant execute on function private.calendar_series_kinds(uuid,uuid[]) to service_role;
select pg_temp.edit_function('private.schedule_page(text,jsonb,uuid,uuid,uuid)',
$a$  if r->'include_management_labels'='true'::jsonb and r->'include_session_summary' is distinct from 'true'::jsonb
$a$,
$b$  if (r->'include_management_labels'='true'::jsonb or r->'include_series'='true'::jsonb) and r->'include_session_summary' is distinct from 'true'::jsonb
$b$);
select pg_temp.edit_function('private.schedule_page(text,jsonb,uuid,uuid,uuid)',
$a$then private.calendar_management_labels(org,actor,p.center_id,p.id) else '{}'::jsonb end else '{}'::jsonb end) end order by p.n),'[]'::jsonb)$a$,
$b$then private.calendar_management_labels(org,actor,p.center_id,p.id) else '{}'::jsonb end else '{}'::jsonb end
   ||case when k.kind is null then '{}'::jsonb else jsonb_build_object('series_kind',k.kind) end) end order by p.n),'[]'::jsonb)$b$);
select pg_temp.edit_function('private.schedule_page(text,jsonb,uuid,uuid,uuid)',
$a$s.session_id=p.id and s.center_id=p.center_id;$a$,
$b$s.session_id=p.id and s.center_id=p.center_id
   left join private.calendar_series_kinds(org,case when r->'include_series'='true'::jsonb then
    array(select id from page where x->>'type'='session') else '{}'::uuid[] end) k on k.session_id=s.session_id;$b$);
-- XREQ-119: cancel one session, or it and the later open sessions of its program, in one approval.
create or replace FUNCTION private.p02_session_dispatch(op text, r jsonb, org uuid, center uuid, account uuid, person uuid, operation uuid, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.sessions;v core.reservations;recipient record;pv core.previews;pp private.preview_payloads;request_data jsonb:=r;data jsonb;dep jsonb;effects jsonb:='[]';proposal jsonb;rows_data jsonb;pid uuid:=private.new_id(ids,2);idx int:=20;reason text;before_data jsonb;ver bigint:=1;
 scope text;planned uuid[];cur core.sessions;cancellation jsonb;
begin
 if op='session_cancel_apply_v1' then
  select * into pv from core.previews where org_id=org and id=(r#>>'{preview,id}')::uuid for update;
  select * into pp from private.preview_payloads where preview_id=pv.id;
  if pv.id is null or pv.state<>'current' or pv.operation<>op or pv.actor_account_id<>account or pp.expires_at<=clock_timestamp() or pp.token_hash is distinct from encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex') or (pp.payload->>'center_id')::uuid is distinct from center then perform private.fail('PREVIEW_STALE');end if;
  request_data:=pp.payload->'request';
 end if;
 scope:=case when op<>'replacement_session_create_v1' then request_data->>'scope' end;
 if scope='this_and_future' then
  -- One lock order for the whole program, so overlapping series commands wait instead of deadlocking.
  perform 1 from core.sessions q where q.org_id=org and q.center_id=center and q.program_id=(select a.program_id from core.sessions a
   where a.org_id=org and a.center_id=center and a.id=(request_data->>'session_id')::uuid) order by q.id for update;
 end if;
 select * into s from core.sessions where org_id=org and center_id=center and id=coalesce((request_data->>'session_id')::uuid,(r->>'replaces_id')::uuid) for update;
 if s.id is null then perform private.fail('NOT_FOUND');end if;
 before_data:=to_jsonb(s);reason:=request_data->>'reason';
 if op='replacement_session_create_v1' then
  if s.state<>'cancelled' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  proposal:=private.schedule_snapshot(org,s.id)-'expected_version';
  proposal:=proposal||jsonb_build_object('id',pid,'program_id',null,'starts_at',r#>'{interval,starts_at}','ends_at',r#>'{interval,ends_at}','nominal',r#>'{capacity,nominal}','maximum',r#>'{capacity,maximum}','category_capacities',r#>'{capacity,categories}','resources',r->'resources','assignment_mode','explicit','_touch',true);
  rows_data:=private.schedule_validate(org,center,private.schedule_work_calendar_rows(org,center,person,jsonb_build_array(proposal),r));
  perform private.schedule_write(org,rows_data,ids,idx);
  update core.sessions set replaces_id=s.id where org_id=org and id=pid;
 else
  if s.attendance_state<>'open' then perform private.fail('ATTENDANCE_CLOSED');end if;
  if s.state<>'planned' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if length(btrim(coalesce(reason,'')))=0 then perform private.fail('VALIDATION_FAILED');end if;
  if scope='this_and_future' and s.program_id is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  planned:=array[s.id];
  if scope='this_and_future' then
   select planned||coalesce(array_agg(q.id order by q.starts_at,q.id),'{}') into planned from core.sessions q
   where q.org_id=org and q.center_id=center and q.program_id=s.program_id and (q.starts_at,q.id)>(s.starts_at,s.id)
    and q.state='planned' and q.attendance_state='open' and q.actual_started_at is null and q.starts_at>clock_timestamp();
   for cur in select * from core.sessions q where q.org_id=org and q.id=any(planned) loop
    perform private.starter_request_guard('session_cancel_preview_v1',jsonb_build_object('center_id',center,'session_id',cur.id),org);
   end loop;
  end if;
  select jsonb_agg(private.schedule_snapshot(org,x.id) order by x.n) into rows_data from unnest(planned) with ordinality x(id,n);
  dep:=private.schedule_dependencies(org,center,account,s.class_id,rows_data);
  dep:=jsonb_set(dep,'{policy_hashes}',(dep->'policy_hashes')||jsonb_build_array(md5(coalesce((select jsonb_agg(to_jsonb(w)-'reservation_source_at_join'-'resolved_at' order by w.id)::text from core.waitlist_entries w where w.org_id=org and w.session_id=any(planned)),''))));
  if op='session_cancel_preview_v1' then
   select coalesce(jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','reservations','id',q.id),'action','cancel','reason',reason) order by q.id),'[]'::jsonb) into effects from core.reservations q where q.org_id=org and q.session_id=any(planned) and q.state='active';
   select effects||jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','sessions','id',x.id),'action','cancel','reason',reason) order by x.n) into effects from unnest(planned) with ordinality x(id,n);
   select effects||coalesce(jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','entitlement_allocations','id',a.id),'action','release','quantity',a.quantity,'reason',case when x.valid_until<=clock_timestamp() then 'Returned rights are outside sale validity; explicit extension is separate' else reason end) order by a.id),'[]'::jsonb) into effects from core.entitlement_allocations a join core.reservations q on q.org_id=a.org_id and q.id=a.reservation_id join core.sales x on x.org_id=a.org_id and x.id=a.sale_id where q.org_id=org and q.session_id=any(planned) and q.state='active' and a.state in ('reserved','consumed');
   select effects||coalesce(jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','waitlist_entries','id',w.id),'action','close','reason',reason) order by w.id),'[]'::jsonb) into effects from core.waitlist_entries w where w.org_id=org and w.session_id=any(planned) and w.state in ('waiting','offered');
   select effects||coalesce(jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','seat_offers','id',w.id),'action','close','reason',reason) order by w.id),'[]'::jsonb) into effects from core.seat_offers w where w.org_id=org and w.session_id=any(planned) and w.state='active';
   if aux->>'token' is null then perform private.fail('INTEGRITY_VIOLATION');end if;
   data:=jsonb_build_object('id',pid,'token',aux->>'token','scope_hash',md5(jsonb_build_object('org',org,'center',center,'actor',account,'request',r-'request_id')::text),'dependencies',dep,'effects',effects,'blockers','[]'::jsonb,'expires_at',clock_timestamp()+interval '15 minutes');
   if scope is not null then
    with listed as (
     select q.id,q.starts_at,q.ends_at,q.id=any(planned) included,
      case when q.state='cancelled' then 'cancelled' when q.attendance_state<>'open' then 'attendance_closed' else 'started' end reason,
      (select count(*) from core.reservations v where v.org_id=org and v.session_id=q.id and v.state='active') reservations,
      (select coalesce(sum(a.quantity),0) from core.entitlement_allocations a join core.reservations v on v.org_id=a.org_id and v.id=a.reservation_id
       where v.org_id=org and v.session_id=q.id and v.state='active' and a.state in ('reserved','consumed')) credits
     from core.sessions q where q.org_id=org and q.center_id=center and (q.id=s.id
      or scope='this_and_future' and q.program_id=s.program_id and (q.starts_at,q.id)>(s.starts_at,s.id))
    )
    select jsonb_build_object('scope',scope,
     'sessions',jsonb_agg(jsonb_build_object('session_id',l.id,'interval',jsonb_build_object('starts_at',l.starts_at,'ends_at',l.ends_at),
      'reservations',l.reservations,'credits_returned',l.credits) order by l.starts_at,l.id) filter(where l.included),
     'skipped_sessions',coalesce(jsonb_agg(jsonb_build_object('session_id',l.id,'interval',jsonb_build_object('starts_at',l.starts_at,'ends_at',l.ends_at),
      'reason',l.reason) order by l.starts_at,l.id) filter(where not l.included),'[]'),
     'reservations',coalesce(sum(l.reservations) filter(where l.included),0),'credits_returned',coalesce(sum(l.credits) filter(where l.included),0))
    into cancellation from listed l;
    data:=data||jsonb_build_object('session_cancellation',cancellation);
   end if;
   insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state) values(pid,org,account,'session_cancel_apply_v1',data->>'scope_hash',dep,data-'token','current');
   insert into private.preview_payloads(preview_id,payload,expires_at,token_hash) values(pid,jsonb_build_object('center_id',center,'request',r),(data->>'expires_at')::timestamptz,encode(extensions.digest(aux->>'token','sha256'),'hex'));
   return jsonb_build_object('data',data,'primary_id',pid,'subject','previews');
  end if;
  if dep<>pv.dependencies then perform private.fail('PREVIEW_STALE');end if;
  if scope='this_and_future' then
   for cur in select * from core.sessions q where q.org_id=org and q.id=any(planned) order by q.id loop
    -- IDs are generated per recipient and reservation, so the request bank does not limit the series.
    perform private.studio_cancel_session(org,cur,operation,reason,null,1,coalesce((request_data->>'notify_members')::boolean,true));
   end loop;
  else
   idx:=private.studio_cancel_session(org,s,operation,reason,ids,idx,coalesce((request_data->>'notify_members')::boolean,true));
  end if;
  select q.version into ver from core.sessions q where q.org_id=org and q.id=s.id;
  update core.previews set state='applied',version=version+1 where id=pv.id;
  pid:=s.id;
 end if;
 data:=jsonb_build_object('operation_id',operation,'primary_id',pid,'version',ver,'replayed',false,'related',case when op='replacement_session_create_v1' then jsonb_build_array(jsonb_build_object('type','sessions','id',s.id))
  else coalesce((select jsonb_agg(jsonb_build_object('type','sessions','id',x.id) order by x.n) from unnest(planned) with ordinality x(id,n) where x.id<>s.id),'[]'::jsonb) end);
 return jsonb_build_object('data',data,'primary_id',pid,'subject','sessions','version',ver,'reason',reason,'audit',jsonb_build_object('before',before_data,'request',request_data,'after',(select to_jsonb(q) from core.sessions q where q.org_id=org and q.id=pid))
  ||case when scope='this_and_future' then jsonb_build_object('cancelled_session_ids',to_jsonb(planned)) else '{}'::jsonb end);
end$function$;

-- The record of a series command counts every session it closed. Sessions that were already closed
-- hold no active reservations and past ones do not change, so the wider set gives the same difference.
create function private.session_cancel_scope(p_org uuid,p_center uuid,r jsonb) returns uuid[]
language sql stable security invoker set search_path='' as $$
 select array_agg(q.id) from core.sessions s join core.sessions q on q.org_id=s.org_id and q.center_id=s.center_id
  and (q.id=s.id or r->>'scope'='this_and_future' and q.program_id=s.program_id and (q.starts_at,q.id)>(s.starts_at,s.id))
 where s.org_id=p_org and s.center_id=p_center and s.id=(r->>'session_id')::uuid
$$;
revoke all on function private.session_cancel_scope(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.session_cancel_scope(uuid,uuid,jsonb) to service_role;

select pg_temp.edit_function('private.audit_side_state(text,uuid,uuid,jsonb)',
$a$where a.org_id=p_org and q.session_id=(r->>'session_id')::uuid and a.state<>'released')) into v
  from core.reservations x where x.org_id=p_org and x.session_id=(r->>'session_id')::uuid and x.state='active';$a$,
$b$where a.org_id=p_org and q.session_id=any(private.session_cancel_scope(p_org,p_center,r)) and a.state<>'released')) into v
  from core.reservations x where x.org_id=p_org and x.session_id=any(private.session_cancel_scope(p_org,p_center,r)) and x.state='active';$b$);
select pg_temp.edit_function('private.audit_preview_details(text,uuid,uuid,jsonb,jsonb)',
$a$  select count(*) into n from (select v.person_id from core.reservations v where v.org_id=p_org and v.session_id=(r->>'session_id')::uuid and v.state='active'
   union select v.person_id from core.waitlist_entries v where v.org_id=p_org and v.session_id=(r->>'session_id')::uuid and v.state in ('waiting','offered')
   union select v.person_id from core.seat_offers v where v.org_id=p_org and v.session_id=(r->>'session_id')::uuid and v.state='active') x;$a$,
$b$  with closing as (select (x#>>'{entity,id}')::uuid id from jsonb_array_elements(e) x where x#>>'{entity,type}'='sessions')
  select count(*) into n from (select v.person_id from core.reservations v join closing c on c.id=v.session_id where v.org_id=p_org and v.state='active'
   union select v.person_id from core.waitlist_entries v join closing c on c.id=v.session_id where v.org_id=p_org and v.state in ('waiting','offered')
   union select v.person_id from core.seat_offers v join closing c on c.id=v.session_id where v.org_id=p_org and v.state='active') x;$b$);
select pg_temp.edit_function('private.audit_facts(text,uuid,uuid,jsonb,text,uuid,jsonb)',
$a$ if op in ('session_cancel_apply_v1','session_change_apply_v1','event_cancel_apply_v1') then$a$,
$b$ if jsonb_typeof(p_diff->'cancelled_session_ids')='array' then
  effects:=effects||jsonb_build_object('sessions_cancelled',jsonb_array_length(p_diff->'cancelled_session_ids'));
 end if;
 if op in ('session_cancel_apply_v1','session_change_apply_v1','event_cancel_apply_v1') then$b$);
commit;
