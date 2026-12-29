CREATE OR REPLACE FUNCTION private.p07_boundary(org uuid, sub_id uuid, operation_id uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.saas_subscriptions;c core.saas_change_requests;p core.saas_plan_versions;owner uuid;changed bool:=false;at timestamptz:=clock_timestamp();
begin
 if not exists(select 1 from core.organizations where id=org and state='active') then return jsonb_build_object('type','saas_subscriptions','id',sub_id);end if;
 select * into s from core.saas_subscriptions where org_id=org and id=sub_id for update;if s.id is null then perform private.fail('NOT_FOUND');end if;
 select * into c from core.saas_change_requests where org_id=org and source_plan_id is null and state='scheduled' and effective_at<=at order by effective_at,id limit 1 for update;
 if c.id is not null then
  select * into p from core.saas_plan_versions where id=c.target_plan_id;
  if p.name<>'business' and not exists(select 1 from core.centers where org_id=org and id=c.kept_center_id and state='active') then perform private.fail('VALIDATION_FAILED');end if;
  if p.name='starter' then perform private.starter_boundary_scope(org,c.kept_center_id,(select scope from private.starter_change_scopes where change_id=c.id));end if;
  update core.saas_subscriptions set plan_version_id=c.target_plan_id,version=version+1 where id=s.id;
  insert into private.p07_subscription_scope(subscription_id,kept_center_id) values(s.id,c.kept_center_id) on conflict(subscription_id) do update set kept_center_id=excluded.kept_center_id;
  update private.p07_subscription_scope set starter_scope=case when p.name='starter' then (select scope from private.starter_change_scopes where change_id=c.id) else null end where subscription_id=s.id;
  update core.saas_change_requests set state='applied',version=version+1 where id=c.id;changed:=true;
 end if;
 if s.period_end<=at and s.state<>'pending_payment' then
  if not s.cancel_at_period_end and private.p07_renew(org,s.id,operation_id) then
   select * into s from core.saas_subscriptions where id=s.id;changed:=true;
  end if;
 end if;
 if s.period_end<=at and s.state<>'pending_payment' then
  update core.saas_subscriptions set state=case when cancel_at_period_end or state='ended' then 'ended' when at<coalesce(grace_until,period_end+interval '7 days') then 'grace' else 'suspended' end,version=version+1 where id=s.id and state is distinct from case when cancel_at_period_end or state='ended' then 'ended' when at<coalesce(grace_until,period_end+interval '7 days') then 'grace' else 'suspended' end;
  changed:=changed or found;
 end if;
 if changed then
  select owner_person_id into owner from core.organizations where id=org;
  insert into core.audit_events(id,org_id,action,subject_table,subject_id,operation_id,diff) values(private.new_id(ids,4),org,'subscription_boundary_apply_v1','saas_subscriptions',s.id,operation_id,jsonb_build_object('old_plan_id',s.plan_version_id,'change_id',c.id,'period_end',s.period_end));
  insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload) values(private.new_id(ids,5),org,owner,'subscription_boundary_apply_v1',s.id,jsonb_build_object('template_key','subscription_boundary_apply_v1','subject',jsonb_build_object('type','saas_subscriptions','id',s.id)));
  insert into core.outbox_jobs(id,org_id,notification_id,kind,dedupe_key,state,attempts,next_attempt_at) values(private.new_id(ids,6),org,private.new_id(ids,5),'in_app',operation_id::text,'pending',0,at);
 end if;
 return jsonb_build_object('type','saas_subscriptions','id',s.id);
end$function$;
