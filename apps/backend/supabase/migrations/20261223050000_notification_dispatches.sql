begin;
-- XREQ-104 B: one record per lesson or event whose cancellation or change was
-- announced, so its deliveries are counted, listed and sent again in one place.
create table private.notification_dispatches(
 id uuid primary key,
 org_id uuid not null references core.organizations(id),
 center_id uuid not null,
 operation_id uuid not null,
 kind text not null check(kind in ('session_cancelled','session_changed','event_cancelled')),
 subject_table text not null check(subject_table in ('sessions','events')),
 subject_id uuid not null,
 created_at timestamptz not null default transaction_timestamp(),
 unique(org_id,operation_id,subject_id)
);
create index notification_dispatches_center on private.notification_dispatches(org_id,center_id,created_at);
create table private.notification_dispatch_recipients(
 dispatch_id uuid not null references private.notification_dispatches(id) on delete cascade,
 notification_id uuid not null,
 person_id uuid not null,
 -- What the person had chosen when the message was written; a later choice does not rewrite it.
 email_disabled boolean not null,
 primary key(dispatch_id,notification_id)
);
alter table private.notification_dispatches enable row level security;
alter table private.notification_dispatch_recipients enable row level security;
revoke all on private.notification_dispatches,private.notification_dispatch_recipients from public,anon,authenticated;
grant select,insert,update,delete on private.notification_dispatches,private.notification_dispatch_recipients to service_role;

-- Why the provider could not deliver: a bad address, a passing problem or an
-- address the provider no longer sends to. Older events have no cause.
alter table private.email_provider_events add column cause text check(cause in ('permanent','transient','suppressed'));
do $patch$
declare body text:=pg_get_functiondef('private.email_event_ingest(jsonb)'::regprocedure);pair text[];
begin
 foreach pair slice 1 in array array[
  [$a$'occurred_at','payload_hash'])<>'{}'::jsonb$a$,$b$'occurred_at','payload_hash','cause'])<>'{}'::jsonb
  or r?'cause' and (jsonb_typeof(r->'cause')<>'string' or r->>'cause' not in ('permanent','transient','suppressed') or r->>'kind' not in ('bounced','failed'))$b$],
  [$a$occurred_at,payload_hash)
  values$a$,$b$occurred_at,payload_hash,cause)
  values$b$],
  [$a$r->>'payload_hash') on conflict$a$,$b$r->>'payload_hash',r->>'cause') on conflict$b$]] loop
  if length(body)-length(replace(body,pair[1],''))<>length(pair[1]) then raise exception 'EMAIL_CAUSE_ANCHOR';end if;
  body:=replace(body,pair[1],pair[2]);
 end loop;
 execute body;
end$patch$;

create function private.notification_dispatch_register(p_org uuid,p_operation uuid,p_kind text,p_table text,p_subject uuid,p_notification uuid,p_person uuid)
 returns void language plpgsql set search_path='' as $$
declare dispatch uuid;center uuid;
begin
 if p_table='events' then select e.center_id into center from core.events e where e.org_id=p_org and e.id=p_subject;
 else select s.center_id into center from core.sessions s where s.org_id=p_org and s.id=p_subject;end if;
 insert into private.notification_dispatches(id,org_id,center_id,operation_id,kind,subject_table,subject_id)
 values((private.ops_uuid_bank(1))[1],p_org,center,p_operation,p_kind,p_table,p_subject) on conflict(org_id,operation_id,subject_id) do nothing;
 select d.id into dispatch from private.notification_dispatches d where d.org_id=p_org and d.operation_id=p_operation and d.subject_id=p_subject;
 insert into private.notification_dispatch_recipients(dispatch_id,notification_id,person_id,email_disabled)
 values(dispatch,p_notification,p_person,not exists(select 1 from core.notification_preferences p
  where p.org_id=p_org and p.person_id=p_person and p.channel='email' and p.purpose='transactional' and p.enabled));
end$$;

create or replace function private.p02_notice(org uuid,recipient uuid,subject uuid,kind text,operation uuid,ids uuid[],idx integer)
 returns void language plpgsql set search_path='' as $$
