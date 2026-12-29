CREATE OR REPLACE FUNCTION private.lesson_dispatch(op text, r jsonb, org uuid, center uuid, account uuid, person uuid, operation uuid, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare result jsonb;primary_id uuid:=private.new_id(ids,2);subject text;ver bigint:=1;idx int:=20;
 change jsonb;affected jsonb;ack jsonb;dep jsonb;token text;scope_hash text;pv core.previews;payload private.preview_payloads;request_data jsonb;row_data jsonb;
 s core.sessions;v core.reservations;a core.attendance_entries;cl core.attendance_closures;last_cl core.attendance_closures;policy core.policy_versions;
 finance_snapshot jsonb;finance_row jsonb;finance_delta bigint;e jsonb;facts jsonb;attendance_session_id uuid;terms jsonb;effects jsonb:='[]';plan jsonb;consumes bool;rev bigint;before_data jsonb;current_ids jsonb;protected_qty bigint;
begin
 if op in ('reservation_impact_preview_v1','reservation_impact_apply_v1') and coalesce(r#>>'{change,kind}',(select p.payload#>>'{request,change,kind}' from private.preview_payloads p join core.previews v on v.id=p.preview_id where v.org_id=org and v.id=(r#>>'{preview,id}')::uuid)) in ('credit_adjust','entitlement_extend') then return private.p02_rights(op,r,org,center,account,person,operation,ids,aux);end if;
 if op='negative_limits_get_v1' then
  perform private.lesson_impact_authorize(org,center,person,jsonb_build_object('kind','negative_limit','person_id',r->'person_id','discipline_id',r->'discipline_id'));
  if not exists(select 1 from core.people p join private.person_center_relationships q on q.org_id=p.org_id and q.person_id=p.id where p.org_id=org and p.id=(r->>'person_id')::uuid and q.center_id=center and q.state='active') then perform private.fail('NOT_FOUND');end if;
  result:=private.lesson_limits(org,center,(r->>'person_id')::uuid,(r->>'discipline_id')::uuid)||case when coalesce((r->>'include_delegation')::boolean,false) then jsonb_build_object('personal_override_enabled',private.personal_negative_limits_enabled(org)) else '{}'::jsonb end||jsonb_build_object('person_id',r->'person_id','subscriber_number',private.subscriber_number(org,(r->>'person_id')::uuid),'center_id',center,'discipline_id',r->'discipline_id','version',(select p.version from core.people p where p.org_id=org and p.id=(r->>'person_id')::uuid));
  if r->'include_unit_values'='true'::jsonb and private.is_manager(org,person,center)
   and private.member_summary_enabled(org,array['negcredit_valuation_set_v1'],r) then
   result:=result||jsonb_build_object('unit_values',(
    select coalesce(jsonb_agg(jsonb_build_object('format',f.format,'currency',v.value->'currency',
     'amount_minor',v.value->'amount_minor') order by f.format),'[]')
    from (values('group'),('private')) f(format)
    cross join lateral private.valuation_at(org,center,(r->>'discipline_id')::uuid,f.format,statement_timestamp()) v
    where v.id is not null
   ));
  end if;
  return jsonb_build_object('data',result,'primary_id',r->'person_id','subject','negative_limit_overrides');
 end if;
 if op in('reservation_impact_preview_v1','reservation_impact_apply_v1','negative_limit_set_v1','policy_publish_v1') then
  if op='reservation_impact_preview_v1' then
   change:=r->'change';perform private.lesson_impact_authorize(org,center,person,change);
   if change->>'kind'='policy' then perform private.lesson_validate_policy(org,center,change);end if;
   if length(btrim(r->>'reason'))=0 then perform private.fail('VALIDATION_FAILED');end if;
   affected:=private.lesson_affected(org,center,change);dep:=private.lesson_dependencies(org,center,account,change,null,affected);
   token:=aux->>'token';if token is null then perform private.fail('INTEGRITY_VIOLATION');end if;
   scope_hash:=md5(jsonb_build_object('actor',account,'org',org,'center',center,'change',change,'reason',r->'reason')::text);
   result:=jsonb_build_object('id',primary_id,'token',token,'scope_hash',scope_hash,'dependencies',dep,'effects','[]'::jsonb,'blockers','[]'::jsonb,'expires_at',clock_timestamp()+interval '15 minutes');
   insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state) values(primary_id,org,account,'reservation_impact_apply_v1',scope_hash,dep,result-'token','current');
   insert into private.preview_payloads(preview_id,payload,expires_at,token_hash) values(primary_id,jsonb_build_object('center_id',center,'request',r,'affected',affected,'proofs',coalesce((select jsonb_object_agg(v.id::text,jsonb_build_object(
 'reason',case when change->>'key'='debt_participation' then 'debt_policy' else 'credit_limit_exceeded' end,
 'deficit_ceiling',(limits.value->>'reserved_deficit')::bigint+(limits.value->>'consumed_deficit')::bigint,
 'debt_ids',coalesce((select jsonb_agg(d.id) from core.debts d where d.org_id=org and d.person_id=v.person_id and private.debt_remaining(org,d.id)>0),'[]'::jsonb)))
 from core.reservations v join core.sessions s on s.org_id=v.org_id and s.id=v.session_id cross join lateral (select private.lesson_limits(org,v.center_id,v.person_id,s.discipline_id) value offset 0) limits where v.org_id=org and v.id in(select (x->>'reservation_id')::uuid from jsonb_array_elements(affected) x)),'{}'::jsonb)),(result->>'expires_at')::timestamptz,encode(extensions.digest(token,'sha256'),'hex'));
   return jsonb_build_object('data',jsonb_build_object('preview',result,'change',change,'affected',affected,'preserves_reservations',true,'waives_independent_blocks',false),'primary_id',primary_id,'subject','previews');
  end if;
  if op='reservation_impact_apply_v1' then token:=r#>>'{preview,token}';primary_id:=(r#>>'{preview,id}')::uuid;
  elsif r ? 'impact_approval' then token:=r#>>'{impact_approval,token}';primary_id:=(r#>>'{impact_approval,id}')::uuid;else token:=null;end if;
  if token is not null then
   select * into pv from core.previews p where p.org_id=org and p.id=primary_id for update;
   select * into payload from private.preview_payloads p where p.preview_id=pv.id;
   if pv.id is null or pv.operation<>'reservation_impact_apply_v1' or pv.actor_account_id<>account or pv.state<>'current' or payload.expires_at<=clock_timestamp()
   or payload.token_hash is distinct from encode(extensions.digest(token,'sha256'),'hex') or (payload.payload->>'center_id')::uuid is distinct from center then perform private.fail('PREVIEW_STALE');end if;
   request_data:=payload.payload->'request';change:=request_data->'change';
   perform private.lesson_impact_authorize(org,center,person,change);
   if private.lesson_dependencies(org,center,account,change)<>pv.dependencies then perform private.fail('PREVIEW_STALE');end if;
   if op='negative_limit_set_v1' and change<>jsonb_build_object('kind','negative_limit','person_id',r->'person_id','discipline_id',r->'discipline_id','allowed_negative_credits',r->'allowed_negative_credits') then perform private.fail('PREVIEW_STALE');end if;
   if op='policy_publish_v1' and change<>jsonb_build_object('kind','policy','key',r->'key','value',r->'value','effective_at',r->'effective_at','mandatory',r->'mandatory') then perform private.fail('PREVIEW_STALE');end if;
   if op<>'reservation_impact_apply_v1' and r->>'reason' is not null and r->>'reason'<>request_data->>'reason' then perform private.fail('PREVIEW_STALE');end if;
   affected:=payload.payload->'affected';
   select coalesce(jsonb_agg(x->'reservation_id' order by x->>'reservation_id'),'[]'::jsonb) into current_ids from jsonb_array_elements(affected) x;
   select coalesce(jsonb_agg(x order by x#>>'{}'),'[]'::jsonb) into ack from jsonb_array_elements(r->'accepted_reservation_ids') x;
   if ack is distinct from current_ids then perform private.fail('VALIDATION_FAILED');end if;
  else
   if op='negative_limit_set_v1' or op='reservation_impact_apply_v1' then perform private.fail('PREVIEW_STALE');end if;
   change:=jsonb_build_object('kind','policy','key',r->'key','value',r->'value','effective_at',r->'effective_at','mandatory',r->'mandatory');
   perform private.lesson_impact_authorize(org,center,person,change);affected:=private.lesson_affected(org,center,change);
   if jsonb_array_length(affected)>0 then perform private.fail('PREVIEW_STALE');end if;
  end if;
  if change->>'kind'='policy' then
   perform private.lesson_validate_policy(org,center,change);
   select * into policy from core.policy_versions p where p.org_id=org and p.scope_center_id is not distinct from center and p.key=change->>'key' order by p.version desc,p.id desc limit 1;
   ver:=coalesce(policy.version,0)+1;primary_id:=private.new_id(ids,2);
   insert into core.policy_versions(id,org_id,scope_center_id,key,effective_at,mandatory,value,previous_id,version) values(primary_id,org,center,change->>'key',(change->>'effective_at')::timestamptz,(change->>'mandatory')::bool,change->'value',policy.id,ver);subject:='policy_versions';
  else
   if op='negative_limit_set_v1' and (select p.version from core.people p where p.org_id=org and p.id=(change->>'person_id')::uuid)<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
   select id into primary_id from core.negative_limit_overrides n where n.org_id=org and n.center_id=center and n.person_id=(change->>'person_id')::uuid and n.discipline_id=(change->>'discipline_id')::uuid for update;
   if primary_id is null then primary_id:=private.new_id(ids,2);
    insert into core.negative_limit_overrides(id,org_id,center_id,person_id,discipline_id,limit_count,reason) values(primary_id,org,center,(change->>'person_id')::uuid,(change->>'discipline_id')::uuid,(change->>'allowed_negative_credits')::bigint,request_data->>'reason');
   else update core.negative_limit_overrides set limit_count=(change->>'allowed_negative_credits')::bigint,reason=request_data->>'reason',version=version+1 where id=primary_id;end if;
   update core.people set version=version+1 where org_id=org and id=(change->>'person_id')::uuid returning version into ver;subject:='negative_limit_overrides';
  end if;
  for e in select x from jsonb_array_elements(affected) x loop
   insert into private.reservation_protections(id,org_id,reservation_id,preview_id,change,obligation,actor_account_id) values(private.new_id(ids,idx),org,(e->>'reservation_id')::uuid,pv.id,change||jsonb_build_object('_proof',payload.payload#>array['proofs',e->>'reservation_id']),e,account);idx:=idx+1;
   update core.reservations set version=version+1 where org_id=org and id=(e->>'reservation_id')::uuid;
  end loop;
  if pv.id is not null then update core.previews set state='applied',version=version+1 where id=pv.id;end if;
 else
  -- Only the Starter financial path is implemented; never silently omit F20 earnings.
  attendance_session_id:=coalesce((r->>'session_id')::uuid,(select q.session_id from core.reservations q where q.org_id=org and q.id=(r->>'reservation_id')::uuid));
  if op='attendance_get_v1' then
   select q.* into s from core.sessions q where q.org_id=org and q.center_id=center and q.id=attendance_session_id for share;
  elsif op<>'attendance_correct_apply_v1' then
   select q.* into s from core.sessions q where q.org_id=org and q.center_id=center and q.id=attendance_session_id for update;
  end if;
  if op='attendance_correct_apply_v1' then
   select * into pv from core.previews p where p.org_id=org and p.id=(r#>>'{preview,id}')::uuid for update;
   select * into payload from private.preview_payloads p where p.preview_id=pv.id;
   if pv.id is null or pv.operation<>op or pv.actor_account_id<>account or pv.state<>'current' or payload.expires_at<=clock_timestamp() or payload.token_hash is distinct from encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex') or (payload.payload->>'center_id')::uuid is distinct from center then perform private.fail('PREVIEW_STALE');end if;
   request_data:=payload.payload->'request';
   select * into s from core.sessions q where q.org_id=org and q.id=(request_data->>'session_id')::uuid and q.center_id=center for update;
   if (case
    when not (payload.payload ? 'correction_dependencies_version') then private.lesson_dependencies(org,center,account,null,s.id)
    when payload.payload->'correction_dependencies_version'='2'::jsonb then private.attendance_correction_dependencies(org,center,account,s.id)
   end) is distinct from pv.dependencies then perform private.fail('PREVIEW_STALE');end if;
  end if;
  if s.id is null then perform private.fail('NOT_FOUND');end if;
  primary_id:=s.id;subject:='sessions';ver:=s.version;
  if op='attendance_get_v1' then return jsonb_build_object('data',private.lesson_view(org,s.id,private.is_manager(org,person,center) or private.is_org_reader(org,person)),'primary_id',s.id,'subject','sessions');end if;
  if op in ('attendance_mark_v1','attendance_block_v1') then
   declare
    batch boolean := op='attendance_mark_v1' and r?'entries';
    rows_to_mark jsonb;
    draft_facts jsonb[] := array[]::jsonb[];
    marked integer := 0;
    resources_checked boolean := false;
    blocked boolean;
    draft_result text;
   begin
    if batch and s.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
    perform private.attendance_window_assert(s);
    if s.attendance_state<>'open' or s.state<>'planned' then perform private.fail('ATTENDANCE_CLOSED');end if;
    rows_to_mark:=case when batch then r->'entries' else jsonb_build_array(r) end;
    perform private.lock_attendance_draft_allowances(s,rows_to_mark);
    for row_data in select value from jsonb_array_elements(rows_to_mark) order by (value->>'reservation_id')::uuid loop
     select * into v from core.reservations q
      where q.org_id=s.org_id and q.center_id=s.center_id and q.session_id=s.id
       and q.id=(row_data->>'reservation_id')::uuid and q.state='active' for update;
     if not found then perform private.fail('NOT_FOUND');end if;
     if v.version<>(row_data->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
     facts:=private.lesson_row_eligibility(org,v,s);
     blocked:=op='attendance_block_v1' or (batch and row_data->>'result'='blocked');
     if blocked then
      if (facts->>'eligible')::bool or facts->>'reason'<>row_data->>'reason' then perform private.fail('FORBIDDEN');end if;
      draft_result:='blocked';
     else
      if exists(select 1 from core.attendance_entries a where a.org_id=org and a.reservation_id=v.id and a.result='blocked')
       or not (facts->>'eligible')::bool then perform private.fail('FORBIDDEN');end if;
      if not resources_checked then
       for e in select jsonb_build_object('kind',b.resource_kind,'id',b.resource_id) from core.resource_bookings b
        where b.org_id=org and b.session_id=s.id and b.state='active' loop
        perform private.assert_availability(org,center,e->>'kind',(e->>'id')::uuid,s.starts_at,s.ends_at);
       end loop;
       resources_checked:=true;
      end if;
      draft_result:=row_data->>'result';
     end if;
     terms:=private.lesson_terms(org,v.id);
     consumes:=private.lesson_consumes(org,v.id,draft_result,terms);
     insert into core.attendance_entries(id,org_id,center_id,reservation_id,result,blocked_reason,consumes_on_close,policy_snapshot)
      values(private.new_id(ids,idx+marked),org,center,v.id,draft_result,case when blocked then row_data->>'reason' end,consumes,terms)
      on conflict(org_id,reservation_id) do update set result=excluded.result,blocked_reason=excluded.blocked_reason,
       consumes_on_close=excluded.consumes_on_close,policy_snapshot=excluded.policy_snapshot,version=core.attendance_entries.version+1;
     if batch then
      draft_facts:=array_append(draft_facts,jsonb_build_object('id',v.id,'facts',facts));
     else
     update core.reservations set eligibility_snapshot=facts,version=version+1 where org_id=org and id=v.id returning version into ver;
     end if;
     if batch then effects:=effects||jsonb_build_array(jsonb_build_object('type','reservations','id',v.id));end if;
     marked:=marked+1;
    end loop;
    if batch then
     update core.reservations q set eligibility_snapshot=x.item->'facts',version=q.version+1
     from unnest(draft_facts) as x(item)
     where q.org_id=s.org_id and q.center_id=s.center_id and q.session_id=s.id and q.id=(x.item->>'id')::uuid;
    end if;
    update core.sessions q set version=q.version+marked where q.org_id=org and q.id=s.id returning q.version into s.version;
    if batch then
     return jsonb_build_object('primary_id',s.id,'subject','sessions','audit',jsonb_build_object('entries',r->'entries'),
      'data',jsonb_build_object('operation_id',operation,'primary_id',s.id,'version',s.version,'replayed',false,'related',effects));
    end if;
    primary_id:=v.id;subject:='reservations';
   end;

  elsif op='attendance_close_v1' then
   plan:=private.lesson_plan(org);
   if plan->>'name'<>'starter' then
    perform private.require_feature(org,'F20');finance_snapshot:=private.lesson_finance_snapshot(org,s.id,r);
    for finance_row in select x from jsonb_array_elements(finance_snapshot) x loop perform private.lesson_finance_amount(org,finance_row);end loop;
   end if;
   if s.attendance_state<>'open' or s.state<>'planned' then perform private.fail('ATTENDANCE_CLOSED');end if;
   if s.version<>(r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
   if clock_timestamp()<s.starts_at and s.actual_started_at is null then perform private.fail('INVALID_STATE_TRANSITION');end if;
   if exists(select 1 from core.reservations q left join core.attendance_entries a on a.org_id=q.org_id and a.reservation_id=q.id where q.org_id=org and q.session_id=s.id and q.state='active' and (a.id is null or a.result='unmarked')) then perform private.fail('ATTENDANCE_INCOMPLETE');end if;
   perform private.lock_attendance_closure_rights(s);
   for v in select * from core.reservations q where q.org_id=org and q.session_id=s.id and q.state='active' order by q.id for update loop
    select * into a from core.attendance_entries q where q.org_id=org and q.reservation_id=v.id;
    if a.consumes_on_close is null then
     -- Legacy draft metadata absence is not a new blanket closure gate.
     terms:=coalesce(a.policy_snapshot,private.lesson_terms(org,v.id));
     consumes:=private.lesson_consumes(org,v.id,a.result,terms);
     update core.attendance_entries set consumes_on_close=consumes,policy_snapshot=terms,version=version+1 where org_id=org and id=a.id;
     a.consumes_on_close:=consumes;a.policy_snapshot:=terms;
    end if;
    e:=private.lesson_right(org,v.id,a.consumes_on_close,operation,ids,idx,false);idx:=idx+4;
    effects:=effects||jsonb_build_array(jsonb_build_object('reservation_id',v.id,'result',a.result,'policy_snapshot',a.policy_snapshot,'right',e));
    update core.reservations set state='completed',version=version+1 where org_id=org and id=v.id;
   end loop;
   insert into core.attendance_closures(id,org_id,center_id,session_id,revision,closed_by,closed_at,plan_snapshot,rights_snapshot,earnings_snapshot)
    values(private.new_id(ids,idx),org,center,s.id,1,person,clock_timestamp(),jsonb_build_object('id',plan->'id','name',plan->'name','financial_mode',case when plan->>'name'='starter' then 'starter_no_earning' else 'agreement_earning' end,'captured_at',clock_timestamp()),effects,finance_snapshot);
   if finance_snapshot is not null then perform private.lesson_finance_write(org,s.id,private.new_id(ids,idx),finance_snapshot,operation,ids,idx+10);end if;
   update core.sessions set attendance_state='closed',state='occurred',version=version+1 where org_id=org and id=s.id returning version into ver;
  elsif op in('attendance_correct_preview_v1','attendance_correct_apply_v1') then
   select * into last_cl from core.attendance_closures q where q.org_id=org and q.session_id=s.id order by q.revision desc limit 1;
   if s.attendance_state<>'closed' or last_cl.id is null then perform private.fail('INVALID_STATE_TRANSITION');end if;
   if last_cl.plan_snapshot->>'financial_mode'='agreement_earning' then
    perform private.require_feature(org,'F20');finance_snapshot:=last_cl.earnings_snapshot;
    if finance_snapshot is null then perform private.fail('INTEGRITY_VIOLATION');end if;
   elsif last_cl.plan_snapshot->>'financial_mode' is distinct from 'starter_no_earning' then perform private.fail('POLICY_NOT_CONFIGURED');end if;
   if op='attendance_correct_preview_v1' then request_data:=r;end if;
   if finance_snapshot is not null then finance_snapshot:=private.lesson_finance_correction(finance_snapshot,request_data);end if;
   if length(btrim(request_data->>'reason'))=0 or (jsonb_array_length(request_data->'corrections')=0 and not(request_data ? 'performed')) or exists(select 1 from jsonb_array_elements(request_data->'corrections') x group by x->>'reservation_id' having count(*)>1) then perform private.fail('VALIDATION_FAILED');end if;
   for e in select x from jsonb_array_elements(request_data->'corrections') x loop
    select * into v from core.reservations q where q.org_id=org and q.id=(e->>'reservation_id')::uuid and q.session_id=s.id and q.state='completed';
    if not found then perform private.fail('NOT_FOUND');end if;
    if e->>'result'='unmarked' or (e->>'result'='blocked' and e->>'reason' is null) then perform private.fail('VALIDATION_FAILED');end if;
    if e->>'result'='blocked' and private.lesson_protected(org,v.id,e->>'reason') then perform private.fail('FORBIDDEN');end if;
   end loop;
   if op='attendance_correct_preview_v1' then
    primary_id:=private.new_id(ids,2);token:=aux->>'token';dep:=private.attendance_correction_dependencies(org,center,account,s.id);
    select coalesce(jsonb_agg(jsonb_build_object('entity',jsonb_build_object('type','reservations','id',x->'reservation_id'),
     'action',case when private.lesson_consumes(org,(x->>'reservation_id')::uuid,x->>'result',a.policy_snapshot) then 'consume' else 'release' end,
     'quantity',coalesce((select q.quantity from core.entitlement_allocations q where q.org_id=org and q.reservation_id=a.reservation_id order by q.created_at desc,q.id desc limit 1),(select q.quantity from core.credit_deficits q where q.org_id=org and q.reservation_id=a.reservation_id order by q.created_at desc,q.id desc limit 1),0),'reason',request_data->'reason')),'[]'::jsonb) into effects
     from jsonb_array_elements(request_data->'corrections') x join core.attendance_entries a on a.org_id=org and a.reservation_id=(x->>'reservation_id')::uuid;
    if finance_snapshot is not null then
     for finance_row in select x from jsonb_array_elements(finance_snapshot) x loop
      select private.lesson_finance_amount(org,finance_row,request_data->'corrections')-coalesce(sum(case when q.direction='add' then q.amount_minor else -q.amount_minor end),0) into finance_delta
      from core.earnings q where q.org_id=org and q.center_id=s.center_id and q.session_id=s.id and q.person_id=(finance_row->>'person_id')::uuid;
      if finance_delta<>0 then effects:=effects||jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','people','id',finance_row->'person_id'),'action',case when finance_delta>0 then 'create' else 'reverse' end,'amount_minor',abs(finance_delta)::text,'currency',finance_row#>>'{terms,currency}','reason',request_data->'reason'));end if;
     end loop;
    end if;
    scope_hash:=md5((r-'request_id')::text);
    result:=jsonb_build_object('id',primary_id,'token',token,'scope_hash',scope_hash,'dependencies',dep,'effects',effects,'blockers','[]'::jsonb,'expires_at',clock_timestamp()+interval '15 minutes');
    insert into core.previews(id,org_id,actor_account_id,operation,scope_hash,dependencies,result,state) values(primary_id,org,account,'attendance_correct_apply_v1',scope_hash,dep,result-'token','current');
    insert into private.preview_payloads(preview_id,payload,expires_at,token_hash) values(primary_id,jsonb_build_object('center_id',center,'request',r,'correction_dependencies_version',2),(result->>'expires_at')::timestamptz,encode(extensions.digest(token,'sha256'),'hex'));
    return jsonb_build_object('data',result,'primary_id',primary_id,'subject','previews');
   end if;
   effects:='[]'::jsonb;
   for row_data in select x from jsonb_array_elements(request_data->'corrections') x loop
    select * into v from core.reservations q where q.org_id=org and q.id=(row_data->>'reservation_id')::uuid for update;
    select * into a from core.attendance_entries q where q.org_id=org and q.reservation_id=v.id for update;
    consumes:=private.lesson_consumes(org,v.id,row_data->>'result',a.policy_snapshot);
    e:=private.lesson_right(org,v.id,consumes,operation,ids,idx,true);idx:=idx+4;
    effects:=effects||jsonb_build_array(jsonb_build_object('reservation_id',v.id,'before_result',a.result,'result',row_data->>'result','policy_snapshot',a.policy_snapshot,'right',e));
    update core.attendance_entries set result=row_data->>'result',blocked_reason=case when row_data->>'result'='blocked' then row_data->>'reason' end,consumes_on_close=consumes,version=version+1 where org_id=org and id=a.id;
    update core.reservations set version=version+1 where org_id=org and id=v.id;
   end loop;
   insert into core.attendance_closures(id,org_id,center_id,session_id,revision,closed_by,closed_at,corrects_id,reason,plan_snapshot,rights_snapshot,earnings_snapshot)
    values(private.new_id(ids,idx),org,center,s.id,last_cl.revision+1,person,clock_timestamp(),last_cl.id,request_data->>'reason',last_cl.plan_snapshot,effects,finance_snapshot);
   update core.sessions set version=version+1 where org_id=org and id=s.id returning version into ver;
   if finance_snapshot is not null then perform private.lesson_finance_write(org,s.id,private.new_id(ids,idx),finance_snapshot,operation,ids,idx+10);end if;
   update core.previews set state='applied',version=version+1 where org_id=org and id=pv.id;
  else perform private.fail('NOT_FOUND');end if;
 end if;
 result:=jsonb_build_object('operation_id',operation,'primary_id',primary_id,'version',ver,'replayed',false,'related','[]'::jsonb);
 return jsonb_build_object('data',result,'primary_id',primary_id,'subject',subject,'audit',jsonb_build_object('request',coalesce(request_data,r),'protected_obligations',affected,'right_effects',effects));
end$function$;
