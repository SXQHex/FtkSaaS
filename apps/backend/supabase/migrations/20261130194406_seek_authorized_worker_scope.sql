begin;

-- Each branch reads at most one binding from the existing (db_role,org_id) key.
-- A NULL row is an authorized global privacy scope. Zero rows is an empty scope.
create function private.ops_next_scope(lane text, previous_org uuid, started boolean)
returns table(org_id uuid) language plpgsql stable security invoker set search_path='' as $$
declare bindings regclass;
begin
 bindings:=case lane
  when 'p01' then 'private.p01_worker_scopes'::regclass when 'p05' then 'private.p05_worker_scopes'::regclass
  when 'p06' then 'private.p06_worker_scopes'::regclass when 'p07' then 'private.p07_worker_scopes'::regclass
  when 'p07_privacy' then 'private.p07_privacy_worker_scopes'::regclass end;
 if bindings is null then perform private.fail('FORBIDDEN');end if;
 return query execute format($seek$
  select candidate.org_id from (
   (select w.org_id,1 as priority from %1$s w where w.db_role=$1 and w.org_id>$2 order by w.org_id limit 1)
   union all
   (select w.org_id,2 from %1$s w where $4 and w.db_role=$1 and w.org_id is null limit 1)
   union all
   (select w.org_id,case when $2 is null and $3 then 1 else 3 end from %1$s w
    where w.db_role=$1 and w.org_id is not null order by w.org_id limit 1)
  ) candidate order by candidate.priority limit 1
 $seek$,bindings) using session_user, previous_org, started, lane='p07_privacy';
end $$;
revoke all on function private.ops_next_scope(text,uuid,boolean) from public,anon,authenticated;

do $migration$
declare
 source text:=pg_get_functiondef('private.ops_begin'::regproc);
 prior text;
begin
 prior:=$prior$orgs uuid[];chosen uuid;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected ops_begin definition';
 end if;
 source:=replace(source,prior,$updated$chosen uuid;$updated$);
 prior:=$prior$ if lane='p01' then select array_agg(w.org_id order by w.org_id) into orgs from private.p01_worker_scopes w where w.db_role=session_user;
 elsif lane='p05' then select array_agg(w.org_id order by w.org_id) into orgs from private.p05_worker_scopes w where w.db_role=session_user;
 else select array_agg(w.org_id order by w.org_id) into orgs from private.p06_worker_scopes w where w.db_role=session_user;end if;
 select u into chosen from unnest(orgs) u where h.last_org is null or u>h.last_org order by u limit 1;chosen:=coalesce(chosen,orgs[1]);
$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected ops_begin definition';
 end if;
 source:=replace(source,prior,$updated$ select s.org_id into chosen from private.ops_next_scope(lane,h.last_org,h.last_started_at is not null) s;
$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p07_ops_begin'::regproc);
 prior text;
begin
 prior:=$prior$orgs uuid[];chosen uuid;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p07_ops_begin definition';
 end if;
 source:=replace(source,prior,$updated$chosen uuid;scoped boolean;$updated$);
 prior:=$prior$ if lane='p07' then select array_agg(w.org_id order by w.org_id) into orgs from private.p07_worker_scopes w where w.db_role=session_user;
 elsif lane='p07_privacy' then select array_agg(w.org_id order by w.org_id nulls first) into orgs from private.p07_privacy_worker_scopes w where w.db_role=session_user;
 else perform private.fail('FORBIDDEN');end if;
 if h.last_started_at is null then chosen:=orgs[1];
 else
  select u into chosen from unnest(orgs) u where u is not null and (h.last_org is null or u>h.last_org) order by u limit 1;
  if not found then chosen:=orgs[1];end if;
 end if;
$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p07_ops_begin definition';
 end if;
 source:=replace(source,prior,$updated$ if lane not in ('p07','p07_privacy') then perform private.fail('FORBIDDEN');end if;
 select s.org_id into chosen from private.ops_next_scope(lane,h.last_org,h.last_started_at is not null) s;
 scoped:=found;
$updated$);
 prior:=$prior$coalesce(cardinality(orgs),0)>0$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p07_ops_begin definition';
 end if;
 source:=replace(source,prior,$updated$scoped$updated$);
 execute source;
end $migration$;

commit;
