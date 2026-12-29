CREATE OR REPLACE FUNCTION private.p07_lifecycle_command(op text, r jsonb, org uuid, account uuid, operation uuid, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare p private.p07_lifecycle_previews;o core.organizations;s core.saas_subscriptions;request_id_v uuid:=private.new_id(ids,2);ver bigint:=1;scope jsonb;link core.account_links;email_v text;at timestamptz:=clock_timestamp();
begin
 if org is null and op<>'account_delete_apply_v1' then perform private.fail('VALIDATION_FAILED');end if;
 if org is not null then
  select * into o from core.organizations where id=org for update;
  if not exists(select 1 from core.account_links where org_id=org and account_id=account and person_id=o.owner_person_id and state='active' and verified_at is not null) then perform private.fail('FORBIDDEN');end if;
 end if;
 if op='organization_reopen_v1' then
  if o.state<>'closed' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  select * into s from core.saas_subscriptions where org_id=org order by created_at desc,id desc limit 1 for update;
  if s.state<>'active' or s.starts_at is null or s.starts_at>at or s.period_end<=at then perform private.fail('SERVICE_UNAVAILABLE');end if;
  -- Suppress stale queued notifications/automation; preserve their source history.
  update core.outbox_jobs set state='cancelled',lease_until=null,version=version+1 where org_id=org and (kind='in_app' or kind like 'p05.%') and state in ('pending','running','retry_wait');
  update private.p07_closure_epochs set reopened_at=at where org_id=org and reopened_at is null;
  update core.organizations set state='active',closed_at=null,version=version+1 where id=org returning version into ver;
  return jsonb_build_object('data',jsonb_build_object('operation_id',operation,'primary_id',org,'version',ver,'replayed',false,'related','[]'::jsonb),'primary_id',org,'version',ver,'subject','organizations');
 end if;
 select * into p from private.p07_lifecycle_previews where id=(r#>>'{preview,id}')::uuid for update;
 if p.id is null or p.used or p.account_id<>account or p.org_id is distinct from org or p.operation<>op or p.expires_at<=at or p.token_hash is distinct from encode(extensions.digest(r#>>'{preview,token}','sha256'),'hex') then perform private.fail('PREVIEW_STALE');end if;
 if org is null then
  -- Stable lock order across all affected organizations; do not fabricate a tenant for the global request.
  perform 1 from core.organizations where id in (select org_id from core.account_links where account_id=account) order by id for update;
 else
  if o.state in ('deletion_pending','deleted') then perform private.fail('INVALID_STATE_TRANSITION');end if;
 end if;
 if p.snapshot_hash<>private.p07_lifecycle_hash(org,account) then perform private.fail('PREVIEW_STALE');end if;
 if op='organization_close_apply_v1' then
  if o.state<>'active' then perform private.fail('INVALID_STATE_TRANSITION');end if;
  if o.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
  update core.organizations set state='closed',closed_at=at,version=version+1 where id=org returning version into ver;
  insert into private.p07_closure_epochs(org_id,closed_at) values(org,at);
  update core.saas_subscriptions set cancel_at_period_end=true,version=version+1 where org_id=org and not cancel_at_period_end;
  update core.saas_change_requests set state='cancelled',version=version+1 where org_id=org and state='scheduled';
  update private.p07_lifecycle_previews set used=true where id=p.id;
  return jsonb_build_object('data',jsonb_build_object('operation_id',operation,'primary_id',org,'version',ver,'replayed',false,'related','[]'::jsonb),'primary_id',org,'version',ver,'subject','organizations','reason',p.payload->'reason');
 end if;
 perform private.p07_lifecycle_reauth(account,aux);
 if op='account_delete_apply_v1' then
  if private.p07_lifecycle_owner_blocked(account) then perform private.fail('OWNER_TRANSFER_REQUIRED');end if;
  select u.email into email_v from auth.users u join core.accounts a on a.auth_user_id=u.id where a.id=account;
  for link in select * from core.account_links where account_id=account and state='active' order by org_id,id for update loop
   update core.role_assignments set state='inactive',version=version+1 where account_link_id=link.id and state='active';
   update core.permission_overrides set enabled=false,version=version+1 where org_id=link.org_id and person_id=link.person_id and enabled;
   update private.settlement_grants set granted=false,version=version+1 where org_id=link.org_id and person_id=link.person_id and granted;
  end loop;
  insert into private.account_delete_links(request_id,account_link_id) select request_id_v,l.id from core.account_links l where l.account_id=account and l.state='active';
  update core.account_links set state='revoked',version=version+1 where account_id=account and state='active';
  update core.invitations set state='revoked',version=version+1 where state='pending' and (lower(email)=lower(email_v) or inviter_account_id=account);
  update core.accounts set state='deletion_pending',disabled_at=at,version=version+1 where id=account;
  perform private.p07_invalidate_auth_sessions(account);
  scope:=jsonb_build_object('kind','account','account_id',account,'org_id',null,'all_data',false);
 else
  if op<>'organization_delete_apply_v1' or r->>'all_data' is distinct from 'true' or p.payload->>'all_data' is distinct from 'true' then perform private.fail('VALIDATION_FAILED');end if;
  update core.organizations set state='deletion_pending',closed_at=coalesce(closed_at,at),version=version+1 where id=org;
  update core.invitations set state='revoked',version=version+1 where org_id=org and state='pending';
  update core.saas_subscriptions set cancel_at_period_end=true,version=version+1 where org_id=org and not cancel_at_period_end;
  update core.saas_change_requests set state='cancelled',version=version+1 where org_id=org and state='scheduled';
  scope:=jsonb_build_object('kind','organization','account_id',null,'org_id',org,'all_data',true);
 end if;
 insert into core.privacy_requests(id,org_id,kind,requester_account_id,scope,state,requested_at) values(request_id_v,org,case when org is null then 'account_delete' else 'organization_delete' end,account,scope,'requested',at);
 perform private.p07_privacy_enqueue(request_id_v,org,private.new_id(ids,12));
 if op='account_delete_apply_v1' then perform private.organization_account_deletion_open(request_id_v,true);end if;
 insert into private.p07_lifecycle_events(id,account_id,operation_id,action,detail) values(private.new_id(ids,11),account,operation,op,jsonb_build_object('privacy_request_id',request_id_v,'scope',scope,'state','requested'));
 update private.p07_lifecycle_previews set used=true where id=p.id;
 return jsonb_build_object('data',jsonb_build_object('job_id',private.new_id(ids,12),'state','pending'),'primary_id',request_id_v,'version',1,'subject','privacy_requests','reason',p.payload->'reason');
end$function$;
