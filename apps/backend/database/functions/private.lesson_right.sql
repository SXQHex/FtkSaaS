CREATE OR REPLACE FUNCTION private.lesson_right(org uuid, reservation uuid, consume boolean, op uuid, ids uuid[], offset_i integer, correction boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare a core.entitlement_allocations;d core.credit_deficits;desired text:=case when consume then 'consumed' else 'released' end;prior uuid;before_data jsonb;
begin
 perform private.starter_request_guard('reservation_cancel_v1',jsonb_build_object('reservation_id',reservation),org);
 select * into a from core.entitlement_allocations q where q.org_id=org and q.reservation_id=reservation order by q.created_at desc,q.id desc limit 1 for update;
 if found then
  before_data:=to_jsonb(a);perform private.set_right_state(org,null,reservation,consume,op,ids,offset_i,correction);
  return jsonb_build_object('kind','allocation','before',before_data,'after',(select to_jsonb(q) from core.entitlement_allocations q where q.org_id=org and q.id=a.id));
 end if;

 before_data:=private.p04_free_trial_right(org,reservation,consume);
 if before_data is not null then return before_data;end if;
 select * into d from core.credit_deficits q where q.org_id=org and q.reservation_id=reservation order by q.created_at desc,q.id desc limit 1 for update;
 if not found then perform private.fail('INTEGRITY_VIOLATION');end if;
 before_data:=to_jsonb(d);
 if d.state='settled' then perform private.fail('POLICY_NOT_CONFIGURED');end if; -- sale-settlement correction consumer is a separate dependency.
 if d.state<>desired then
  if d.state<>'reserved' and not correction then perform private.fail('INVALID_STATE_TRANSITION');end if;
  select m.id into prior from private.lesson_deficit_movements m where m.org_id=org and m.deficit_id=d.id order by m.created_at desc,m.id desc limit 1;
  insert into private.lesson_deficit_movements(id,org_id,reservation_id,deficit_id,from_state,to_state,quantity,operation_id,previous_id)
   values(private.new_id(ids,offset_i),org,reservation,d.id,d.state,desired,d.quantity,op,prior);
  update core.credit_deficits set state=desired,version=version+1 where org_id=org and id=d.id;
 end if;
 return jsonb_build_object('kind','deficit','before',before_data,'after',(select to_jsonb(q) from core.credit_deficits q where q.org_id=org and q.id=d.id));
end$function$;
