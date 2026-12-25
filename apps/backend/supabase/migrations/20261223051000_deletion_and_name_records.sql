begin;
-- XREQ-104 C: what an organization keeps of a linked account's deletion and of
-- its name changes. Both survive the account and leave with the organization.
create table private.organization_account_deletions(
 id uuid primary key,
 org_id uuid not null references core.organizations(id),
 person_id uuid not null,
 request_id uuid not null,
 requested_at timestamptz not null,
 cancellable_until timestamptz,
 outcome text check(outcome in ('completed','cancelled')),
 closed_at timestamptz,
 check((outcome is null)=(closed_at is null)),
 unique(org_id,request_id,person_id)
);
create index organization_account_deletions_request on private.organization_account_deletions(request_id);
create table private.organization_name_changes(
 org_id uuid not null references core.organizations(id),
 event_id uuid not null,
 person_id uuid not null,
 created_at timestamptz not null,
 changes jsonb not null check(jsonb_typeof(changes)='array'),
 primary key(org_id,event_id,person_id)
);
alter table private.organization_account_deletions enable row level security;
alter table private.organization_name_changes enable row level security;
revoke all on private.organization_account_deletions,private.organization_name_changes from public,anon,authenticated;
grant select,insert,update,delete on private.organization_account_deletions,private.organization_name_changes to service_role;

