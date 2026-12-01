begin;

create index lesson_deficit_by_deficit on private.lesson_deficit_movements(org_id,deficit_id);

create index settlement_by_source_sale on private.settlement_movements(org_id,source_sale_id) where source_sale_id is not null;

create index settlement_allocation_by_movement on private.settlement_allocations(org_id,movement_id);

do $migration$
declare
 source text:=pg_get_functiondef('private.attendance_correction_dependencies'::regproc);
 prior text;
begin
 prior:=$prior$where e.org_id=target_org and e.session_id=target_session$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected attendance_correction_dependencies definition';
 end if;
 source:=replace(source,prior,$updated$where e.org_id=target_org and e.center_id=target_center and e.session_id=target_session$updated$);
 prior:=$prior$where a.org_id=target_org and a.earning_id in (select id from earnings)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected attendance_correction_dependencies definition';
 end if;
 source:=replace(source,prior,$updated$where a.org_id=target_org and a.center_id=target_center and a.earning_id in (select id from earnings)$updated$);
 execute source;
end $migration$;

CREATE OR REPLACE FUNCTION private.lesson_finance_write(org uuid, session uuid, closure uuid, snapshot jsonb, op uuid, ids uuid[], offset_i integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare d jsonb;amount bigint;old_total bigint;prior uuid;idx int:=offset_i;lesson_center uuid;
 frozen_results jsonb;eligible bigint;blocked bigint;
begin
 select s.center_id into lesson_center from core.sessions s where s.org_id=org and s.id=session;
 for d in select x from jsonb_array_elements(snapshot) x loop
  amount:=private.lesson_finance_amount(org,d);
  select coalesce(sum(case when e.direction='add' then e.amount_minor else -e.amount_minor end),0) into old_total from core.earnings e where e.org_id=org and e.center_id=lesson_center and e.session_id=session and e.person_id=(d->>'person_id')::uuid;
  if amount=old_total then continue;end if;
  select e.id into prior from core.earnings e where e.org_id=org and e.center_id=lesson_center and e.session_id=session and e.person_id=(d->>'person_id')::uuid order by e.created_at desc,e.id desc limit 1;
  -- Partial corrections contain only changed reservations. Resolve the latest fact
  -- for each reservation once, up to and including the closure being paid.
  if frozen_results is null then
   select coalesce(jsonb_object_agg(last_fact.reservation,last_fact.fact),'{}') into frozen_results
   from (
    select distinct on (entry.fact->>'reservation_id') entry.fact->>'reservation_id' as reservation,entry.fact
    from core.attendance_closures target
    join core.attendance_closures history on history.org_id=target.org_id and history.session_id=target.session_id
     and history.revision<=target.revision
    cross join lateral jsonb_array_elements(history.rights_snapshot) with ordinality entry(fact,position)
    where target.org_id=org and target.session_id=session and target.id=closure and entry.fact->>'reservation_id' is not null
    order by entry.fact->>'reservation_id',history.revision desc,entry.position
   ) last_fact;
  end if;
  select count(*) filter(where coalesce((d->>'performed')::bool,false) and not (p->>'trial')::bool and facts->>'result'<>'blocked'
    and private.lesson_consumes(org,(p->>'reservation_id')::uuid,facts->>'result',facts->'policy_snapshot')),
    count(*) filter(where not (p->>'trial')::bool and facts->>'result'='blocked')
   into eligible,blocked from jsonb_array_elements(d->'participants') p
   cross join lateral (select frozen_results->(p->>'reservation_id') as facts) frozen;
  insert into core.earnings(id,org_id,center_id,person_id,session_id,agreement_id,amount_minor,currency,basis,previous_id,operation_id,direction,closure_id)
   values(private.new_id(ids,idx),org,lesson_center,(d->>'person_id')::uuid,session,(d->>'agreement_id')::uuid,abs(amount-old_total),d#>>'{terms,currency}',
   jsonb_build_object('source','lesson_agreement','currency',d#>>'{terms,currency}','quantity',eligible,'excluded_blocked',blocked,'agreement_id',d->'agreement_id'),
   prior,op,case when amount>old_total then 'add' else 'subtract' end,closure);idx:=idx+1;
 end loop;
end$function$;

do $migration$
declare
 source text:=pg_get_functiondef('private.lesson_dispatch'::regproc);
 prior text;
begin
 prior:=$prior$from core.earnings q where q.org_id=org and q.session_id=s.id$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected lesson_dispatch definition';
 end if;
 source:=replace(source,prior,$updated$from core.earnings q where q.org_id=org and q.center_id=s.center_id and q.session_id=s.id$updated$);
 execute source;
end $migration$;

commit;
