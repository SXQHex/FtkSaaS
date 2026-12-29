CREATE OR REPLACE FUNCTION private.p02_session_dispatch(op text, r jsonb, org uuid, center uuid, account uuid, person uuid, operation uuid, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.sessions;v core.reservations;recipient record;pv core.previews;pp private.preview_payloads;request_data jsonb:=r;data jsonb;dep jsonb;effects jsonb:='[]';proposal jsonb;rows_data jsonb;pid uuid:=private.new_id(ids,2);idx int:=20;reason text;before_data jsonb;ver bigint:=1;
begin
 if op='session_cancel_apply_v1' then
  select * into pv from core.previews where org_id=org and id=(r#>>'{preview,id}')::uuid for update;
  select * into pp from private.preview_payloads where preview_id=pv.id;
  if pv.id is null or pv.state<>'current' or pv.operation<>op or pv.actor_account_id<>account or pp.expires_at<=clock_timestamp() or pp.token_hash is distinct from encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex') or (pp.payload->>'center_id')::uuid is distinct from center then perform private.fail('PREVIEW_STALE');end if;
  request_data:=pp.payload->'request';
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
  rows_data:=jsonb_build_array(private.schedule_snapshot(org,s.id));
  dep:=private.schedule_dependencies(org,center,account,s.class_id,rows_data);
  dep:=jsonb_set(dep,'{policy_hashes}',(dep->'policy_hashes')||jsonb_build_array(md5(coalesce((select jsonb_agg(to_jsonb(w)-'reservation_source_at_join'-'resolved_at' order by w.id)::text from core.waitlist_entries w where w.org_id=org and w.session_id=s.id),''))));
  if op='session_cancel_preview_v1' then
   select coalesce(jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','reservations','id',q.id),'action','cancel','reason',reason) order by q.id),'[]'::jsonb) into effects from core.reservations q where q.org_id=org and q.session_id=s.id and q.state='active';
   effects:=effects||jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','sessions','id',s.id),'action','cancel','reason',reason));
   select effects||coalesce(jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','entitlement_allocations','id',a.id),'action','release','quantity',a.quantity,'reason',case when x.valid_until<=clock_timestamp() then 'Returned rights are outside sale validity; explicit extension is separate' else reason end) order by a.id),'[]'::jsonb) into effects from core.entitlement_allocations a join core.reservations q on q.org_id=a.org_id and q.id=a.reservation_id join core.sales x on x.org_id=a.org_id and x.id=a.sale_id where q.org_id=org and q.session_id=s.id and q.state='active' and a.state in ('reserved','consumed');
   select effects||coalesce(jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','waitlist_entries','id',w.id),'action','close','reason',reason) order by w.id),'[]'::jsonb) into effects from core.waitlist_entries w where w.org_id=org and w.session_id=s.id and w.state in ('waiting','offered');
   select effects||coalesce(jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','seat_offers','id',w.id),'action','close','reason',reason) order by w.id),'[]'::jsonb) into effects from core.seat_offers w where w.org_id=org and w.session_id=s.id and w.state='active';
   if aux->>'token' is null then perform private.fail('INTEGRITY_VIOLATION');end if;
   data:=jsonb_build_object('id',pid,'token',aux->>'token','scope_hash',md5(jsonb_build_object('org',org,'center',center,'actor',account,'request',r-'request_id')::text),'dependencies',dep,'effects',effects,'blockers','[]'::jsonb,'expires_at',clock_timestamp()+interval '15 minutes');
   insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state) values(pid,org,account,'session_cancel_apply_v1',data->>'scope_hash',dep,data-'token','current');
   insert into private.preview_payloads(preview_id,payload,expires_at,token_hash) values(pid,jsonb_build_object('center_id',center,'request',r),(data->>'expires_at')::timestamptz,encode(extensions.digest(aux->>'token','sha256'),'hex'));
   return jsonb_build_object('data',data,'primary_id',pid,'subject','previews');
  end if;
  if dep<>pv.dependencies then perform private.fail('PREVIEW_STALE');end if;
  idx:=private.studio_cancel_session(org,s,operation,reason,ids,idx,coalesce((request_data->>'notify_members')::boolean,true));
  update core.previews set state='applied',version=version+1 where id=pv.id;
  pid:=s.id;
 end if;
 data:=jsonb_build_object('operation_id',operation,'primary_id',pid,'version',ver,'replayed',false,'related',case when op='replacement_session_create_v1' then jsonb_build_array(jsonb_build_object('type','sessions','id',s.id)) else '[]'::jsonb end);
 return jsonb_build_object('data',data,'primary_id',pid,'subject','sessions','version',ver,'reason',reason,'audit',jsonb_build_object('before',before_data,'request',request_data,'after',(select to_jsonb(q) from core.sessions q where q.org_id=org and q.id=pid)));
end$function$;
