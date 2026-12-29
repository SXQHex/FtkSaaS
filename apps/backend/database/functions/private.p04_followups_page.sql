CREATE OR REPLACE FUNCTION private.p04_followups_page(r jsonb, org uuid, center uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare lim int:=coalesce((r#>>'{page,limit}')::int,50);sorting text:=coalesce(r#>>'{page,sort}','due_at_asc');cur jsonb;last_at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();items jsonb;token text;
 h text:=md5(jsonb_build_object('actor',actor,'request',r-'request_id'-'page','sort',sorting)::text);
begin
 if r->>'kind'='automation_followup' then return private.p05_activity_page(r,org,center,actor);end if;
 if lim<1 or lim>200 or sorting not in ('created_at_asc','created_at_desc','due_at_asc') then perform private.fail('VALIDATION_FAILED');end if;
 if not exists(select 1 from private.policy_at(org,center,case when r->>'kind'='inactive_student' then 'inactive_student_days' else 'entitlement_reminder_days' end,asof) configured where configured.id is not null) then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 if r#>>'{page,cursor}' is not null then
  begin cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'id' is null or cur->>'as_of' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if not isfinite(last_at) or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 with population as(
 select x.*,p.value policy,l.id lead_id,l.assigned_person_id from private.person_center_relationships x
 left join lateral(select z.id,z.assigned_person_id from core.leads z where z.org_id=org and z.center_id=x.center_id and z.person_id=x.person_id order by z.created_at desc,z.id desc limit 1) l on true
 left join lateral private.policy_at(org,x.center_id,case when r->>'kind'='inactive_student' then 'inactive_student_days' else 'entitlement_reminder_days' end,asof) p on true
 where x.org_id=org and x.kind='student' and x.state='active' and (center is null or x.center_id=center) and x.created_at<=asof and private.center_accessible(org,x.center_id)
 and (private.is_manager(org,actor,x.center_id) or (l.id is not null and private.staff_read_grant(org,actor,x.center_id,'crm.read')))
 ),due_rows as(
 select x.*,case when r->>'kind'='renewal_due' then
  (select min(s.valid_until) from core.sales s where s.org_id=org and s.center_id=x.center_id and s.person_id=x.person_id and s.state='active'
  and not exists(select 1 from core.sales successor where successor.org_id=org and successor.previous_sale_id=s.id and successor.state='active'))
 else coalesce((select max(coalesce(ss.actual_started_at,ss.starts_at)) from core.reservations v join core.sessions ss on ss.org_id=v.org_id and ss.id=v.session_id where v.org_id=org and v.center_id=x.center_id and v.person_id=x.person_id and v.state='completed' and exists(select 1 from core.attendance_entries ae where ae.org_id=v.org_id and ae.reservation_id=v.id and ae.result='attended')),x.started_at)+make_interval(days=>(x.policy->>'value')::int) end due
 from population x where x.policy is not null
 ),filtered as(
 select x.*,case when sorting='due_at_asc' then x.due else x.created_at end at from due_rows x where x.due is not null
 and x.due<=case when r->>'kind'='renewal_due' then asof+make_interval(days=>(x.policy->>'value')::int) else asof end
 and (r->>'interval' is null or (x.due>=(r#>>'{interval,starts_at}')::timestamptz and x.due<(r#>>'{interval,ends_at}')::timestamptz))
 ),page as(select * from filtered where cur is null or (sorting<>'created_at_desc' and (at,id)>(last_at,last_id)) or (sorting='created_at_desc' and (at,id)<(last_at,last_id))
 order by case when sorting<>'created_at_desc' then at end,case when sorting='created_at_desc' then at end desc,case when sorting<>'created_at_desc' then id end,case when sorting='created_at_desc' then id end desc limit lim+1)
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'person_id',person_id,'subscriber_number',private.subscriber_number(org,person_id),'center_id',center_id,'lead_id',lead_id,'assigned_to',assigned_person_id,'kind',r->>'kind','due_at',due,'_at',at)
 order by case when sorting<>'created_at_desc' then at end,case when sorting='created_at_desc' then at end desc,case when sorting<>'created_at_desc' then id end,case when sorting='created_at_desc' then id end desc),'[]'::jsonb) into items from page;
 if jsonb_array_length(items)>lim then items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',items->-1->'id','as_of',asof)::text,'utf8'),'hex');end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality z(x,n);
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',asof);
end$function$;
