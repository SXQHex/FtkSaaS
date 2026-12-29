CREATE OR REPLACE FUNCTION private.set_right_state(org uuid, registration uuid, reservation uuid, consume boolean, op uuid, ids uuid[], offset_i integer, correction boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare a core.entitlement_allocations; old_move uuid;person uuid;at_time timestamptz; desired text;done_kind text;
begin
 select * into a from core.entitlement_allocations where org_id=org and (event_registration_id=registration or reservation_id=reservation) order by created_at desc,id desc limit 1 for update;
 if not found then
  perform private.lock_lesson_deficit(org,d.center_id,d.person_id,d.discipline_id)
  from core.credit_deficits d where d.org_id=org and d.reservation_id=reservation and d.state='reserved';
  update core.credit_deficits set state=case when consume then 'consumed' else 'released' end,version=version+1 where org_id=org and reservation_id=reservation and state='reserved';return;
 end if;
 perform 1 from core.entitlement_accounts where org_id=org and sale_id=a.sale_id for update;
 at_time:=private.allocation_time(a);desired:=case when consume then 'consumed' else 'released' end;
 if a.state=desired then return;end if;
 if registration is not null then select person_id into person from core.event_registrations where org_id=org and id=registration;
 else select person_id into person from core.reservations where org_id=org and id=reservation;end if;
 if a.state='consumed' then
  if not correction then perform private.fail('INVALID_STATE_TRANSITION');end if;
  select id into old_move from core.entitlement_movements m where m.org_id=org and m.sale_id=a.sale_id and m.kind='consume'
  and (m.event_registration_id=registration or m.reservation_id=reservation)
  and not exists(select 1 from core.entitlement_movements r where r.org_id=org and r.previous_id=m.id and r.kind='reverse') order by created_at desc,id desc limit 1;
  if old_move is null then perform private.fail('INTEGRITY_VIOLATION');end if;
  insert into core.entitlement_movements(id,org_id,sale_id,person_id,reservation_id,event_registration_id,kind,quantity,previous_id,operation_id)
   values(private.new_id(ids,offset_i),org,a.sale_id,person,reservation,registration,'reverse',a.quantity,old_move,op);
 end if;
 if a.state='released' and consume then
  if not correction then perform private.fail('INVALID_STATE_TRANSITION');end if;
  -- Historical correction preserves the already-authorized validity/scope; only pool/quota capacity is rechecked.
  if exists(select 1 from core.product_versions p join core.sales s on s.org_id=p.org_id and s.product_version_id=p.id where s.org_id=org and s.id=a.sale_id and p.kind='credits')
    and private.credit_available(org,a.sale_id)<a.quantity then perform private.fail('ENTITLEMENT_UNAVAILABLE');end if;
 end if;
 update core.entitlement_allocations set state=desired,version=version+1 where id=a.id;
 insert into core.entitlement_movements(id,org_id,sale_id,person_id,reservation_id,event_registration_id,kind,quantity,operation_id)
  values(private.new_id(ids,offset_i+1),org,a.sale_id,person,reservation,registration,case when consume then 'consume' else 'release' end,a.quantity,op);
 update core.entitlement_accounts set balance_version=balance_version+1,version=version+1 where org_id=org and sale_id=a.sale_id;
 perform private.ensure_quota(org,a.sale_id,at_time,private.new_id(ids,offset_i+2));
end$function$;