create function private.account_name_changes(p_diff jsonb) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_agg(jsonb_build_object('field',f,'old_value',p_diff#>array['before',f],'new_value',p_diff#>array['after',f]) order by n)
 from unnest(array['display_name','given_name','family_name']) with ordinality names(f,n)
 where p_diff#>array['before',f] is distinct from p_diff#>array['after',f]
$$;
-- A name is an organization's business only while the account is linked to it.
create function private.organization_name_change_record() returns trigger language plpgsql set search_path='' as $$
begin
 insert into private.organization_name_changes(org_id,event_id,person_id,created_at,changes)
 select a.org_id,new.id,a.person_id,new.created_at,c.fields from core.account_links a cross join lateral (select private.account_name_changes(new.diff) fields) c
 where a.account_id=new.account_id and a.state='active' and a.verified_at<=new.created_at and c.fields is not null on conflict do nothing;
 return null;
end$$;
create trigger organization_name_change after insert on private.p07_account_events for each row execute function private.organization_name_change_record();
insert into private.organization_name_changes(org_id,event_id,person_id,created_at,changes)
select a.org_id,e.id,a.person_id,e.created_at,c.fields from core.account_links a join private.p07_account_events e on e.account_id=a.account_id and e.created_at>=a.verified_at
cross join lateral (select private.account_name_changes(e.diff) fields) c where a.state='active' and c.fields is not null on conflict do nothing;
-- A requested deletion has already closed its links; the names from before it stay.
insert into private.organization_name_changes(org_id,event_id,person_id,created_at,changes)
select a.org_id,e.id,a.person_id,e.created_at,c.fields from private.account_delete_links d join core.privacy_requests p on p.id=d.request_id join core.account_links a on a.id=d.account_link_id
join private.p07_account_events e on e.account_id=a.account_id and e.created_at>=a.verified_at and e.created_at<=p.requested_at
cross join lateral (select private.account_name_changes(e.diff) fields) c where c.fields is not null on conflict do nothing;

-- The audit row names no other organization and no request of the platform.
create function private.organization_account_deletion_audit(p_org uuid,p_person uuid,p_action text,p_by_person boolean,p_old text,p_new text) returns void language sql set search_path='' as $$
 insert into core.audit_events(id,org_id,actor_person_id,action,subject_table,subject_id,diff,created_at)
 values((private.ops_uuid_bank(1))[1],p_org,case when p_by_person then p_person end,p_action,'people',p_person,
  jsonb_build_object('changes',jsonb_build_array(jsonb_build_object('field','deletion_state','old_value',p_old,'new_value',p_new))),clock_timestamp())
$$;
create function private.organization_account_deletion_open(p_request uuid,p_audit boolean) returns void language plpgsql set search_path='' as $$
declare linked record;
begin
 for linked in insert into private.organization_account_deletions(id,org_id,person_id,request_id,requested_at,cancellable_until)
  select (private.ops_uuid_bank(1))[1],l.org_id,l.person_id,p.id,p.requested_at,j.cancellable_until
  from private.account_delete_links d join core.account_links l on l.id=d.account_link_id join core.privacy_requests p on p.id=d.request_id join private.p07_privacy_jobs j on j.request_id=p.id
  where d.request_id=p_request on conflict do nothing returning org_id,person_id loop
  if p_audit then perform private.organization_account_deletion_audit(linked.org_id,linked.person_id,'account_delete_apply_v1',true,null,'requested');end if;
 end loop;
end$$;
create function private.organization_account_deletion_close(p_request uuid,p_outcome text) returns void language plpgsql set search_path='' as $$
declare linked record;
begin
 for linked in update private.organization_account_deletions d set outcome=p_outcome,closed_at=clock_timestamp() where d.request_id=p_request and d.outcome is null returning d.org_id,d.person_id loop
  perform private.organization_account_deletion_audit(linked.org_id,linked.person_id,case p_outcome when 'cancelled' then 'account_delete_cancel_v1' else 'privacy_execute_v1' end,p_outcome='cancelled','requested',p_outcome);
 end loop;
end$$;

-- One step of an erasure is finished, waiting or held; the reason stays general.
create function private.erasure_blocked_reason(p_scopes jsonb) returns text language sql immutable set search_path='' as $$
 with states as (select s->>'state' state from jsonb_path_query(coalesce(p_scopes,'{}'),'strict $.**?(@.state.type()=="string")') s)
 select case when exists(select 1 from states where state='held') then 'RETENTION_HOLD'
  when exists(select 1 from states where state='unbound' or state like 'blocked%') then 'SERVICE_NOT_CONFIGURED' end
$$;
create function private.erasure_progress(p_request uuid,p_steps boolean) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('state',case when p.state='completed' or j.state='succeeded' then 'completed' when p.state='cancelled' or j.state='cancelled' then 'cancelled'
    when j.state='failed' or b.reason is not null then 'stuck'
    when p.org_id is null and p.state='requested' and j.cancellable_until>statement_timestamp() then 'withdrawal_period'
    when j.state='retry_wait' then 'retry_wait' else 'running' end,
   'requested_at',p.requested_at,'cancellable_until',case when p.org_id is null and p.state='requested' and j.state<>'failed' and j.cancellable_until>statement_timestamp() then j.cancellable_until end,
   'next_attempt_at',case when p.state not in ('completed','cancelled') and j.state='retry_wait' and not (p.org_id is null and p.state='requested' and j.cancellable_until>statement_timestamp()) then j.next_attempt_at end,
   'reason',case when p.state in ('completed','cancelled') then null when j.state='failed' then 'ERASURE_ATTEMPTS_EXHAUSTED' else b.reason end,
   'completed_at',p.completed_at)
  ||case when p_steps then jsonb_build_object('steps',(select jsonb_agg(jsonb_build_object('step',k,
    'state',case when m.scopes#>>array[k,'state']='completed' then 'completed' when j.state<>'running' and private.erasure_blocked_reason(m.scopes->k) is not null then 'stuck' else 'pending' end) order by n)
    from unnest(array['database','storage','exports','backups']) with ordinality s(k,n))) else '{}' end
 from core.privacy_requests p join private.p07_privacy_jobs j on j.request_id=p.id left join private.p07_privacy_manifests m on m.request_id=p.id
 -- The manifest keeps the last attempt's obstacle until the attempt that is running now has an answer.
 cross join lateral (select case when j.state<>'running' then private.erasure_blocked_reason(m.scopes) end reason) b where p.id=p_request
$$;
create function private.organization_account_deletion_view(d private.organization_account_deletions) returns jsonb language sql stable set search_path='' as $$
 select (case when d.outcome is not null then jsonb_build_object('state',d.outcome,'requested_at',d.requested_at,'cancellable_until',null,'next_attempt_at',null,'reason',null,'completed_at',d.closed_at)
  else coalesce(private.erasure_progress(d.request_id,false),jsonb_build_object('state','stuck','requested_at',d.requested_at,'cancellable_until',null,'next_attempt_at',null,'reason','ERASURE_ATTEMPTS_EXHAUSTED','completed_at',null)) end)
  ||jsonb_build_object('support_reference',upper(right(replace(d.request_id::text,'-',''),12)),'person_id',d.person_id)
$$;

do $patch$
declare body text;pair text[];
begin
 body:=pg_get_functiondef('private.p07_lifecycle_command(text,jsonb,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure);
 pair:=array[$a$ perform private.p07_privacy_enqueue(request_id_v,org,private.new_id(ids,12));$a$,$b$
 if op='account_delete_apply_v1' then perform private.organization_account_deletion_open(request_id_v,true);end if;$b$];
 if length(body)-length(replace(body,pair[1],''))<>length(pair[1]) then raise exception 'DELETION_REQUEST_ANCHOR';end if;
 execute replace(body,pair[1],pair[1]||pair[2]);

 body:=pg_get_functiondef('private.account_delete_withdrawal(text,jsonb,uuid,uuid[])'::regprocedure);
 pair:=array[$a$ out:=jsonb_build_object('ok',true,'data',jsonb_build_object('operation_id',operation,'primary_id',account$a$,$b$ perform private.organization_account_deletion_close(p.id,'cancelled');
$b$];
 if length(body)-length(replace(body,pair[1],''))<>length(pair[1]) then raise exception 'DELETION_CANCEL_ANCHOR';end if;
 execute replace(body,pair[1],pair[2]||pair[1]);

 body:=pg_get_functiondef('private.account_erasure_complete(uuid,uuid)'::regprocedure);
 pair:=array[$a$ update core.accounts set state='deleted'$a$,$b$ perform private.organization_account_deletion_close(request,'completed');
$b$];
 if length(body)-length(replace(body,pair[1],''))<>length(pair[1]) then raise exception 'DELETION_COMPLETE_ANCHOR';end if;
 execute replace(body,pair[1],pair[2]||pair[1]);

 body:=pg_get_functiondef('private.audit_account_records(uuid,uuid,uuid)'::regprocedure);
 if (length(body)-length(regexp_replace(body,'  -- A name is this organization.*?c\.fields is not null\n','')))<200 then raise exception 'NAME_RECORDS_ANCHOR';end if;
 body:=regexp_replace(body,'  -- A name is this organization.*?c\.fields is not null\n',$n$  select e.event_id,e.created_at,'account_profile_update_v1',(select a.account_id from core.account_links a where a.org_id=p_org and a.person_id=e.person_id order by a.state='active' desc,a.created_at desc,a.id limit 1),e.person_id,null,e.changes
  from private.organization_name_changes e where e.org_id=p_org
$n$);
 execute body;

 -- The organization's erasure takes these records, unless a hold keeps the organization.
 body:=pg_get_functiondef('private.p07_privacy_execute(jsonb,uuid[])'::regprocedure);
 pair:=array[$a$  scopes:=jsonb_set(scopes,'{database,organization_contacts}',private.organization_contact_erasure(p.id,org,receipt_id));$a$,$b$
  perform private.organization_work_record_erasure(org);$b$];
 if length(body)-length(replace(body,pair[1],''))<>length(pair[1]) then raise exception 'WORK_RECORD_ERASURE_ANCHOR';end if;
 execute replace(body,pair[1],pair[1]||pair[2]);
end$patch$;
create function private.organization_work_record_erasure(p_org uuid) returns void language plpgsql set search_path='' as $$
begin
 if exists(select 1 from core.retention_holds h where h.org_id=p_org) then return;end if;
 delete from private.notification_dispatches where org_id=p_org;
 delete from private.organization_account_deletions where org_id=p_org;
 delete from private.organization_name_changes where org_id=p_org;
end$$;

-- Requests that are still open today get their row and their request record.
do $open$
declare open_request uuid;
begin
 for open_request in select p.id from core.privacy_requests p where p.kind='account_delete' and p.state not in ('completed','cancelled') loop
  perform private.organization_account_deletion_open(open_request,true);
 end loop;
end$open$;

revoke all on function private.account_name_changes(jsonb),private.organization_name_change_record(),private.organization_account_deletion_audit(uuid,uuid,text,boolean,text,text),
 private.organization_account_deletion_open(uuid,boolean),private.organization_account_deletion_close(uuid,text),private.erasure_blocked_reason(jsonb),private.erasure_progress(uuid,boolean),
 private.organization_account_deletion_view(private.organization_account_deletions),private.organization_work_record_erasure(uuid) from public,anon,authenticated;
grant execute on function private.account_name_changes(jsonb),private.organization_name_change_record(),private.organization_account_deletion_audit(uuid,uuid,text,boolean,text,text),
 private.organization_account_deletion_open(uuid,boolean),private.organization_account_deletion_close(uuid,text),private.erasure_blocked_reason(jsonb),private.erasure_progress(uuid,boolean),
 private.organization_account_deletion_view(private.organization_account_deletions),private.organization_work_record_erasure(uuid) to service_role;
commit;
