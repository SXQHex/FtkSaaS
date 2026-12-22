-- XREQ-095: link each audit row to the native Auth session that performed the
-- operation. The audit row stays append-only; the link lives beside it so the
-- existing account security history minimization can clear session details.
begin;

create table private.audit_event_sessions(
 audit_event_id uuid primary key,
 org_id uuid not null,
 account_id uuid not null,
 session_id uuid,
 session_started_at timestamptz,
 device text check(device is null or char_length(device)<=400),
 foreign key(org_id,audit_event_id) references core.audit_events(org_id,id) on delete cascade
);
create index audit_event_sessions_account on private.audit_event_sessions(account_id);
alter table private.audit_event_sessions enable row level security;
revoke all on private.audit_event_sessions from public,anon,authenticated;
grant select,insert,update on private.audit_event_sessions to service_role;

-- The verified actor session is exposed to the rest of the transaction only
-- after Auth user and live session checks pass.
create or replace function private.operation_auth_user(p_actor_auth_id uuid,p_session_id uuid) returns auth.users
 language plpgsql security invoker set search_path='' as $function$
declare usr auth.users;
begin
 select * into usr from auth.users where id=p_actor_auth_id and deleted_at is null and (banned_until is null or banned_until<now());
 if not found or usr.email_confirmed_at is null then perform private.fail('AUTH_REQUIRED');end if;
 perform 1 from auth.sessions where id=p_session_id and user_id=p_actor_auth_id and (not_after is null or not_after>now());
 if not found then perform private.fail('SESSION_REVOKED');end if;
 perform set_config('ftk.actor_session',p_session_id::text,true);
 perform set_config('ftk.actor_auth',p_actor_auth_id::text,true);
 return usr;
end$function$;

-- Only rows written for the verified actor account get a session link; rows
-- written by workers or for other accounts stay unlinked.
create function private.audit_event_session_link() returns trigger
 language plpgsql security invoker set search_path='' as $function$
declare sid uuid;auth_id uuid;started timestamptz;agent text;
begin
 if new.actor_account_id is null then return null;end if;
 sid:=nullif(current_setting('ftk.actor_session',true),'')::uuid;
 auth_id:=nullif(current_setting('ftk.actor_auth',true),'')::uuid;
 if sid is null or auth_id is null then return null;end if;
 if not exists(select 1 from core.accounts c where c.id=new.actor_account_id and c.auth_user_id=auth_id) then return null;end if;
 select s.created_at,left(regexp_replace(to_jsonb(s)->>'user_agent','[[:cntrl:]]',' ','g'),400) into started,agent
 from auth.sessions s where s.id=sid and s.user_id=auth_id;
 if not found then return null;end if;
 insert into private.audit_event_sessions(audit_event_id,org_id,account_id,session_id,session_started_at,device)
 values(new.id,new.org_id,new.actor_account_id,sid,started,nullif(btrim(agent),'')) on conflict(audit_event_id) do nothing;
 return null;
end$function$;
create trigger audit_event_session_link after insert on core.audit_events
 for each row execute function private.audit_event_session_link();
revoke all on function private.audit_event_session_link() from public,anon,authenticated;

do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 a:=' left join core.operation_receipts receipt on receipt.org_id=a.org_id and receipt.id=a.operation_id';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit session join anchor drift';end if;
 b:=replace(b,a,a||'
 left join private.audit_event_sessions actor_session on actor_session.audit_event_id=a.id and actor_session.org_id=a.org_id
 left join private.account_session_labels session_label on session_label.session_id=actor_session.session_id and session_label.account_id=actor_session.account_id');
 a:='receipt.state operation_state';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit session item anchor drift';end if;
 b:=replace(b,a,a||$item$,
   case when actor_session.audit_event_id is not null then jsonb_build_object('device',actor_session.device,'label',session_label.label,
    'started_at',actor_session.session_started_at,'active',actor_session.session_id is not null and exists(select 1 from auth.sessions s
     where s.id=actor_session.session_id and (s.not_after is null or s.not_after>now()))) end actor_session$item$);
 a:=$csv$to_jsonb(x.item)-'subject_person_display'$csv$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit session CSV anchor drift';end if;
 execute replace(b,a,a||$csv$-'actor_session'$csv$);

 b:=pg_get_functiondef('private.account_security_history_minimize(uuid)'::regprocedure);
 a:=' update private.account_security_events set session_id=null where account_id=a.id and session_id is not null;';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit session minimization anchor drift';end if;
 execute replace(b,a,a||'
 update private.audit_event_sessions set session_id=null,session_started_at=null,device=null
 where account_id=a.id and (session_id is not null or session_started_at is not null or device is not null);');

 -- Organization erasure keeps only the reviewed audit footprint of the
 -- requester's create and delete operations; their session links may remain
 -- with them and nothing else.
 b:=pg_get_functiondef('private.organization_live_database_footprint(text)'::regprocedure);
 a:=$anchor$  when 'private.p05_jobs' then$anchor$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Organization erasure audit session footprint anchor drift';end if;
 execute replace(b,a,$footprint$  when 'private.audit_event_sessions' then
   'r.org_id=$2 and exists(select 1 from core.audit_events e where e.org_id=$2 and e.id=r.audit_event_id and e.operation_id=any($8))'
$footprint$||a);
end
$patch$;

commit;
