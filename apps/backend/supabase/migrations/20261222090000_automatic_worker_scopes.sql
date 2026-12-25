begin;

-- A new organization is served by the ordinary lanes from its first commit.
-- The binding shares the creation transaction: neither can exist without the other.
create function private.bind_new_organization_workers() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into private.p01_worker_scopes(db_role,org_id) values('ftk_ops_p01',new.id) on conflict do nothing;
 insert into private.p05_worker_scopes(db_role,org_id) values('ftk_ops_p05',new.id) on conflict do nothing;
 insert into private.p06_worker_scopes(db_role,org_id) values('ftk_ops_p06',new.id) on conflict do nothing;
 insert into private.p07_worker_scopes(db_role,org_id) values('ftk_ops_p07',new.id) on conflict do nothing;
 return null;
end$$;
revoke all on function private.bind_new_organization_workers() from public,anon,authenticated,service_role;
create trigger bind_new_organization_workers after insert on core.organizations
 for each row execute function private.bind_new_organization_workers();

-- The privacy lane is granted only for the organization whose confirmed deletion was queued.
-- The erasure register fence, retention holds and exact stage approvals still decide what may be erased.
create function private.bind_organization_erasure_worker() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if not exists(
  select 1 from core.privacy_requests r join core.organizations o on o.id=r.org_id
  where r.id=new.request_id and r.org_id=new.org_id and r.kind='organization_delete' and o.state='deletion_pending'
 ) then return null;end if;
 insert into private.p07_privacy_worker_scopes(db_role,org_id) values('ftk_ops_p07_privacy',new.org_id) on conflict do nothing;
 return null;
end$$;
revoke all on function private.bind_organization_erasure_worker() from public,anon,authenticated,service_role;
create trigger bind_organization_erasure_worker after insert on private.p07_privacy_jobs
 for each row when (new.org_id is not null) execute function private.bind_organization_erasure_worker();

-- Lane bindings hold a role name and the retained organization ID, like the privacy binding.
do $migration$
declare
 source text:=pg_get_functiondef('private.organization_live_database_footprint(text)'::regprocedure);
 prior text:=$prior$  when 'private.p07_privacy_worker_scopes' then 'r.org_id=$2'$prior$;
begin
 if array_length(string_to_array(source,prior),1)<>2 then
  raise exception 'Unexpected organization_live_database_footprint definition';
 end if;
 execute replace(source,prior,prior||$added$
  when 'private.p01_worker_scopes' then 'r.org_id=$2'
  when 'private.p05_worker_scopes' then 'r.org_id=$2'
  when 'private.p06_worker_scopes' then 'r.org_id=$2'
  when 'private.p07_worker_scopes' then 'r.org_id=$2'$added$);
end$migration$;

commit;