begin
 insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload) values(private.new_id(ids,idx),org,recipient,kind,subject,jsonb_build_object('template_key',kind,'subject',jsonb_build_object('type','sessions','id',subject)));
 insert into core.outbox_jobs(id,org_id,notification_id,kind,dedupe_key,state,attempts,next_attempt_at) values(private.new_id(ids,idx+1),org,private.new_id(ids,idx),'in_app',operation::text||':'||recipient::text||':'||subject::text,'pending',0,clock_timestamp());
 if kind in ('session_cancelled_by_center','session_changed_for_participant') then
  perform private.notification_dispatch_register(org,operation,case kind when 'session_cancelled_by_center' then 'session_cancelled' else 'session_changed' end,'sessions',subject,private.new_id(ids,idx),recipient);
 end if;
end$$;

-- Everyone whose registration the cancellation ends is told once.
create function private.event_cancel_notices(p_org uuid,p_event uuid,p_operation uuid,p_people uuid[])
 returns void language plpgsql set search_path='' as $$
declare recipient uuid;notice uuid;
begin
 for recipient in select distinct p.id from unnest(p_people) x join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,x) and p.state='active' order by 1 loop
  notice:=(private.ops_uuid_bank(1))[1];
  insert into core.notifications(id,org_id,recipient_person_id,kind,subject_id,payload)
  values(notice,p_org,recipient,'event_cancelled_by_center',p_event,jsonb_build_object('template_key','event_cancelled_by_center','subject',jsonb_build_object('type','events','id',p_event)));
  insert into core.outbox_jobs(id,org_id,notification_id,kind,dedupe_key,state,attempts,next_attempt_at)
  values((private.ops_uuid_bank(1))[1],p_org,notice,'in_app',p_operation::text||':'||recipient::text||':'||p_event::text,'pending',0,clock_timestamp());
  perform private.notification_dispatch_register(p_org,p_operation,'event_cancelled','events',p_event,notice,recipient);
 end loop;
end$$;

-- The latest e-mail of every recipient. A provider's acceptance is still pending
-- until it reports the outcome. An unknown outcome or a complaint is not sent again.
create function private.notification_dispatch_emails(p_dispatches uuid[])
 returns table(dispatch_id uuid,in_app boolean,notification_id uuid,person_id uuid,email_state text,reason text,retryable boolean,last_sent_at timestamptz)
 language sql stable set search_path='' as $$
 with latest as (
  select d.id dispatch_id,d.org_id,d.center_id,r.notification_id,r.person_id,r.email_disabled,n.id is not null shown,n notice,j.id job_id,j.created_at,j.state,s.safe_error_code,
   private.email_delivery_status(j.provider_reference)->>'state' delivery,j.provider_reference
  from private.notification_dispatches d join private.notification_dispatch_recipients r on r.dispatch_id=d.id
  left join core.notifications n on n.org_id=d.org_id and n.id=r.notification_id
  left join lateral (select q.* from core.outbox_jobs q where q.org_id=d.org_id and q.notification_id=r.notification_id and q.kind='transactional_email' order by q.created_at desc,q.id desc limit 1) j on true
  left join private.transactional_email_jobs s on s.job_id=j.id
  where d.id=any(p_dispatches)
 ), judged as (
  select l.*,case when l.job_id is null then case when l.email_disabled then 'off' else 'unavailable' end
    when l.state='succeeded' then case when l.delivery='delivered' then 'delivered' when l.delivery in ('bounced','complained','failed') then 'failed' else 'pending' end
    when l.state in ('failed','cancelled') then 'failed' else 'pending' end verdict
  from latest l
 )
 select j.dispatch_id,j.shown,j.notification_id,j.person_id,j.verdict,f.reason,
  j.verdict='failed' and f.reason not in ('EMAIL_COMPLAINED','DELIVERY_OUTCOME_UNKNOWN') and private.transactional_email_ready(j.org_id)
   and exists(select 1 from core.notification_preferences p where p.org_id=j.org_id and p.person_id=j.person_id and p.channel='email' and p.purpose='transactional' and p.enabled)
   and private.transactional_email_recipient(j.org_id,j.person_id,j.center_id) is not null
   and j.shown and private.transactional_email_context(j.notice) is not null,
  j.created_at
 from judged j cross join lateral (select case when j.verdict='failed' then
  case when j.state='succeeded' then coalesce((select case v.cause when 'permanent' then 'EMAIL_ADDRESS_REJECTED' when 'transient' then 'EMAIL_TEMPORARILY_REJECTED' else 'EMAIL_ADDRESS_SUPPRESSED' end
    from private.email_provider_events v where v.provider_reference=j.provider_reference::uuid and v.kind=j.delivery and v.cause is not null order by v.occurred_at desc,v.event_id desc limit 1),'EMAIL_'||upper(j.delivery)) else coalesce(j.safe_error_code,'DELIVERY_OUTCOME_UNKNOWN') end end reason) f
