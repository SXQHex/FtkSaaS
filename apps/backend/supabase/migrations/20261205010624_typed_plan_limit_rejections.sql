begin;

create function private.fail_plan_limit(limit_key text, usage_value bigint default null, threshold_value bigint default null)
returns void language plpgsql security invoker set search_path='' as $$
begin
 raise exception using errcode='P0001',message='PLAN_LIMIT_REACHED',
  detail='ftk_plan_limit:'||jsonb_strip_nulls(jsonb_build_object(
   'key',limit_key,'usage',usage_value,'threshold',threshold_value))::text;
end$$;

-- Rebuild the projection from known fields. PostgreSQL DETAIL is never returned.
create function private.plan_limit_rejection(detail text, include_values boolean)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare
 payload jsonb;
 limit_key text;
 unit_name text;
 usage_value numeric;
 threshold_value numeric;
begin
 if detail is null or length(detail)>256 or not starts_with(detail,'ftk_plan_limit:') then return null;end if;
 begin
  payload:=substr(detail,length('ftk_plan_limit:')+1)::jsonb;
 exception when invalid_text_representation or numeric_value_out_of_range then return null;
 end;
 if jsonb_typeof(payload) is distinct from 'object' then return null;end if;
 limit_key:=payload->>'key';
 case
  when limit_key in ('active_students','centers','rooms','disciplines','instructors') then unit_name:='count';
  when limit_key='max_export_bytes' then unit_name:='bytes';
  when limit_key='freeze_days' then unit_name:='days';
  when limit_key='retained_resources' then return jsonb_build_object('key',limit_key);
  else return null;
 end case;
 if include_values then
  if jsonb_typeof(payload->'usage')='number' then usage_value:=(payload->>'usage')::numeric;end if;
  if jsonb_typeof(payload->'threshold')='number' then threshold_value:=(payload->>'threshold')::numeric;end if;
 end if;
 return jsonb_strip_nulls(jsonb_build_object('key',limit_key,'unit',unit_name,
  'usage',case when usage_value between 0 and 9007199254740991 and usage_value=trunc(usage_value) then usage_value::bigint end,
  'threshold',case when threshold_value between 0 and 9007199254740991 and threshold_value=trunc(threshold_value) then threshold_value::bigint end));
end$$;

create function private.assert_starter_instructor_slot(p_org uuid,p_target uuid)
returns void language plpgsql stable security invoker set search_path='' as $$
declare usage_count bigint;
begin
 select count(distinct a.person_id) into usage_count from core.role_assignments a
 where a.org_id=p_org and a.role='instructor' and a.state='active' and a.person_id<>p_target
  and private.starter_selected(p_org,'instructor',a.person_id);
 if usage_count>0 then perform private.fail_plan_limit('instructors',usage_count,1);end if;
end$$;

revoke all on function private.fail_plan_limit(text,bigint,bigint),
 private.plan_limit_rejection(text,boolean),private.assert_starter_instructor_slot(uuid,uuid) from public,anon,authenticated;
grant execute on function private.fail_plan_limit(text,bigint,bigint),
 private.plan_limit_rejection(text,boolean),private.assert_starter_instructor_slot(uuid,uuid) to service_role;

alter table private.p06_jobs add column plan_limit jsonb;

