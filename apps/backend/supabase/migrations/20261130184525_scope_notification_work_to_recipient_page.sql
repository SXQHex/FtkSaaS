begin;

create index notifications_unread_by_recipient on core.notifications(org_id,recipient_person_id,inbox_visibility,created_at,id)
 where read_at is null;

create function private.notification_delivery_preferences(org uuid,actor uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('reminder_email_preference',jsonb_build_object(
  'enabled',coalesce(bool_or(p.enabled) filter(where purpose='reminder'),false),
  'version',coalesce(max(p.version) filter(where purpose='reminder'),1),'available',private.reminder_email_ready($1)),
  'email_preference',jsonb_build_object('enabled',coalesce(bool_or(p.enabled) filter(where purpose='transactional'),false),
  'version',coalesce(max(p.version) filter(where purpose='transactional'),1),'available',private.transactional_email_ready($1)))
 from core.notification_preferences p where p.org_id=$1 and p.person_id=$2 and p.channel='email' and p.purpose in ('reminder','transactional')
$$;

create function private.notification_localized_copy(org uuid,recipient uuid,code text) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare t private.content_templates;copy jsonb;
begin
 t:=private.content_pick('platform',code,'in_app',private.content_languages(org,recipient,'notification'));
 copy:=private.content_render(t,'{}');
 return jsonb_build_object('title',copy->'title','body',copy->'text','language',t.language,'content_template_id',t.id,'content_version',t.version);
end
$$;
create or replace function private.p05_notification_payload(n core.notifications) returns jsonb
language sql stable security invoker set search_path='' as $$
 select private.p05_notification_payload_keys($1)||private.notification_localized_copy(($1).org_id,($1).recipient_person_id,private.notification_content_code($1))
$$;

create function private.notification_work_key(n core.notifications) returns jsonb
language sql stable security invoker set search_path='' as $$
 select case when ($1).kind='session_changed_for_participant' then jsonb_build_object('participant_session',($1).subject_id)
  when src->>'type'='notifications' then '{"type":"notifications"}'::jsonb else src end
 from (select private.p05_notification_payload_keys($1)->'subject' src) s
$$;

create function private.notification_work_from_source(org uuid,src jsonb,actor uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $function$
declare
 source_center uuid; informational jsonb:=jsonb_build_object('state','informational','center_id',null,'selector',null);
 kind text:=src->>'type';target uuid:=(src->>'id')::uuid;
 o core.seat_offers;l core.lesson_requests;a core.crm_activities;c uuid;selector jsonb;work_state text;req jsonb;
 empty jsonb:=jsonb_build_object('state','unavailable','center_id',null,'selector',null);
begin
 if src ? 'participant_session' then
 select s.center_id into source_center
 from core.sessions s
 where s.org_id=org and s.id=(src->>'participant_session')::uuid and s.state<>'cancelled'
  and exists(
   select 1 from core.reservations v
   where v.org_id=s.org_id and v.center_id=s.center_id and v.session_id=s.id
    and v.state='active' and v.person_id=any(private.p07_person_members(org,actor))
  );
 if source_center is null then return informational;end if;
 perform private.member_self_access(org,source_center,actor,array['reservation_list_v1']);
 if not private.starter_session_allowed(org,(src->>'participant_session')::uuid,false)
  or not private.session_readable(org,actor,(src->>'participant_session')::uuid) then return informational;end if;

 return informational||jsonb_build_object('reservation_target',
  jsonb_build_object('operation','reservation_list_v1','center_id',source_center,
   'key',jsonb_build_object('session_id',(src->>'participant_session')::uuid)));
 end if;
 if kind='seat_offers' then
  select * into o from core.seat_offers where org_id=org and id=target;
  if o.id is null then return empty;end if;c:=o.center_id;
  req:=jsonb_build_object('org_id',org,'center_id',c,'person_id',o.person_id,'offer_id',o.id);
  perform private.p01_wait_access(req,org,actor,c);
  if not private.member_summary_enabled(org,array['seat_offer_accept_v1'],req) then return empty;end if;
  work_state:=case when o.state='active' and o.expires_at>statement_timestamp() then 'pending' when o.state='active' then 'unavailable' else 'completed' end;
  selector:=jsonb_build_object('operation','seat_offer_accept_v1','key',jsonb_build_object('offer_id',o.id));
 elsif kind='lesson_requests' then
  select * into l from core.lesson_requests where org_id=org and id=target;
  if l.id is null then return empty;end if;c:=l.center_id;
  req:=jsonb_build_object('org_id',org,'center_id',c,'lesson_request_id',l.id);
  if not exists(select 1 from jsonb_array_elements(private.p01_requests_page(
   req||jsonb_build_object('operation','lesson_request_create_v1','page',jsonb_build_object('limit',1)),org,actor,c)->'items') item
   where item#>>'{entity,id}'=l.id::text) then return empty;end if;
  if not private.member_summary_enabled(org,array['lesson_request_create_v1'],req) then return empty;end if;
  work_state:=case when l.state in ('pending','alternative_offered') then 'pending' else 'completed' end;
  selector:=jsonb_build_object('operation','lesson_request_create_v1','key',jsonb_build_object('lesson_request_id',l.id));
 elsif kind='crm_activities' then
  select * into a from core.crm_activities where org_id=org and id=target;
  if a.id is null then return empty;end if;c:=a.center_id;
  req:=jsonb_build_object('org_id',org,'center_id',c,'activity_id',a.id,'lead_id',a.lead_id,'person_id',a.person_id);
  if a.lead_id is null then perform private.p05_person_activity_access(org,c,actor,req);
  else perform private.p04_access('crm_activity_save_v1',req,org,c,actor);end if;
  if not private.member_summary_enabled(org,array['crm_activity_save_v1'],req) then return empty;end if;
  work_state:=case when a.kind<>'followup' then 'informational' when a.completed_at is null then 'pending' else 'completed' end;
  selector:=jsonb_build_object('operation','crm_activity_save_v1','key',jsonb_build_object('activity_id',a.id)||
   case when a.lead_id is null then jsonb_build_object('person_id',a.person_id) else jsonb_build_object('lead_id',a.lead_id) end);
 else return informational;
 end if;
 if not private.center_accessible(org,c) then return empty;end if;
 if work_state='unavailable' then return empty;end if;
 return jsonb_build_object('state',work_state,'center_id',c,'selector',selector);
exception when sqlstate 'P0001' then
 if sqlerrm in ('FORBIDDEN','NOT_FOUND','PLAN_FEATURE_UNAVAILABLE','PLAN_LIMIT_REACHED','SERVICE_UNAVAILABLE','SUBSCRIPTION_NOT_STARTED','BILLING_OPERATION_RESTRICTED') then return case when src?'participant_session' then informational else empty end;end if;raise;
end
$function$;

create or replace function private.notification_source_before_participant(n core.notifications,actor uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select private.notification_work_from_source(($1).org_id,private.p05_notification_payload_keys($1)->'subject',$2)
$$;
create or replace function private.notification_source_state(n core.notifications,actor uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select private.notification_work_from_source(($1).org_id,private.notification_work_key($1),$2)
$$;

create function private.notification_inbox_item(n core.notifications,safe_payload jsonb,work jsonb,show_visibility boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',($1).id,'version',($1).version,'kind',($1).kind,'payload',$2,'created_at',($1).created_at,
  'read_at',($1).read_at,'email_job',private.transactional_email_status(($1).id),'work',$3)
  ||case when $4 then jsonb_build_object('visibility',($1).inbox_visibility) else '{}'::jsonb end
$$;

CREATE OR REPLACE FUNCTION private.notification_page_before_work(r jsonb, org uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare lim int:=coalesce((r#>>'{page,limit}')::int,50);cur jsonb;at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();items jsonb;token text;has_more boolean;
 recipients uuid[];h text:=md5(jsonb_build_object('person',actor,'request',r-'request_id'-'page')::text);
begin
 if coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' or lim<1 or lim>200 then perform private.fail('VALIDATION_FAILED');end if;
 if r#>>'{page,cursor}' is not null then
  begin cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'UTF8')::jsonb;at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if cur->>'scope' is distinct from h or at is null or last_id is null or asof is null or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 recipients:=private.p07_person_members(org,actor);
 with candidate as materialized (
  select n as notice from core.notifications n where n.org_id=org and n.recipient_person_id=any(recipients)
   and n.inbox_visibility='inbox' and n.created_at<=asof and (not(r->>'unread_only')::bool or n.read_at is null)
   and (cur is null or (n.created_at,n.id)>(at,last_id)) order by n.created_at,n.id limit lim+1
 ), page as materialized (
  select notice,private.notification_content_code(notice) code from candidate order by (notice).created_at,(notice).id limit lim
 ), copies as materialized (
  select k.*,private.notification_localized_copy(org,k.recipient,k.code) value
  from (select distinct (notice).recipient_person_id recipient,code from page) k
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',(p.notice).id,'kind',(p.notice).kind,
  'payload',private.p05_notification_payload_keys(p.notice)||c.value,'created_at',(p.notice).created_at,'read_at',(p.notice).read_at,
  'email_job',private.transactional_email_status((p.notice).id)) order by (p.notice).created_at,(p.notice).id),'[]'),
  (select count(*)>lim from candidate) into items,has_more
 from page p join copies c on c.recipient=(p.notice).recipient_person_id and c.code=p.code;
 if has_more then token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'created_at','id',items->-1->'id','as_of',asof)::text,'UTF8'),'hex');end if;
 return private.notification_delivery_preferences(org,actor)||jsonb_build_object('items',items,'next_cursor',token,'as_of',asof);
end
$function$;

CREATE OR REPLACE FUNCTION private.p05_notification_page(r jsonb, org uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare lim int:=coalesce((r#>>'{page,limit}')::int,50);stamp timestamptz:=statement_timestamp();cur jsonb;last_at timestamptz;last_id uuid;h text;items jsonb;token text;summary jsonb;has_more boolean;recipients uuid[];
 wanted text:=coalesce(r->>'work_state','all');want_summary bool:=coalesce((r->>'include_summary')::bool,false);
begin
 if not(r?'visibility' or r?'query' or r?'work_state' or coalesce((r->>'include_work')::bool,false) or want_summary) then return private.notification_page_before_work(r,org,actor);end if;
 if actor is null then perform private.fail('NOT_FOUND');end if;
 perform private.require_feature(org,'F26');
 if lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' or wanted not in ('all','pending','completed','informational','unavailable')
  or (r?'query' and length(btrim(r->>'query'))=0) then perform private.fail('VALIDATION_FAILED');end if;
 h:=encode(extensions.digest(jsonb_build_object('actor',actor,'org',org,'request',r-'request_id'-'page','sort','created_at_asc')::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'id' is null or cur->>'as_of' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;stamp:=(cur->>'as_of')::timestamptz;
   if not isfinite(last_at) or not isfinite(stamp) or stamp>statement_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 recipients:=private.p07_person_members(org,actor);
 -- The ordinary inbox page can stop at the sentinel without rendering it.
 if not want_summary and wanted='all' and r->>'query' is null then
  with candidate as materialized (
   select n as notice from core.notifications n where n.org_id=org and n.recipient_person_id=any(recipients)
    and n.inbox_visibility=coalesce(r->>'visibility','inbox') and n.created_at<=stamp
    and (not coalesce((r->>'unread_only')::bool,false) or n.read_at is null)
    and (last_id is null or (n.created_at,n.id)>(last_at,last_id))
   order by n.created_at,n.id limit lim+1
  ), page as materialized (
   select notice,private.notification_content_code(notice) code,private.notification_work_key(notice) source
   from candidate order by (notice).created_at,(notice).id limit lim
  ), copies as materialized (
   select k.*,private.notification_localized_copy(org,k.recipient,k.code) value
   from (select distinct (notice).recipient_person_id recipient,code from page) k
  ), states as materialized (
   select k.source,private.notification_work_from_source(org,k.source,actor) work from (select distinct source from page) k
  )
  select coalesce(jsonb_agg(private.notification_inbox_item(p.notice,private.p05_notification_payload_keys(p.notice)||c.value,
   s.work,r?'visibility') order by (p.notice).created_at,(p.notice).id),'[]'),
   (select count(*)>lim from candidate) into items,has_more
  from page p join copies c on c.recipient=(p.notice).recipient_person_id and c.code=p.code join states s on s.source=p.source;
 else
  with audience as materialized (
   select n as notice,case when r->>'query' is not null then private.notification_content_code(n) end code
   from core.notifications n where n.org_id=org and n.recipient_person_id=any(recipients)
    and n.inbox_visibility=coalesce(r->>'visibility','inbox') and n.created_at<=stamp
    and (want_summary or (not coalesce((r->>'unread_only')::bool,false) or n.read_at is null)
     and (last_id is null or (n.created_at,n.id)>(last_at,last_id)))
  ), copies as materialized (
   select k.*,private.notification_localized_copy(org,k.recipient,k.code) value
   from (select distinct (notice).recipient_person_id recipient,code from audience where code is not null) k
  ), matching as materialized (
   select a.notice,c.value,case when want_summary or wanted<>'all' then private.notification_work_key(a.notice) end source
   from audience a left join copies c on c.recipient=(a.notice).recipient_person_id and c.code=a.code
   where r->>'query' is null or strpos(lower(coalesce(c.value->>'title','')||' '||coalesce(c.value->>'body','')),lower(btrim(r->>'query')))>0
  ), states as materialized (
   select k.source,private.notification_work_from_source(org,k.source,actor) work
   from (select distinct m.source from matching m where m.source is not null) k
  ), resolved as not materialized (
   select m.notice,m.value,s.work from matching m left join states s using(source)
  ), candidate as materialized (
   select * from resolved where (not coalesce((r->>'unread_only')::bool,false) or (notice).read_at is null)
    and (wanted='all' or work->>'state'=wanted) and (last_id is null or ((notice).created_at,(notice).id)>(last_at,last_id))
   order by (notice).created_at,(notice).id limit lim+1
  ), page as (select * from candidate order by (notice).created_at,(notice).id limit lim)
  select coalesce(jsonb_agg(private.notification_inbox_item(p.notice,
   case when p.value is null then private.p05_notification_payload(p.notice) else private.p05_notification_payload_keys(p.notice)||p.value end,
   coalesce(p.work,private.notification_source_state(p.notice,actor)),r?'visibility') order by (p.notice).created_at,(p.notice).id),'[]'),
   (select count(*)>lim from candidate),
   case when want_summary then (select jsonb_build_object('total',count(*),'unread',count(*) filter(where (notice).read_at is null),
    'pending',count(*) filter(where work->>'state'='pending'),'completed',count(*) filter(where work->>'state'='completed'),
    'informational',count(*) filter(where work->>'state'='informational'),'unavailable',count(*) filter(where work->>'state'='unavailable')) from resolved) end
  into items,has_more,summary from page p;
 end if;
 if has_more then token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'created_at','id',items->-1->'id','as_of',stamp)::text,'utf8'),'hex');end if;
 return private.notification_delivery_preferences(org,actor)||jsonb_build_object('items',items,'next_cursor',token,'as_of',stamp)
  ||case when want_summary then jsonb_build_object('summary',summary) else '{}'::jsonb end;
end
$function$;

revoke all on function private.notification_delivery_preferences(uuid,uuid),private.notification_localized_copy(uuid,uuid,text),
 private.notification_work_key(core.notifications),private.notification_work_from_source(uuid,jsonb,uuid),private.notification_inbox_item(core.notifications,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function private.notification_delivery_preferences(uuid,uuid),private.notification_localized_copy(uuid,uuid,text),
 private.notification_work_key(core.notifications),private.notification_work_from_source(uuid,jsonb,uuid),private.notification_inbox_item(core.notifications,jsonb,jsonb,boolean) to service_role;

commit;
