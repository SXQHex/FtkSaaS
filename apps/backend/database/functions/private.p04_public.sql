CREATE OR REPLACE FUNCTION private.p04_public(op text, r jsonb, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare trace uuid:=private.new_id(ids,1);pub core.publications;org uuid;items jsonb;token text;lim int:=coalesce((r#>>'{page,limit}')::int,50);
 cur jsonb;scope text;last_at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();ip_hash text:=aux->>'ip_hash';v_target_hash text;
 bucket timestamptz;ip_count bigint;target_count bigint;v_key_hash text;v_payload_hash text;old_hash text;contact text:=lower(btrim(r->>'contact'));existing uuid;phase text:=aux->>'phase';
begin
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role' and coalesce((nullif(current_setting('request.jwt.claims',true),'')::jsonb)->>'role','')<>'service_role' then perform private.fail('FORBIDDEN');end if;
 if op='public_application_submit_v1' and r ? 'form_id' then return private.crm_intake_submit(r,ids,aux);end if;
 if op='public_calendar_get_v1' then
  org:=private.settings_public_slug(r->>'slug');
  if coalesce(r->>'mode','calendar') not in ('calendar','context','event') then perform private.fail('VALIDATION_FAILED');end if;
  if r->>'mode' in ('context','event') then
   if r?'interval' or r?'discipline_id' or r?'include_disciplines' or r?'include_details' or r#>>'{page,cursor}' is not null
    or coalesce(r#>>'{page,sort}','starts_at_asc')<>'starts_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
   if r->>'mode'='context' then
    if r?'publication_id' then perform private.fail('VALIDATION_FAILED');end if;
    return jsonb_build_object('ok',true,'data',private.public_calendar_page_metadata(r)||
     jsonb_build_object('items','[]'::jsonb,'next_cursor',null,'as_of',asof),'trace_id',trace);
   end if;
   if r->>'center_id' is null or r->>'publication_id' is null then perform private.fail('VALIDATION_FAILED');end if;
  elsif not r?'interval' or r?'publication_id' then perform private.fail('VALIDATION_FAILED');end if;
  if lim<1 or lim>200 or coalesce(r#>>'{page,sort}','starts_at_asc')<>'starts_at_asc' or (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
  scope:=md5((r-'request_id'-'page')::text);
  if r#>>'{page,cursor}' is not null then
   begin cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
    if cur->>'scope' is distinct from scope or cur->>'at' is null or cur->>'id' is null or cur->>'as_of' is null then perform private.fail('VALIDATION_FAILED');end if;
    last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
    if not isfinite(last_at) or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
   exception when others then perform private.fail('VALIDATION_FAILED');end;
  end if;
  select coalesce(jsonb_agg(q.data order by q.at,q.id),'[]'::jsonb) into items from (
   select p.id,coalesce(s.starts_at,e.starts_at) at,(p.public_details-'show_occupancy'-'show_instructors')||case when r->>'mode'='event' or coalesce((r->>'include_details')::bool,false) then private.public_program_details(p) else '{}'::jsonb end||jsonb_build_object('publication_id',p.id,'interval',jsonb_build_object('starts_at',coalesce(s.starts_at,e.starts_at),'ends_at',coalesce(s.ends_at,e.ends_at)),
   'discipline_ids',case when s.id is not null then to_jsonb(array[s.discipline_id]) else coalesce((select jsonb_agg(d.discipline_id order by d.discipline_id) from core.event_disciplines d where d.org_id=p.org_id and d.event_id=e.id),'[]'::jsonb) end,'_at',coalesce(s.starts_at,e.starts_at)) data
   from core.publications p left join core.sessions s on s.org_id=p.org_id and s.id=p.session_id left join core.events e on e.org_id=p.org_id and e.id=p.event_id
   where p.org_id=org and private.publication_address_visible((select private.public_page_value(org)),p.slug,r->>'slug') and p.published and p.public_details is not null and p.created_at<=asof and (r->>'center_id' is null or p.center_id=(r->>'center_id')::uuid)
   and private.access_mode(p.org_id) in ('normal','grace') and private.center_accessible(p.org_id,p.center_id)
   and (private.current_plan_name(p.org_id)='starter' or exists(select 1 from core.saas_subscriptions z join core.saas_plan_versions v on v.id=z.plan_version_id where z.org_id=p.org_id and 'F25'=any(v.features)))
   and (private.current_plan_name(p.org_id)<>'starter' or (p.event_id is null and p.session_id is not null and not private.starter_scope_required(p.org_id) and private.starter_session_allowed(p.org_id,p.session_id)))
   and ((s.id is not null and s.state='planned') or (e.id is not null and e.state='published'))
   and case when r->>'mode'='event' then
    p.id=(r->>'publication_id')::uuid and e.id is not null and e.starts_at>asof
   else coalesce(s.starts_at,e.starts_at)>=(r#>>'{interval,starts_at}')::timestamptz
    and coalesce(s.starts_at,e.starts_at)<(r#>>'{interval,ends_at}')::timestamptz end
   and (r->>'discipline_id' is null or s.discipline_id=(r->>'discipline_id')::uuid or exists(select 1 from core.event_disciplines d where d.org_id=p.org_id and d.event_id=e.id and d.discipline_id=(r->>'discipline_id')::uuid))
   and (cur is null or (coalesce(s.starts_at,e.starts_at),p.id)>(last_at,last_id))
   order by coalesce(s.starts_at,e.starts_at),p.id limit lim+1) q;
  if jsonb_array_length(items)>lim then items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',scope,'at',items->-1->'_at','id',items->-1->'publication_id','as_of',asof)::text,'utf8'),'hex');end if;
  select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality z(x,n);
  if r->>'mode'='event' then
   return jsonb_build_object('ok',true,'data',case when jsonb_array_length(items)>0 then private.public_program_page_context(r)
     || '{"publication_state":"available"}'::jsonb
    else '{"publication_state":"unavailable","application":{"state":"closed","form":null}}'::jsonb end||
    jsonb_build_object('items',items,'next_cursor',null,'as_of',asof),'trace_id',trace);
  end if;
  return jsonb_build_object('ok',true,'data',private.public_calendar_page_metadata(r)
   ||jsonb_build_object('items',items,'next_cursor',token,'as_of',asof),'trace_id',trace);
 end if;
 if op<>'public_application_submit_v1' then perform private.fail('NOT_FOUND');end if;
 select org_id into org from core.publications where id=(r->>'publication_id')::uuid;
 if org is null then perform private.fail('SERVICE_UNAVAILABLE');end if;
 v_target_hash:=encode(extensions.digest(org::text||':'||(aux->>'target_hash'),'sha256'),'hex');
 -- Same organization lock as human commands: shutdown/plan/review races serialize.
 perform 1 from core.organizations where id=org for update;
 select * into pub from core.publications where id=(r->>'publication_id')::uuid and published;
 if private.current_plan_name(org)='starter' and (private.starter_scope_required(org) or pub.event_id is not null or pub.session_id is null or not private.starter_session_allowed(org,pub.session_id)) then perform private.fail('SERVICE_UNAVAILABLE');end if;
 if not found or not private.public_page_accepts(org) or private.access_mode(org) not in ('normal','grace') or not private.center_accessible(org,pub.center_id)
 or (r->>'center_id' is not null and (r->>'center_id')::uuid<>pub.center_id)
 or (private.current_plan_name(org)<>'starter' and not exists(select 1 from core.saas_subscriptions z join core.saas_plan_versions v on v.id=z.plan_version_id where z.org_id=org and 'F25'=any(v.features)))
 or (pub.session_id is not null and not exists(select 1 from core.sessions where org_id=org and id=pub.session_id and state='planned' and starts_at>clock_timestamp()))
 or (pub.event_id is not null and not exists(select 1 from core.events where org_id=org and id=pub.event_id and state='published' and starts_at>clock_timestamp())) then perform private.fail('SERVICE_UNAVAILABLE');end if;
 if r?'event_application' and (r->'event_application' is distinct from 'true'::jsonb
  or pub.event_id is null or r->>'page_slug' is null
  or private.settings_public_slug(r->>'page_slug') is distinct from org
  or not private.public_page_matches(pub,r->>'page_slug')) then perform private.fail('SERVICE_UNAVAILABLE');end if;
 if contact is null or length(contact)>320 or contact !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then perform private.fail('VALIDATION_FAILED');end if;
 if ip_hash !~ '^[a-f0-9]{64}$' or v_target_hash !~ '^[a-f0-9]{64}$' or ip_hash is null or v_target_hash is null then perform private.fail('SERVICE_UNAVAILABLE');end if;
 v_key_hash:=encode(extensions.digest(r->>'client_request_key','sha256'),'hex');v_payload_hash:=encode(extensions.digest((jsonb_build_object('publication',pub.id,'contact',contact)
  ||case when r?'event_application' then jsonb_build_object('event_application',true,'page_slug',r->'page_slug') else '{}'::jsonb end)::text,'sha256'),'hex');
 select x.payload_hash into old_hash from private.p04_public_requests x where x.key_hash=v_key_hash;
 if old_hash is not null then
  if old_hash<>v_payload_hash then perform private.fail('VALIDATION_FAILED');end if;
  return jsonb_build_object('ok',true,'data',jsonb_build_object('accepted',true)
  ||case when r?'event_application' then '{"application_state":"pending"}'::jsonb else '{}'::jsonb end,'trace_id',trace);
 end if;
 if phase='preflight' then
  -- Short-lived keyed windows never become a permanent IP/contact log.

  -- Count provider failures too. Returning a business rejection preserves this window.
  perform pg_advisory_xact_lock(hashtextextended(ip_hash,104));
  bucket:=date_bin(interval '15 minutes',clock_timestamp(),'2000-01-01'::timestamptz);
  insert into core.rate_limit_windows(id,key_hash,dimension,starts_at,ends_at,attempt_count,accepted_count) values(private.new_id(ids,40),ip_hash,'ip',bucket,bucket+interval '15 minutes',1,0)
  on conflict(dimension,key_hash,starts_at) do update set attempt_count=core.rate_limit_windows.attempt_count+1 returning attempt_count into ip_count;
  -- Sliding window, so a boundary cannot admit two bursts.
  select sum(attempt_count) into ip_count from core.rate_limit_windows where dimension='ip' and key_hash=ip_hash and ends_at>clock_timestamp()-interval '15 minutes';
  if ip_count>(select ip_max from private.p04_public_security where singleton) then return jsonb_build_object('ok',false,'error',jsonb_build_object('code','RATE_LIMITED','retryable',false,'trace_id',trace));end if;
  return jsonb_build_object('ok',true,'data',jsonb_build_object('bot_required',true),'trace_id',trace);
 end if;
 if aux->>'bot_verified'<>'true' or aux->>'bot_verified' is null then perform private.fail('BOT_VERIFICATION_FAILED');end if;
 -- Trusted Edge has made the counted preflight. No client can call this RPC.
 bucket:=date_bin(interval '1 hour',clock_timestamp(),'2000-01-01'::timestamptz);
 select coalesce(sum(accepted_count),0) into target_count from core.rate_limit_windows where dimension='target_org' and key_hash=v_target_hash and ends_at>clock_timestamp()-interval '1 hour';
 if target_count>=(select target_org_max from private.p04_public_security where singleton) then perform private.fail('RATE_LIMITED');end if;
 select id into existing from core.public_applications where org_id=org and publication_id=pub.id and target_hash=v_target_hash and state='pending';
 if existing is null then
  insert into core.public_applications(id,org_id,center_id,publication_id,target_contact,target_hash,state,bot_verified_at,request_reference)
  values(private.new_id(ids,2),org,pub.center_id,pub.id,contact,v_target_hash,'pending',clock_timestamp(),(r->>'client_request_key')::uuid);
  insert into core.rate_limit_windows(id,key_hash,dimension,starts_at,ends_at,attempt_count,accepted_count) values(private.new_id(ids,41),v_target_hash,'target_org',bucket,bucket+interval '1 hour',1,1)
  on conflict(dimension,key_hash,starts_at) do update set attempt_count=core.rate_limit_windows.attempt_count+1,accepted_count=core.rate_limit_windows.accepted_count+1;
 end if;
 insert into private.p04_public_requests(key_hash,payload_hash,publication_id) values(v_key_hash,v_payload_hash,pub.id);
 return jsonb_build_object('ok',true,'data',jsonb_build_object('accepted',true)
  ||case when r?'event_application' then '{"application_state":"pending"}'::jsonb else '{}'::jsonb end,'trace_id',trace);
exception when others then
 return jsonb_build_object('ok',false,'error',jsonb_build_object('code',case when SQLSTATE='P0001' then SQLERRM when SQLSTATE in ('40001','40P01','55P03') then 'TEMPORARY_FAILURE' else 'INTEGRITY_VIOLATION' end,'retryable',SQLSTATE in ('40001','40P01','55P03'),'trace_id',trace));
end$function$;
