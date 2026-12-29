CREATE OR REPLACE FUNCTION private.organization_media_erase(target_request uuid, target_org uuid, stage_receipt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare skey text:='organization:'||target_org::text;j private.p07_privacy_jobs;
 privacy_target core.privacy_requests;proof private.organization_media_erasures;
 asset_ids uuid[];history_ids uuid[];pointer_count bigint;byte_count bigint;source_digest text;
begin
 perform private.p07_privacy_scope(target_org);
 perform 1 from private.organization_managed_file_erasure_scopes s where s.db_role=session_user
  and s.request_id=target_request and s.instance_id=(pg_catalog.pg_control_system()).system_identifier::text for share;
 if not found then perform private.fail('FORBIDDEN');end if;
 select * into j from private.p07_privacy_jobs where request_id=target_request and org_id=target_org for update;
 if j.id is null or j.state<>'running' or j.lease_until is null or j.lease_until<=clock_timestamp()
  then perform private.fail('OPERATION_IN_PROGRESS');end if;
 select * into privacy_target from core.privacy_requests p where p.id=target_request and p.org_id=target_org
  and p.kind='organization_delete' and p.state in ('requested','running','partial')
  and p.scope=jsonb_build_object('kind','organization','org_id',target_org,'account_id',null,'all_data',true) for share;
 if privacy_target.id is null or not exists(select 1 from core.organizations where id=target_org and state='deletion_pending' for share)
  or private.p07_owns_privacy_stage(j,stage_receipt) is not true
  then perform private.fail('FORBIDDEN');end if;
 select * into proof from private.organization_media_erasures where request_id=target_request and org_id=target_org;

 if exists(select 1 from private.settings_media_assets where scope_key=skey)
  or exists(select 1 from private.settings_media_current where scope_key=skey)
  or exists(select 1 from private.settings_media_history where scope_key=skey) then
  if proof.completed_at is not null then return jsonb_build_object('state','blocked_reappearance');end if;
  if proof.request_id is not null then perform private.fail('INTEGRITY_VIOLATION');end if;
  begin
   lock table core.retention_holds in share mode nowait;
   lock table private.settings_media_assets,private.settings_media_current,private.settings_media_history in share row exclusive mode nowait;
  exception when lock_not_available then
   return jsonb_build_object('state','retry_wait');
  end;

  select coalesce(array_agg(a.id order by a.id),'{}'),coalesce(sum(octet_length(a.body)),0),
   encode(extensions.digest(coalesce(jsonb_agg(jsonb_build_array(a.id,octet_length(a.body),a.checksum) order by a.id),'[]'::jsonb)::text,'sha256'),'hex')
  into asset_ids,byte_count,source_digest from private.settings_media_assets a where a.scope_key=skey;
  select coalesce(array_agg(h.operation_id order by h.operation_id),'{}') into history_ids
  from private.settings_media_history h where h.scope_key=skey;
  select count(*) into pointer_count from private.settings_media_current c where c.scope_key=skey;
  if cardinality(asset_ids)+cardinality(history_ids)+pointer_count=0 then return null;end if;

  if exists(select 1 from core.retention_holds h
    where (h.org_id=target_org or h.org_id is null)
     and h.subject_id=any(array[target_org,target_request,privacy_target.requester_account_id]||asset_ids||history_ids))
   then return jsonb_build_object('state','held');end if;
  if exists(select 1 from private.settings_media_assets a where a.id=any(asset_ids)
     and encode(extensions.digest(a.body,'sha256'),'hex')<>a.checksum)
   or exists(select 1 from private.settings_media_current c where c.asset_id is not null
    and (c.scope_key=skey) is distinct from (c.asset_id=any(asset_ids)))
   or exists(select 1 from private.settings_media_history h where
     ((h.scope_key=skey) is distinct from (h.before_asset_id=any(asset_ids)) and h.before_asset_id is not null)
     or ((h.scope_key=skey) is distinct from (h.after_asset_id=any(asset_ids)) and h.after_asset_id is not null))
   or exists(select 1 from core.operation_receipts r where r.id=any(history_ids)
    and (r.org_id is distinct from target_org or r.operation<>'settings_update_v1'
     or r.state not in ('succeeded','result_expired')))
   then return jsonb_build_object('state','blocked_mixed_media');end if;

  if j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
  insert into private.organization_media_erasures(request_id,org_id,operation_id,worker_role,permit_transaction,
   erased_asset_ids,asset_bytes,history_rows,pointer_rows,sources_sha256)
  values(target_request,target_org,stage_receipt,session_user,pg_catalog.pg_current_xact_id(),asset_ids,byte_count,
   cardinality(history_ids),pointer_count,source_digest);
  delete from private.settings_media_current where scope_key=skey;
  delete from private.settings_media_history where scope_key=skey and operation_id=any(history_ids);
  delete from private.settings_media_assets where scope_key=skey and id=any(asset_ids);
  if exists(select 1 from private.settings_media_current where scope_key=skey)
   or exists(select 1 from private.settings_media_history where scope_key=skey)
   or exists(select 1 from private.settings_media_assets where scope_key=skey)
   then perform private.fail('INTEGRITY_VIOLATION');end if;
  if j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
  update private.organization_media_erasures set completed_at=clock_timestamp(),permit_transaction=null
   where request_id=target_request returning * into proof;
 end if;
 if proof.completed_at is null then return null;end if;
 return jsonb_build_object('state','completed','assets',cardinality(proof.erased_asset_ids),'asset_bytes',proof.asset_bytes,
  'history_rows',proof.history_rows,'pointer_rows',proof.pointer_rows,'sources_sha256',proof.sources_sha256);
end$function$;
