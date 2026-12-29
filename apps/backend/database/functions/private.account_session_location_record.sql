CREATE OR REPLACE FUNCTION private.account_session_location_record(p_request jsonb, p_actor_auth_id uuid, p_session_id uuid, p_ids uuid[], p_aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  update private.account_sign_ins set country=stored.country,city=stored.city,asn=stored.asn,provider=stored.provider,country_changed=stored.country_changed
  where session_id=p_session_id and account_id=account;
  update private.audit_event_sessions set country=stored.country,city=stored.city,asn=stored.asn,provider=stored.provider,country_changed=stored.country_changed
  where session_id=p_session_id and account_id=account;
 end if;
 return jsonb_build_object('ok',true,'data',jsonb_build_object('recorded_at',stored.recorded_at,
  'location',private.session_location_view(stored.country,stored.city,stored.asn,stored.provider,stored.country_changed)),'trace_id',trace);
exception when others then
 state_name:=SQLERRM;
 if SQLSTATE in ('40001','40P01','55P03') then state_name:='TEMPORARY_FAILURE';
 elsif SQLSTATE<>'P0001' then state_name:='INTEGRITY_VIOLATION';end if;
 return jsonb_build_object('ok',false,'error',jsonb_build_object('code',state_name,'retryable',state_name in ('TEMPORARY_FAILURE','OPERATION_IN_PROGRESS'),'trace_id',coalesce(trace,p_ids[1])));
end$function$;