do $patch$
declare
 body text;
 target text;
 previous text;
 replacement text;
 patch text[];
 patched_bodies jsonb:='{}'::jsonb;
 changes text[][]:=array[
  array['private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
   $old$state_name text;count_n int;$old$,
   $new$state_name text;count_n int;limit_detail text;rejected_limit jsonb;limit_authorized boolean:=false;$new$],
  array['private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
   $old$ else perform private.fail('FORBIDDEN');
 end if;

 if p_operation='file_upload_complete_v1' and p_aux->>'phase'='storage_context' then$old$,
   $new$ else perform private.fail('FORBIDDEN');
 end if;
 limit_authorized:=true;

 if p_operation='file_upload_complete_v1' and p_aux->>'phase'='storage_context' then$new$],
  array['private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
   $old$  if (select count(*) from core.centers where org_id=org and state='active')>=limit_n then perform private.fail('PLAN_LIMIT_REACHED');end if;$old$,
   $new$  select count(*) into amount from core.centers where org_id=org and state='active';
  if amount>=limit_n then perform private.fail_plan_limit('centers',amount,limit_n);end if;$new$],
  array['private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',
   $old$ return jsonb_build_object('ok',false,'error',jsonb_build_object('code',state_name,'retryable',state_name in ('TEMPORARY_FAILURE','OPERATION_IN_PROGRESS'),'trace_id',trace));$old$,
   $new$ if state_name='PLAN_LIMIT_REACHED' and (limit_authorized or person=owner
  or (cm and perm_code in ('center.manage','schedule.manage','person.manage','person.activate',
   'product.manage','entitlement.correct','sale.write','finance.collect','finance.refund',
   'event.manage','event.close','attendance.correct','attendance.block'))) then
  get stacked diagnostics limit_detail=PG_EXCEPTION_DETAIL;
  rejected_limit:=private.plan_limit_rejection(limit_detail,false);
  -- Only subscription readers see organization totals. Scoped CSV and freeze
  -- decisions may publish the values already authorized by those commands.
  if rejected_limit is not null and (person=owner
   or (limit_authorized and rejected_limit->>'key' in ('max_export_bytes','freeze_days'))) then
   rejected_limit:=private.plan_limit_rejection(limit_detail,true);
  end if;
 end if;
 return jsonb_build_object('ok',false,'error',jsonb_build_object('code',state_name,
  'retryable',state_name in ('TEMPORARY_FAILURE','OPERATION_IN_PROGRESS'),'trace_id',trace)
  ||case when rejected_limit is not null then jsonb_build_object('plan_limit',rejected_limit) else '{}'::jsonb end);$new$],
  array['private.execute_people_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,text)',
   $old$   if private.starter_student_count(org)>=limit_n then perform private.fail('PLAN_LIMIT_REACHED');end if;$old$,
   $new$   select private.starter_student_count(org) into student_usage;
   if student_usage>=limit_n then perform private.fail_plan_limit('active_students',student_usage,limit_n);end if;$new$],
  array['private.execute_people_operation(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb,boolean,boolean,uuid,text)',
   $old$declare
 idx int:=20;$old$,
   $new$declare
 student_usage bigint;
 idx int:=20;$new$],
  array['private.p04_command(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[])',
   $old$declare l core.leads;$old$,
   $new$declare student_usage bigint;l core.leads;$new$],
  array['private.p04_command(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[])',
   $old$   if (select count(distinct person_id) from private.person_center_relationships where org_id=org and kind='student' and state='active')>=limit_n then perform private.fail('PLAN_LIMIT_REACHED');end if;$old$,
   $new$   select count(distinct person_id) into student_usage from private.person_center_relationships
   where org_id=org and kind='student' and state='active';
   if student_usage>=limit_n then perform private.fail_plan_limit('active_students',student_usage,limit_n);end if;$new$],
  array['private.starter_resource_guard()',
   $old$ if n>=limit_n then perform private.fail('PLAN_LIMIT_REACHED');end if;$old$,
   $new$ if n>=limit_n then
  perform private.fail_plan_limit(case kind when 'student' then 'active_students' else kind||'s' end,n,limit_n);
 end if;$new$],
  array['private.starter_request_guard(text,jsonb,uuid)',
   $old$and not (op='discipline_save_v1' and r->>'state'='inactive') then perform private.fail('PLAN_LIMIT_REACHED');end if;$old$,
   $new$and not (op='discipline_save_v1' and r->>'state'='inactive') then perform private.fail_plan_limit('retained_resources');end if;$new$],
  array['private.starter_request_guard(text,jsonb,uuid)',
   $old$  if exists(select 1 from core.role_assignments a where a.org_id=org and a.role='instructor' and a.state='active' and a.person_id<>(r->>'person_id')::uuid and private.starter_selected(org,'instructor',a.person_id)) then perform private.fail('PLAN_LIMIT_REACHED');end if;$old$,
   $new$  perform private.assert_starter_instructor_slot(org,(r->>'person_id')::uuid);$new$],
  array['private.starter_claim_instructor(uuid,uuid,uuid)',
   $old$ if exists(select 1 from core.role_assignments a where a.org_id=org and a.role='instructor' and a.state='active' and a.person_id<>target and private.starter_selected(org,'instructor',a.person_id)) then perform private.fail('PLAN_LIMIT_REACHED');end if;$old$,
   $new$ perform private.assert_starter_instructor_slot(org,target);$new$],
  array['private.starter_role_guard()',
   $old$  if exists(select 1 from core.role_assignments a where a.org_id=new.org_id and a.role='instructor' and a.state='active' and a.person_id<>new.person_id and private.starter_selected(new.org_id,'instructor',a.person_id)) then perform private.fail('PLAN_LIMIT_REACHED');end if;$old$,
   $new$  perform private.assert_starter_instructor_slot(new.org_id,new.person_id);$new$],
  array['private.starter_basic_crm_request(text,jsonb,uuid)',
   $old$perform private.fail('PLAN_LIMIT_REACHED');$old$,
   $new$perform private.fail_plan_limit('retained_resources');$new$],
  array['private.audit_center_csv(jsonb,uuid,uuid)',
   $old$perform private.fail('PLAN_LIMIT_REACHED');$old$,
   $new$perform private.fail_plan_limit('max_export_bytes',octet_length(csv),byte_limit);$new$],
  array['private.p02_freeze(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)',
   $old$days int;remaining_days int;$old$,
   $new$days int;remaining_days int;requested_total bigint;max_days int;$new$],
  array['private.p02_freeze(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)',
   $old$  if p.freeze_terms->>'max_days' is not null and days+coalesce((select sum((coalesce(q.actual_end,q.planned_end) at time zone s.timezone)::date-(q.starts_at at time zone s.timezone)::date) from core.freezes q where q.org_id=org and q.sale_id=s.id and q.state<>'cancelled'),0)>(p.freeze_terms->>'max_days')::int then perform private.fail('PLAN_LIMIT_REACHED');end if;$old$,
   $new$  max_days:=(p.freeze_terms->>'max_days')::int;
  if max_days is not null then
   select days+coalesce(sum((coalesce(q.actual_end,q.planned_end) at time zone s.timezone)::date
    -(q.starts_at at time zone s.timezone)::date),0) into requested_total
   from core.freezes q where q.org_id=org and q.sale_id=s.id and q.state<>'cancelled';
   if requested_total>max_days then perform private.fail_plan_limit('freeze_days',requested_total,max_days);end if;
  end if;$new$],
  array['private.report_csv_bytes(jsonb,text[],text,bigint)',
   $old$if bytes_used > max_bytes then perform private.fail('PLAN_LIMIT_REACHED'); end if;$old$,
   $new$if bytes_used > max_bytes then perform private.fail_plan_limit('max_export_bytes',null,max_bytes); end if;$new$],
  array['private.p06_worker_execute(text,jsonb,uuid[])',
   $old$out_result jsonb;code text;idx int:=100;$old$,
   $new$out_result jsonb;code text;limit_detail text;rejected_limit jsonb;idx int:=100;$new$],
  array['private.p06_worker_execute(text,jsonb,uuid[])',
   $old$safe_error_code=null,result=out_result,payload_hash=payload_digest$old$,
   $new$safe_error_code=null,plan_limit=null,result=out_result,payload_hash=payload_digest$new$],
  array['private.p06_worker_execute(text,jsonb,uuid[])',
   $old$'BILLING_OPERATION_RESTRICTED','PREVIEW_STALE') then SQLERRM else 'INTEGRITY_VIOLATION' end;end;$old$,
   $new$'BILLING_OPERATION_RESTRICTED','PREVIEW_STALE') then SQLERRM else 'INTEGRITY_VIOLATION' end;
  if op='report_build_v1' and code='PLAN_LIMIT_REACHED' then
   get stacked diagnostics limit_detail=PG_EXCEPTION_DETAIL;
   rejected_limit:=private.plan_limit_rejection(limit_detail,true);
  end if;
 end;$new$],
  array['private.p06_worker_execute(text,jsonb,uuid[])',
   $old$ update private.p06_jobs set safe_error_code=code where job_id=j.id;$old$,
   $new$ update private.p06_jobs set safe_error_code=code,plan_limit=rejected_limit where job_id=j.id;$new$],
  array['private.p06_worker_execute(text,jsonb,uuid[])',
   $old$ return jsonb_build_object('ok',false,'error',jsonb_build_object('code',code,'retryable',j.attempts<3,'trace_id',private.new_id(ids,1)));$old$,
   $new$ return jsonb_build_object('ok',false,'error',jsonb_build_object('code',code,'retryable',j.attempts<3,'trace_id',private.new_id(ids,1))
  ||case when rejected_limit is not null then jsonb_build_object('plan_limit',rejected_limit) else '{}'::jsonb end);$new$],
  array['private.p06_tracking(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[])',
   $old$'safe_error_code',j.safe_error_code);pid:=q.id;$old$,
   $new$'safe_error_code',j.safe_error_code);pid:=q.id;
  if j.safe_error_code='PLAN_LIMIT_REACHED' and j.plan_limit is not null then
   data:=data||jsonb_build_object('plan_limit',j.plan_limit);
  end if;$new$]
 ];
begin
 foreach patch slice 1 in array changes loop
  target:=patch[1];previous:=patch[2];replacement:=patch[3];
  body:=coalesce(patched_bodies->>target,pg_get_functiondef(target::regprocedure));
  if cardinality(string_to_array(body,previous))<>(case when target like 'private.report_csv_bytes(%' then 3 else 2 end) then
   raise exception 'Plan limit source anchor drift for %: %',target,left(previous,72);
  end if;
  patched_bodies:=patched_bodies||jsonb_build_object(target,replace(body,previous,replacement));
 end loop;
 for body in select value from jsonb_each_text(patched_bodies) loop
  execute body;
 end loop;
end$patch$;

commit;
