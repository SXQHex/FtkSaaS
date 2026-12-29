CREATE OR REPLACE FUNCTION private.crm_intake_submit(r jsonb, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare f private.crm_intake_forms;org uuid;c uuid;target_contact text;contact_kind text;rules jsonb;body jsonb:=coalesce(r->'contact_intake',r->'intake');proof jsonb;entry jsonb;trace uuid:=private.new_id(ids,1);
 v_key_hash text;v_payload_hash text;old_hash text;v_target_hash text;ip_hash text:=aux->>'ip_hash';bucket timestamptz;n bigint;app_id uuid:=private.new_id(ids,2);source jsonb;
begin
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role' and coalesce((nullif(current_setting('request.jwt.claims',true),'')::jsonb)->>'role','')<>'service_role' then perform private.fail('FORBIDDEN');end if;
 select * into f from private.crm_intake_forms where id=(r->>'form_id')::uuid and enabled and channel='web_form';
 if not found then perform private.fail('SERVICE_UNAVAILABLE');end if;org:=f.org_id;
 perform 1 from core.organizations where id=org for update;
 -- Re-read after the same organization lock used by human commands/revocations.
 select * into f from private.crm_intake_forms where id=f.id and enabled and channel='web_form';
 if not found or private.access_mode(org) not in ('normal','grace') then perform private.fail('SERVICE_UNAVAILABLE');end if;
 if not private.public_page_accepts(org) and exists(
  select 1 from private.frontend_settings s
  where s.scope_key=case when f.center_id is null then 'organization:'||org else 'center:'||org||':'||f.center_id end
   and s.values#>>'{public_application_form,form_id}'=f.id::text
 ) then perform private.fail('SERVICE_UNAVAILABLE');end if;
 if private.current_plan_name(org)='starter' then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 perform private.require_feature(org,'F21');perform private.require_feature(org,'F25');
 c:=f.center_id;
 if c is null and private.plan_limit(org,'centers')=1 then
  select id into c from core.centers where org_id=org and state='active' and private.center_accessible(org,id);
  if c is null then perform private.fail('SERVICE_UNAVAILABLE');end if;
 end if;
 if c is not null then perform private.assert_center(org,c);end if;
 if r->>'center_id' is not null and (r->>'center_id')::uuid is distinct from c then perform private.fail('NOT_FOUND');end if;
 if r ? 'publication_id' or r ? 'contact' or jsonb_typeof(body) is distinct from 'object' then perform private.fail('VALIDATION_FAILED');end if;
 if r?'contact_intake' then body:=private.crm_validate_contact_intake(body);else body:=private.crm_validate_intake(body);end if;proof:=body->'consents';
 source:=jsonb_build_object('channel',f.channel,'form_key',f.form_key,'source_url',f.source_url,'form_id',f.id);
 v_key_hash:=encode(extensions.digest(r->>'client_request_key','sha256'),'hex');
 v_payload_hash:=encode(extensions.digest(jsonb_build_object('form_id',f.id,'intake',body,'center_id',r->'center_id')::text,'sha256'),'hex');
 select q.payload_hash into old_hash from private.p04_public_requests q where q.key_hash=v_key_hash;
 if old_hash is not null then
  if old_hash<>v_payload_hash then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
  return jsonb_build_object('ok',true,'data',jsonb_build_object('accepted',true),'trace_id',trace);
 end if;
 source:=source||private.public_form_consent_evidence(org,f.id,proof);
 rules:=private.crm_form_rules(org,f.id);contact_kind:=private.crm_form_target(body,rules);target_contact:=body->>contact_kind;
 if aux?'target_hashes' then
  aux:=jsonb_set(aux,'{target_hash}',coalesce(aux#>array['target_hashes',contact_kind],'null'::jsonb));
 elsif contact_kind<>'phone' then perform private.fail('SERVICE_UNAVAILABLE');end if;
 if ip_hash is null or ip_hash !~ '^[a-f0-9]{64}$' or aux->>'target_hash' is null or aux->>'target_hash' !~ '^[a-f0-9]{64}$' then perform private.fail('SERVICE_UNAVAILABLE');end if;
 v_target_hash:=encode(extensions.digest(org::text||':'||(aux->>'target_hash'),'sha256'),'hex');
 if aux->>'phase'='preflight' then

  perform pg_advisory_xact_lock(hashtextextended(ip_hash,104));
  bucket:=date_bin(interval '15 minutes',clock_timestamp(),'2000-01-01'::timestamptz);
  insert into core.rate_limit_windows(id,key_hash,dimension,starts_at,ends_at,attempt_count,accepted_count) values(private.new_id(ids,40),ip_hash,'ip',bucket,bucket+interval '15 minutes',1,0)
  on conflict(dimension,key_hash,starts_at) do update set attempt_count=core.rate_limit_windows.attempt_count+1;
  select sum(attempt_count) into n from core.rate_limit_windows where dimension='ip' and key_hash=ip_hash and ends_at>clock_timestamp()-interval '15 minutes';
  if n>(select ip_max from private.p04_public_security where singleton) then return jsonb_build_object('ok',false,'error',jsonb_build_object('code','RATE_LIMITED','retryable',false,'trace_id',trace));end if;
  return jsonb_build_object('ok',true,'data',jsonb_build_object('bot_required',true),'trace_id',trace);
 end if;
 if aux->>'bot_verified' is distinct from 'true' then perform private.fail('BOT_VERIFICATION_FAILED');end if;
 select coalesce(sum(accepted_count),0) into n from core.rate_limit_windows where dimension='target_org' and key_hash=v_target_hash and ends_at>clock_timestamp()-interval '1 hour';
 if n>=(select target_org_max from private.p04_public_security where singleton) then perform private.fail('RATE_LIMITED');end if;
 body:=jsonb_set(body,'{consents}',coalesce((select jsonb_agg(x||jsonb_build_object('source',source,'received_at',clock_timestamp())) from jsonb_array_elements(proof) x),'[]'));
 insert into core.public_applications(id,org_id,center_id,crm_form_id,intake_format,form_rules_snapshot,target_contact,target_hash,state,bot_verified_at,request_reference,source_snapshot,intake)
 values(app_id,org,c,f.id,case when r?'contact_intake' then 'contact' else 'phone' end,rules,target_contact,v_target_hash,'pending',clock_timestamp(),(r->>'client_request_key')::uuid,source,body);
 insert into private.p04_public_requests(key_hash,payload_hash,crm_form_id,application_id) values(v_key_hash,v_payload_hash,f.id,app_id);
 bucket:=date_bin(interval '1 hour',clock_timestamp(),'2000-01-01'::timestamptz);
 insert into core.rate_limit_windows(id,key_hash,dimension,starts_at,ends_at,attempt_count,accepted_count) values(private.new_id(ids,41),v_target_hash,'target_org',bucket,bucket+interval '1 hour',1,1)
 on conflict(dimension,key_hash,starts_at) do update set attempt_count=core.rate_limit_windows.attempt_count+1,accepted_count=core.rate_limit_windows.accepted_count+1;
 return jsonb_build_object('ok',true,'data',jsonb_build_object('accepted',true),'trace_id',trace);
exception when others then
 return jsonb_build_object('ok',false,'error',jsonb_build_object('code',case when SQLSTATE='P0001' then SQLERRM when SQLSTATE in ('40001','40P01','55P03') then 'TEMPORARY_FAILURE' else 'INTEGRITY_VIOLATION' end,'retryable',SQLSTATE in ('40001','40P01','55P03'),'trace_id',trace));
end$function$;