$$;

-- One pass over every announcement of a list; a center can hold thousands.
create function private.notification_dispatch_views(p_dispatches uuid[]) returns table(dispatch_id uuid,view jsonb) language sql stable set search_path='' as $$
 with emails as materialized (select * from private.notification_dispatch_emails(p_dispatches)),
 counts as (
  select e.dispatch_id,count(*) recipients,count(*) filter(where e.in_app) in_app,
   count(*) filter(where e.email_state='delivered') delivered,count(*) filter(where e.email_state='pending') pending,
   count(*) filter(where e.email_state='failed') failed,count(*) filter(where e.email_state='off') off,
   count(*) filter(where e.email_state='unavailable') unavailable,count(*) filter(where e.retryable) retryable,
   -- Providers stop trying within three days; an outcome that never came does not keep the row open.
   count(*) filter(where e.email_state='pending' and e.last_sent_at>statement_timestamp()-interval '3 days') waiting
  from emails e group by 1
 ), failures as (
  select e.dispatch_id,jsonb_agg(jsonb_build_object('person_id',p.id,'display_name',p.display_name,'reason',e.reason,'retryable',e.retryable) order by p.display_name,p.id) people
  from emails e join private.notification_dispatches d on d.id=e.dispatch_id join core.people p on p.org_id=d.org_id and p.id=private.p07_person_root(d.org_id,e.person_id) where e.email_state='failed' group by 1
 )
 select d.id,jsonb_build_object('kind',d.kind,'state',case when coalesce(c.waiting,0)>0 then 'running' when coalesce(c.failed,0)=0 then 'succeeded' when c.delivered+c.pending=0 then 'failed' else 'partial' end,
  'recipient_count',coalesce(c.recipients,0),'in_app_count',coalesce(c.in_app,0),'email_delivered_count',coalesce(c.delivered,0),'email_pending_count',coalesce(c.pending,0),'email_failed_count',coalesce(c.failed,0),
  'email_off_count',coalesce(c.off,0),'email_unavailable_count',coalesce(c.unavailable,0),'retryable_count',coalesce(c.retryable,0),'failed_recipients',coalesce(f.people,'[]'))
 from private.notification_dispatches d left join counts c on c.dispatch_id=d.id left join failures f on f.dispatch_id=d.id where d.id=any(p_dispatches)
$$;

-- Queues one new e-mail for each recipient whose last one did not arrive. That
-- e-mail is then the last one, so a repeated call finds nothing left to send.
create function private.notification_dispatch_retry(r jsonb,p_org uuid,p_center uuid,p_operation uuid) returns jsonb language plpgsql set search_path='' as $$
declare d private.notification_dispatches;target record;job uuid;queued int:=0;
begin
 select * into d from private.notification_dispatches x where x.org_id=p_org and x.center_id=p_center and x.id=(r->>'dispatch_id')::uuid for update;
 if d.id is null then perform private.fail('NOT_FOUND');end if;
 for target in select e.notification_id,n notice from private.notification_dispatch_emails(array[d.id]) e join core.notifications n on n.org_id=p_org and n.id=e.notification_id where e.retryable order by e.notification_id loop
  job:=(private.ops_uuid_bank(1))[1];
  insert into core.outbox_jobs(id,org_id,notification_id,kind,dedupe_key,state,attempts,next_attempt_at)
  values(job,p_org,target.notification_id,'transactional_email','transactional_email:'||job,'pending',0,clock_timestamp());
  insert into private.transactional_email_jobs(job_id,org_id,center_id,subject_version,purpose)
  values(job,p_org,d.center_id,(private.transactional_email_context(target.notice)->>'version')::bigint,'transactional');
  queued:=queued+1;
 end loop;
 return jsonb_build_object('data',jsonb_build_object('operation_id',p_operation,'dispatch_id',d.id,'queued_count',queued),'subject',d.subject_table,'primary_id',d.subject_id,
  'audit',jsonb_build_object('dispatch_id',d.id,'changes',jsonb_build_array(jsonb_build_object('field','emails_queued','old_value',null,'new_value',queued))));
