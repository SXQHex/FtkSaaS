-- XREQ-105: the account link directory shows when a person was linked and the
-- last day they used this organization. Native sessions are shared by every
-- organization of an account, so their times are never used here.
begin;

-- One calendar day per link: no time, device, center or operation.
create table private.account_link_usage(
 link_id uuid primary key references core.account_links(id) on delete cascade,
 last_used_on date not null
);
alter table private.account_link_usage enable row level security;
revoke all on private.account_link_usage from public,anon,authenticated;
grant select,insert,update,delete on private.account_link_usage to service_role;

-- The day is the used center's day, otherwise the organization's first center's.
-- Only the first request of a day writes; one that would wait for another skips.
create function private.account_link_used(p_org uuid,p_center uuid,p_account uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare link uuid;today date;
begin
 select l.id into link from core.account_links l
 where l.org_id=p_org and l.account_id=p_account and l.state='active' and l.verified_at is not null;
 if link is null then return;end if;
 today:=(clock_timestamp() at time zone coalesce(
  (select c.timezone from core.centers c where c.org_id=p_org and c.id=p_center),
  (select c.timezone from core.centers c where c.org_id=p_org order by c.created_at,c.id limit 1),'UTC'))::date;
 if exists(select 1 from private.account_link_usage u where u.link_id=link and u.last_used_on>=today) then return;end if;
 if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('account_link_usage:'||link::text,0)) then return;end if;
 insert into private.account_link_usage as u(link_id,last_used_on) values(link,today)
 on conflict(link_id) do update set last_used_on=excluded.last_used_on where u.last_used_on<excluded.last_used_on;
end$$;
revoke all on function private.account_link_used(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.account_link_used(uuid,uuid,uuid) to service_role;

do $patch$
declare target regprocedure;anchor text;replacement text;body text;
begin
 for target,anchor,replacement in values
 -- Authorized requests only: a rejected one rolls this back. The Data API center
 -- list and a worker acting for the person are not the person using the app.
 ('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure,
  $a$  mode:=private.organization_operation_mode(p_operation,r,org,person,owner,platform,perm_code,billing);
$a$,$b$  mode:=private.organization_operation_mode(p_operation,r,org,person,owner,platform,perm_code,billing);
  if not data_api and p_aux->>'phase' is distinct from 'p06_authorize_original' then
   perform private.account_link_used(org,center,actor.id);
  end if;
$b$),
 ('private.account_person_directory(jsonb,uuid,uuid,uuid,uuid)'::regprocedure,
  $a$'can_send_invitation',private.directory_resend_allowed(org,center,actor,(x->>'id')::uuid))) order by n)$a$,
  $b$'can_send_invitation',private.directory_resend_allowed(org,center,actor,(x->>'id')::uuid))
   ||coalesce((select jsonb_build_object('linked_at',l.created_at,'last_used_on',u.last_used_on)
    from core.account_links l left join private.account_link_usage u on u.link_id=l.id
    where l.org_id=org and l.id=(x->>'link_id')::uuid),'{}'::jsonb)) order by n)$b$),
 ('private.account_security_history_minimize(uuid)'::regprocedure,
  $a$ delete from private.account_last_countries where account_id=a.id;$a$,
  $b$ delete from private.account_last_countries where account_id=a.id;
 delete from private.account_link_usage u using core.account_links l where l.id=u.link_id and l.account_id=a.id;$b$),
 ('private.organization_live_database_erasure(uuid,uuid,uuid)'::regprocedure,
  $a$ delete from private.audit_attempts where org_id=target_org;$a$,
  $b$ delete from private.audit_attempts where org_id=target_org;
 delete from private.account_link_usage u using core.account_links l where l.id=u.link_id and l.org_id=target_org;$b$)
 loop
  body:=pg_get_functiondef(target);
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Account link usage anchor drift: %',target;end if;
  execute replace(body,anchor,replacement);
 end loop;
end$patch$;

notify pgrst,'reload schema';
commit;
