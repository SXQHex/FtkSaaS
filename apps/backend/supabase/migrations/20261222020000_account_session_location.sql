-- XREQ-095: approximate session location from the Cloudflare ingress.
-- Country, approximate city, ASN and provider come from the signed ingress
-- request; the IP itself is never stored. Only a country change is a signal.
begin;

create table private.account_session_locations(
 session_id uuid primary key references auth.sessions(id) on delete cascade,
 account_id uuid not null,
 recorded_at timestamptz not null default clock_timestamp(),
 country text check(country is null or country~'^[A-Z]{2}$'),
 city text check(city is null or (char_length(city) between 1 and 100 and city!~'[[:cntrl:]]')),
 asn bigint check(asn is null or asn between 1 and 4294967295),
 provider text check(provider is null or (char_length(provider) between 1 and 200 and provider!~'[[:cntrl:]]')),
 previous_country text check(previous_country is null or previous_country~'^[A-Z]{2}$'),
 country_changed boolean not null default false
);
create index account_session_locations_account on private.account_session_locations(account_id,recorded_at desc);
-- The last known country survives the session so a later session can be compared.
create table private.account_last_countries(
 account_id uuid primary key,
 country text not null check(country~'^[A-Z]{2}$'),
 seen_at timestamptz not null
);
alter table private.audit_event_sessions
 add column country text check(country is null or country~'^[A-Z]{2}$'),
 add column city text check(city is null or (char_length(city) between 1 and 100 and city!~'[[:cntrl:]]')),
 add column asn bigint check(asn is null or asn between 1 and 4294967295),
 add column provider text check(provider is null or (char_length(provider) between 1 and 200 and provider!~'[[:cntrl:]]')),
 add column country_changed boolean not null default false;
alter table private.account_session_locations enable row level security;
alter table private.account_last_countries enable row level security;
revoke all on private.account_session_locations,private.account_last_countries from public,anon,authenticated;
grant select,insert on private.account_session_locations to service_role;
grant select,insert,update,delete on private.account_last_countries to service_role;

create function private.session_location_view(country text,city text,asn bigint,provider text,country_changed boolean) returns jsonb
 language sql immutable security invoker set search_path='' as $$
 select case when country is null and city is null and asn is null and provider is null then null
  else jsonb_build_object('country',country,'city',city,'asn',asn,'provider',provider,'country_changed',coalesce(country_changed,false)) end
$$;

-- The first location of a session wins; repeated calls return it unchanged.
create function private.account_session_location_record(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb)
 returns jsonb language plpgsql security invoker set search_path='' as $$
declare usr auth.users;account uuid;loc jsonb:=p_aux->'session_location';stored private.account_session_locations;
 last_country text;place_country text;place_city text;place_asn bigint;place_provider text;trace uuid;state_name text;
begin
 trace:=private.new_id(p_ids,1);
 usr:=private.operation_auth_user(p_actor_auth_id,p_session_id);
 select a.id into account from core.accounts a where a.auth_user_id=usr.id and a.state='active';
 if not found then perform private.fail('SESSION_REVOKED');end if;
 if jsonb_typeof(loc) is distinct from 'object' or exists(select 1 from jsonb_object_keys(loc) k where k not in ('country','city','asn','provider')) then
  perform private.fail('VALIDATION_FAILED');
 end if;
 place_country:=upper(nullif(btrim(loc->>'country'),''));
 if place_country is not null and (place_country!~'^[A-Z]{2}$' or place_country in ('XX','T1')) then place_country:=null;end if;
 place_city:=left(nullif(btrim(regexp_replace(loc->>'city','[[:cntrl:]]',' ','g')),''),100);
 place_provider:=left(nullif(btrim(regexp_replace(loc->>'provider','[[:cntrl:]]',' ','g')),''),200);
 place_asn:=case when jsonb_typeof(loc->'asn')='number' and (loc->>'asn')~'^[1-9][0-9]{0,9}$' and (loc->>'asn')::bigint<=4294967295 then (loc->>'asn')::bigint end;
 perform pg_advisory_xact_lock(hashtextextended('account_session_location:'||account::text,0));
 select * into stored from private.account_session_locations where session_id=p_session_id;
 if not found then
  select c.country into last_country from private.account_last_countries c where c.account_id=account;
  insert into private.account_session_locations(session_id,account_id,country,city,asn,provider,previous_country,country_changed)
  values(p_session_id,account,place_country,place_city,place_asn,place_provider,last_country,
   last_country is not null and place_country is not null and last_country<>place_country)
  returning * into stored;
  if place_country is not null then
   insert into private.account_last_countries(account_id,country,seen_at) values(account,place_country,stored.recorded_at)
   on conflict(account_id) do update set country=excluded.country,seen_at=excluded.seen_at;
  end if;
  update private.audit_event_sessions set country=stored.country,city=stored.city,asn=stored.asn,provider=stored.provider,country_changed=stored.country_changed
  where session_id=p_session_id and account_id=account;
 end if;
 return jsonb_build_object('ok',true,'data',jsonb_build_object('recorded_at',stored.recorded_at,
  'location',private.session_location_view(stored.country,stored.city,stored.asn,stored.provider,stored.country_changed)),'trace_id',trace);