end$$;

do $patch$
declare body text;anchor text;fresh text;
begin
 -- An event cancellation is a transactional message of its own.
 body:=pg_get_functiondef('private.transactional_email_context(core.notifications)'::regprocedure);
 anchor:=$a$ when n.kind in ('session_change_apply_v1','session_changed_for_participant') then 'Ders değişikliği'$a$;
 if length(body)-length(replace(body,anchor,''))<>length(anchor) then raise exception 'EMAIL_CONTEXT_ANCHOR';end if;
 body:=replace(body,anchor,$n$ when n.kind='event_cancelled_by_center' then 'Etkinlik iptali'
$n$||anchor);
 anchor:=$a$ when 'reservations' then select center_id,version into c,v$a$;
 if length(body)-length(replace(body,anchor,''))<>length(anchor) then raise exception 'EMAIL_SUBJECT_ANCHOR';end if;
 execute replace(body,anchor,$n$ when 'events' then select center_id,version into c,v from core.events where org_id=n.org_id and id=target;
$n$||anchor);

 body:=pg_get_functiondef('private.notification_content_code(core.notifications)'::regprocedure);
 anchor:=$a$ when n.kind in ('session_change_apply_v1','session_changed_for_participant') then 'session_change'$a$;
 if length(body)-length(replace(body,anchor,''))<>length(anchor) then raise exception 'CONTENT_CODE_ANCHOR';end if;
 execute replace(body,anchor,$n$ when n.kind='event_cancelled_by_center' then 'event_cancellation'
$n$||anchor);

 -- A second e-mail of the same notice replaces the first one's state.
 body:=pg_get_functiondef('private.transactional_email_status(uuid)'::regprocedure);
 anchor:=$a$where j.notification_id=nid and j.kind='transactional_email'$a$;
 if length(body)-length(replace(body,anchor,''))<>length(anchor) then raise exception 'EMAIL_STATUS_ANCHOR';end if;
 execute replace(body,anchor,anchor||' order by j.created_at desc,j.id desc limit 1');
end$patch$;

insert into private.content_templates(id,scope_key,code,channel,language,version,source_version,content,state,published_at)
select (private.ops_uuid_bank(1))[1],'platform','notification.event_cancellation',t.channel,t.language,1,'1',
 t.content||jsonb_build_object('title',case t.language when 'tr' then 'Etkinlik iptali' else 'Event cancellation' end),'published',clock_timestamp()
from private.content_templates t where t.scope_key='platform' and t.code='notification.cancellation' and t.version=1;

