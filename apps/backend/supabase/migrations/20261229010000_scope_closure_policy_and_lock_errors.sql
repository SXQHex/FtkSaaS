begin;
-- A closure or deletion preview is bound to the records the command decides on and to the money
-- still owed. Hashing every row timed out for large organizations and went stale after any booking.
-- The booking counts in lifecycle_impact describe the moment of the preview.
create or replace function private.p07_lifecycle_snapshot(org uuid,account uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select case when $1 is null then jsonb_build_object(
  'account',(select to_jsonb(a) from core.accounts a where a.id=$2),
  'links',(select coalesce(jsonb_agg(to_jsonb(l) order by l.id),'[]') from core.account_links l where l.account_id=$2),
  'owned_organizations',(select coalesce(jsonb_agg(to_jsonb(o) order by o.id),'[]') from core.organizations o where exists(select 1 from core.account_links l where l.account_id=$2 and l.org_id=o.id and l.person_id=o.owner_person_id)))
 else jsonb_build_object(
  'organization',(select to_jsonb(o) from core.organizations o where o.id=$1),
  'centers',(select coalesce(jsonb_agg(to_jsonb(c) order by c.id),'[]') from core.centers c where c.org_id=$1),
  'links',(select coalesce(jsonb_agg(to_jsonb(l) order by l.id),'[]') from core.account_links l where l.org_id=$1 and l.account_id=$2),
  'subscriptions',(select coalesce(jsonb_agg(to_jsonb(s) order by s.id),'[]') from core.saas_subscriptions s where s.org_id=$1),
  'changes',(select coalesce(jsonb_agg(to_jsonb(c) order by c.id),'[]') from core.saas_change_requests c where c.org_id=$1),
  'debts',(select jsonb_agg(x order by x.currency) from (select f.currency,count(*),sum(f.remaining_minor) from private.debt_balance_facts f where f.org_id=$1 and f.remaining_minor>0 group by f.currency) x),
  'credits',(select jsonb_agg(x order by x.currency,x.kind) from (select m.currency,m.kind,count(*),sum(m.amount_minor) from core.student_credit_movements m where m.org_id=$1 group by m.currency,m.kind) x),
  'earnings',(select jsonb_agg(x order by x.currency) from (select e.currency,count(*),sum(e.amount_minor) from core.earnings e where e.org_id=$1 group by e.currency) x))
 end
$$;

-- A policy preview depends on the reservations it affects and on their people. The affected list
-- is part of the proof, so a reservation that becomes affected later still makes it stale.
drop function private.lesson_dependencies(uuid,uuid,uuid,jsonb,uuid);
create function private.lesson_dependencies(org uuid,center uuid,account uuid,change jsonb default null,session uuid default null,affected jsonb default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
#variable_conflict use_variable
declare hashes jsonb:='{}';h text;versions jsonb;source record;persons uuid[];sales uuid[];actors uuid[];
begin
 if session is not null then
  persons:=array(select distinct v.person_id from core.reservations v where v.org_id=org and v.session_id=session);
 else
  affected:=coalesce(affected,private.lesson_affected(org,center,change));
  persons:=case when change->>'kind'='negative_limit' then array[(change->>'person_id')::uuid]
   else array(select distinct (x->>'person_id')::uuid from jsonb_array_elements(affected) x) end;
 end if;
 sales:=array(select s.id from core.sales s where s.org_id=org and s.person_id=any(persons));
 actors:=array(select l.person_id from core.account_links l where l.org_id=org and l.account_id=account and l.state='active');
 for source in select * from (values
  ('policy_versions','(q.scope_center_id is null or $4 is null or q.scope_center_id=$4) and (q.key in(''negative_default'',''negative_upper'',''debt_participation'',''participation_block_credit'',''debt_booking'') or q.key=$8->>''key'')'),
  ('saas_subscriptions','true'),('people','q.id=any($2)'),
  ('reservations','case when $7 is null then q.person_id=any($2) and ($4 is null or q.center_id=$4) else q.session_id=$7 end'),
  ('credit_deficits','q.person_id=any($2) and ($4 is null or q.center_id=$4)'),
  ('negative_limit_overrides','q.person_id=any($2) and ($4 is null or q.center_id=$4)'),
  ('attendance_entries','q.reservation_id in(select v.id from core.reservations v where v.org_id=$1 and v.session_id=$7)'),
  ('attendance_closures','q.session_id=$7'),
  ('sales','q.id=any($3)'),('entitlement_accounts','q.sale_id=any($3)'),('entitlement_allocations','q.sale_id=any($3)'),
  ('quota_buckets','q.sale_id=any($3)'),('freezes','q.sale_id=any($3)'),
  ('product_versions','q.id in(select s.product_version_id from core.sales s where s.org_id=$1 and s.id=any($3))'),
  ('debts','q.person_id=any($2)'),
  ('account_links','q.account_id=$5'),('role_assignments','q.person_id=any($6)'),('permission_overrides','q.person_id=any($6)')
 ) x(name,scope) loop
  execute format('select md5(coalesce(string_agg(to_jsonb(q)::text,'''' order by q.id),'''')) from core.%I q where q.org_id=$1 and %s',source.name,source.scope)
   into h using org,persons,sales,center,account,actors,session,change;
  hashes:=hashes||jsonb_build_object(source.name,h);
 end loop;
 select md5(coalesce(jsonb_agg(jsonb_build_object('id',d.id,'remaining',private.debt_remaining(org,d.id)) order by d.id)::text,'')) into h
 from core.debts d where d.org_id=org and d.person_id=any(persons);
 hashes:=hashes||jsonb_build_object('debt_remainders',h,'affected',md5(affected::text));
 select md5(coalesce(jsonb_agg(jsonb_build_object('center',c.id,'active',private.lesson_policy_ids(org,c.id)) order by c.id)::text,'')) into h
 from core.centers c where c.org_id=org and (center is null or c.id=center);
 hashes:=hashes||jsonb_build_object('active_policy_versions',h);
 if session is not null then
  select jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','sessions','id',s.id),'version',s.version)) into versions from core.sessions s where s.org_id=org and s.id=session;
 end if;
 return jsonb_build_object('versions',coalesce(versions,'[]'::jsonb),'policy_hashes',jsonb_build_array(md5(hashes::text)),'permission_hash',md5(jsonb_build_object('actor',account,'roles',hashes->'role_assignments','links',hashes->'account_links','grants',hashes->'permission_overrides')::text));
end$$;

revoke all on function private.lesson_dependencies(uuid,uuid,uuid,jsonb,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.lesson_dependencies(uuid,uuid,uuid,jsonb,uuid,jsonb) to service_role;

-- Payment dates, and lock conflicts that may be retried because nothing was written.
do $edit$
declare edit record;src text;fn regprocedure;
 conflict text:=$x$SQLSTATE in ('40001','40P01','55P03')$x$;
begin
 for edit in select * from (values
  -- One pass over the balances instead of one lookup per debt.
  ('p07_lifecycle_impact','from core.debts d where d.org_id=$1 and private.debt_remaining($1,d.id)>0','from private.debt_balance_facts f where f.org_id=$1 and f.remaining_minor>0',1),
  ('lesson_dispatch','dep:=private.lesson_dependencies(org,center,account,change);','dep:=private.lesson_dependencies(org,center,account,change,null,affected);',1),
  ('execute_operation',$old$ when 'saas_payment_submit_v1','saas_payment_verify_v1' then
$old$,$new$ when 'saas_payment_submit_v1','saas_payment_verify_v1' then
  -- Five minutes absorbs a client clock that runs ahead, as in private.record_collection.
  if (r->>'occurred_at')::timestamptz>clock_timestamp()+interval '5 minutes' then perform private.fail('VALIDATION_FAILED');end if;
$new$,1),
  ('p04_public',$old$'retryable',false,'trace_id',trace));
end$old$,'''retryable'','||conflict||$new$,'trace_id',trace));
end$new$,1),
  ('crm_intake_submit',$old$'retryable',false,'trace_id',trace));
end$old$,'''retryable'','||conflict||$new$,'trace_id',trace));
end$new$,1),
  ('account_session_location_record',$old$ if SQLSTATE<>'P0001' then$old$,' if '||conflict||$new$ then state_name:='TEMPORARY_FAILURE';
 elsif SQLSTATE<>'P0001' then$new$,1),
  -- The nested sale already reports its own lock conflict as TEMPORARY_FAILURE.
  ('p02_sale',$old$    if SQLSTATE='54000' and SQLERRM='UUID_BANK_EXHAUSTED' then raise;end if;$old$,
   $new$    if SQLSTATE='54000' and SQLERRM='UUID_BANK_EXHAUSTED' or SQLSTATE='P0001' and SQLERRM='TEMPORARY_FAILURE' or $new$||conflict||' then raise;end if;',1),
  ('p07_worker_execute',$old$'code',code,'retryable',false,$old$,$new$'code',code,'retryable',code='TEMPORARY_FAILURE',$new$,1),
  ('p07_worker_execute',$old$'retryable',code='OPERATION_IN_PROGRESS'$old$,$new$'retryable',code in ('TEMPORARY_FAILURE','OPERATION_IN_PROGRESS')$new$,1),
  ('p04_public','then SQLERRM else ','then SQLERRM when '||conflict||$new$ then 'TEMPORARY_FAILURE' else $new$,1),
  ('crm_intake_submit','then SQLERRM else ','then SQLERRM when '||conflict||$new$ then 'TEMPORARY_FAILURE' else $new$,1),
  ('p05_worker_execute','then SQLERRM else ','then SQLERRM when '||conflict||$new$ then 'TEMPORARY_FAILURE' else $new$,1),
  ('p06_worker_execute',$old$'PREVIEW_STALE') then SQLERRM else $old$,$new$'PREVIEW_STALE') then SQLERRM when $new$||conflict||$new$ then 'TEMPORARY_FAILURE' else $new$,1),
  ('p07_worker_execute','then SQLERRM else ','then SQLERRM when '||conflict||$new$ then 'TEMPORARY_FAILURE' else $new$,2),
  ('p07_privacy_execute','then SQLERRM else ','then SQLERRM when '||conflict||$new$ then 'TEMPORARY_FAILURE' else $new$,1)
 ) x(name,prior,replacement,occurrences) loop
  select p.oid into strict fn from pg_catalog.pg_proc p where p.pronamespace='private'::regnamespace and p.proname=edit.name;
  src:=pg_get_functiondef(fn);
  if array_length(string_to_array(src,edit.prior),1)<>edit.occurrences+1 then raise exception 'Unexpected source in %: %',fn,left(edit.prior,70);end if;
  execute replace(src,edit.prior,edit.replacement);
 end loop;
end$edit$;
commit;