exception when others then
 state_name:=SQLERRM;
 if SQLSTATE<>'P0001' then state_name:='INTEGRITY_VIOLATION';end if;
 return jsonb_build_object('ok',false,'error',jsonb_build_object('code',state_name,'retryable',state_name in ('TEMPORARY_FAILURE','OPERATION_IN_PROGRESS'),'trace_id',coalesce(trace,p_ids[1])));
end$$;
revoke all on function private.account_session_location_record(jsonb,uuid,uuid,uuid[],jsonb),private.session_location_view(text,text,bigint,text,boolean) from public,anon,authenticated;
grant execute on function private.account_session_location_record(jsonb,uuid,uuid,uuid[],jsonb),private.session_location_view(text,text,bigint,text,boolean) to service_role;

insert into private.runtime_operations(name,permission,billing_class,features) values('account_session_location_record_v1','account.self','exempt',array[]::text[])
 on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
create function api_v1.account_session_location_record_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null)
 returns jsonb language sql security invoker set search_path='' as $$select private.account_session_location_record(p_request,p_actor_auth_id,p_session_id,p_ids,p_aux)$$;
revoke all on function api_v1.account_session_location_record_v1(jsonb,uuid,uuid,uuid[],jsonb) from public,anon,authenticated;
grant execute on function api_v1.account_session_location_record_v1(jsonb,uuid,uuid,uuid[],jsonb) to service_role;

-- New links copy the session location already recorded.
create or replace function private.audit_event_session_link() returns trigger
 language plpgsql security invoker set search_path='' as $function$
declare sid uuid;auth_id uuid;started timestamptz;agent text;place private.account_session_locations;
begin
 if new.actor_account_id is null then return null;end if;
 sid:=nullif(current_setting('ftk.actor_session',true),'')::uuid;
 auth_id:=nullif(current_setting('ftk.actor_auth',true),'')::uuid;
 if sid is null or auth_id is null then return null;end if;
 if not exists(select 1 from core.accounts c where c.id=new.actor_account_id and c.auth_user_id=auth_id) then return null;end if;
 select s.created_at,left(regexp_replace(to_jsonb(s)->>'user_agent','[[:cntrl:]]',' ','g'),400) into started,agent
 from auth.sessions s where s.id=sid and s.user_id=auth_id;
 if not found then return null;end if;
 select * into place from private.account_session_locations l where l.session_id=sid and l.account_id=new.actor_account_id;
 insert into private.audit_event_sessions(audit_event_id,org_id,account_id,session_id,session_started_at,device,country,city,asn,provider,country_changed)
 values(new.id,new.org_id,new.actor_account_id,sid,started,nullif(btrim(agent),''),place.country,place.city,place.asn,place.provider,coalesce(place.country_changed,false))
 on conflict(audit_event_id) do nothing;
 return null;
end$function$;

do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 a:=$item$'started_at',actor_session.session_started_at,$item$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit session location anchor drift';end if;
 execute replace(b,a,a||$item$'location',private.session_location_view(actor_session.country,actor_session.city,actor_session.asn,actor_session.provider,actor_session.country_changed),$item$);

 b:=pg_get_functiondef('private.account_sessions_page(jsonb,uuid,uuid,boolean)'::regprocedure);
 a:=$sessions$'label',l.label,'version',coalesce(l.version,0))$sessions$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Account session location view anchor drift';end if;
 b:=replace(b,a,$sessions$'label',l.label,'version',coalesce(l.version,0),'location',private.session_location_view(place.country,place.city,place.asn,place.provider,place.country_changed))$sessions$);
 a:=' left join private.account_session_labels l on l.session_id=s.id and l.account_id=account;';
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Account session location join anchor drift';end if;
 execute replace(b,a,' left join private.account_session_labels l on l.session_id=s.id and l.account_id=account
  left join private.account_session_locations place on place.session_id=s.id and place.account_id=account;');

 -- Keep minimized_rows counting security events: the audit session link
 -- cleanup runs after the row count instead of before it.
 b:=pg_get_functiondef('private.account_security_history_minimize(uuid)'::regprocedure);
 a:=$old$ update private.account_security_events set session_id=null where account_id=a.id and session_id is not null;
 update private.audit_event_sessions set session_id=null,session_started_at=null,device=null
 where account_id=a.id and (session_id is not null or session_started_at is not null or device is not null);
 get diagnostics n=row_count;$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit session location minimization anchor drift';end if;
 execute replace(b,a,$new$ update private.account_security_events set session_id=null where account_id=a.id and session_id is not null;
 get diagnostics n=row_count;
 update private.audit_event_sessions set session_id=null,session_started_at=null,device=null,country=null,city=null,asn=null,provider=null,country_changed=false
 where account_id=a.id and (session_id is not null or session_started_at is not null or device is not null
  or country is not null or city is not null or asn is not null or provider is not null or country_changed);
 delete from private.account_last_countries where account_id=a.id;$new$);
end
$patch$;

commit;