do $patch$
declare body text;anchor text;
begin
 body:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 anchor:=$a$  for reg in select * from core.event_registrations where org_id=org and event_id=e.id order by id for update loop$a$;
 if length(body)-length(replace(body,anchor,''))<>length(anchor) then raise exception 'EVENT_CANCEL_ANCHOR';end if;
 body:=replace(body,anchor,$n$  perform private.event_cancel_notices(org,e.id,operation_id,array(select v.person_id from core.event_registrations v where v.org_id=org and v.event_id=e.id and v.state<>'cancelled'));
$n$||anchor);
 anchor:=$a$ when 'platform_operator_access_set_v1' then out:=$a$;
 if length(body)-length(replace(body,anchor,''))<>length(anchor) then raise exception 'DISPATCH_RETRY_ANCHOR';end if;
 body:=replace(body,anchor,$n$ when 'notification_dispatch_retry_v1' then
  terms:=private.notification_dispatch_retry(r,org,center,operation_id);out:=terms->'data';record_id:=(terms->>'primary_id')::uuid;subject:=terms->>'subject';audit_delta:=terms->'audit';audit_before:=null;
$n$||anchor);
 -- The row itself tells the manager how the second attempt went.
 anchor:=$a$'notification_preferences_set_v1','import_preview_v1') then   insert into core.notifications$a$;
 if length(body)-length(replace(body,anchor,''))<>length(anchor) then raise exception 'ACTOR_NOTICE_ANCHOR';end if;
 execute replace(body,anchor,$n$'notification_preferences_set_v1','import_preview_v1','notification_dispatch_retry_v1') then   insert into core.notifications$n$);

 body:=pg_get_functiondef('private.audit_facts(text,uuid,uuid,jsonb,text,uuid,jsonb)'::regprocedure);
 anchor:=$a$ if op in ('session_cancel_apply_v1','session_change_apply_v1') then$a$;
 if length(body)-length(replace(body,anchor,''))<>length(anchor) then raise exception 'NOTIFIED_ANCHOR';end if;
 body:=replace(body,anchor,$n$ if op in ('session_cancel_apply_v1','session_change_apply_v1','event_cancel_apply_v1') then$n$);
 anchor:=$a$x.kind in ('session_cancelled_by_center','session_changed_for_participant')$a$;
 if length(body)-length(replace(body,anchor,''))<>length(anchor) then raise exception 'NOTIFIED_KIND_ANCHOR';end if;
 execute replace(body,anchor,$n$x.kind in ('session_cancelled_by_center','session_changed_for_participant','event_cancelled_by_center')$n$);
end$patch$;

-- Messages already sent keep their operation in the in-app queue key.
with sent as (
 select n.org_id,n.id notification_id,n.recipient_person_id person_id,n.kind,n.subject_id,n.created_at,split_part(q.dedupe_key,':',1)::uuid operation_id,s.center_id
 from core.notifications n join core.outbox_jobs q on q.org_id=n.org_id and q.notification_id=n.id and q.kind='in_app'
 join core.sessions s on s.org_id=n.org_id and s.id=n.subject_id
 where n.kind in ('session_cancelled_by_center','session_changed_for_participant') and q.dedupe_key~'^[0-9a-f-]{36}:[0-9a-f-]{36}:[0-9a-f-]{36}$'
), dispatched as (
 insert into private.notification_dispatches(id,org_id,center_id,operation_id,kind,subject_table,subject_id,created_at)
 select (private.ops_uuid_bank(1))[1],org_id,center_id,operation_id,case min(kind) when 'session_cancelled_by_center' then 'session_cancelled' else 'session_changed' end,'sessions',subject_id,min(created_at)
 from sent group by org_id,center_id,operation_id,subject_id returning *
)
insert into private.notification_dispatch_recipients(dispatch_id,notification_id,person_id,email_disabled)
select d.id,s.notification_id,s.person_id,not exists(select 1 from core.notification_preferences p
 where p.org_id=s.org_id and p.person_id=s.person_id and p.channel='email' and p.purpose='transactional' and p.enabled)
from sent s join dispatched d on d.org_id=s.org_id and d.operation_id=s.operation_id and d.subject_id=s.subject_id;

revoke all on function private.notification_dispatch_register(uuid,uuid,text,text,uuid,uuid,uuid),private.event_cancel_notices(uuid,uuid,uuid,uuid[]),
 private.notification_dispatch_emails(uuid[]),private.notification_dispatch_views(uuid[]),private.notification_dispatch_retry(jsonb,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.notification_dispatch_register(uuid,uuid,text,text,uuid,uuid,uuid),private.event_cancel_notices(uuid,uuid,uuid,uuid[]),
 private.notification_dispatch_emails(uuid[]),private.notification_dispatch_views(uuid[]),private.notification_dispatch_retry(jsonb,uuid,uuid,uuid) to service_role;
commit;
