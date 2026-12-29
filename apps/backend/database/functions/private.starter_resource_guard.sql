CREATE OR REPLACE FUNCTION private.starter_resource_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare org uuid:=new.org_id;kind text;target uuid;limit_n int;n bigint;sc jsonb;sub uuid;col text;family text;
begin
 perform 1 from core.organizations where id=org for update;
 if private.current_plan_name(org) is distinct from 'starter' then return new;end if;
 if new.state<>'active' then return new;end if;
 if tg_op='UPDATE' and to_jsonb(new)-'version'-'name'-'capacity'=to_jsonb(old)-'version'-'name'-'capacity' then return new;end if;
 if tg_table_name='centers' then kind:='center';target:=new.id;limit_n:=1;
 elsif tg_table_name='rooms' then kind:='room';target:=new.id;limit_n:=1;
 elsif tg_table_name='disciplines' then kind:='discipline';target:=new.id;limit_n:=1;
 elsif tg_table_name='center_relationships' then
  if new.kind<>'student' then return new;end if;
  kind:='student';target:=new.person_id;limit_n:=100;
 else return new;end if;
 sc:=private.starter_scope(org);
 if kind='center' then select count(*) into n from core.centers r where r.org_id=org and r.state='active' and r.id<>new.id and private.center_accessible(org,r.id);
 elsif kind='room' then select count(*) into n from core.rooms r where r.org_id=org and r.state='active' and r.id<>new.id and private.starter_selected(org,kind,r.id) and private.center_accessible(org,r.center_id);
 elsif kind='discipline' then select count(*) into n from core.disciplines r where r.org_id=org and r.state='active' and r.id<>new.id and private.starter_selected(org,kind,r.id);
 else select count(distinct r.person_id) into n from private.person_center_relationships r where r.org_id=org and r.kind=kind and r.state='active' and r.person_id<>target and private.starter_selected(org,kind,r.person_id) and private.center_accessible(org,r.center_id);end if;
 if n>=limit_n then
  perform private.fail_plan_limit(case kind when 'student' then 'active_students' else kind||'s' end,n,limit_n);
 end if;
 if kind<>'discipline' and kind<>'center' then perform private.assert_center(org,new.center_id);end if;
 if sc is not null and kind<>'center' and not coalesce(private.starter_selected(org,kind,target),false) then
  -- Only new/explicitly reactivated rows can replace a vacant operational slot.
  if tg_op='UPDATE' and old.state='active' then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
  if kind='student' then
   select jsonb_set(sc,'{student_person_ids}',coalesce(jsonb_agg(value),'[]'::jsonb)||to_jsonb(target::text)) into sc from jsonb_array_elements_text(sc->'student_person_ids') x where value<>target::text and exists(select 1 from private.person_center_relationships q where q.org_id=org and q.person_id=value::uuid and q.kind='student' and q.state='active' and private.center_accessible(org,q.center_id));else sc:=jsonb_set(sc,array[kind||'_id'],to_jsonb(target::text));end if;
  select id into sub from core.saas_subscriptions where org_id=org order by created_at desc,id desc limit 1;
  update private.p07_subscription_scope set starter_scope=sc where subscription_id=sub;
 end if;
 return new;
end$function$;
