begin;

create function private.quota_source_usage(target_org uuid,target_sale uuid,period_start timestamptz,period_end timestamptz)
returns table(reserved bigint,consumed bigint) language sql stable security invoker set search_path='' as $$
 select coalesce(sum(a.quantity) filter(where a.state='reserved'),0)::bigint,
        coalesce(sum(a.quantity) filter(where a.state='consumed'),0)::bigint
 from core.entitlement_allocations a
 left join core.reservations r on r.org_id=a.org_id and r.id=a.reservation_id
 left join core.sessions s on s.org_id=r.org_id and s.id=r.session_id
 left join core.event_registrations er on er.org_id=a.org_id and er.id=a.event_registration_id
 left join core.events e on e.org_id=er.org_id and e.id=er.event_id
 where a.org_id=target_org and a.sale_id=target_sale and a.state in ('reserved','consumed')
  and coalesce(s.starts_at,e.starts_at)>=period_start and coalesce(s.starts_at,e.starts_at)<period_end
$$;

create function private.shift_quota_allocation(a core.entitlement_allocations,reserved_delta bigint,consumed_delta bigint)
returns void language plpgsql security invoker set search_path='' as $$
declare at_time timestamptz;
begin
 if (reserved_delta,consumed_delta)=(0,0) or not exists(
  select from core.quota_buckets q where q.org_id=a.org_id and q.sale_id=a.sale_id) then return; end if;
 at_time:=private.allocation_time(a);
 -- Older and newly extended final windows can share a start. Both retain their own interval.
 update core.quota_buckets q set reserved_count=q.reserved_count+reserved_delta,
  consumed_count=q.consumed_count+consumed_delta,version=q.version+1
 where q.org_id=a.org_id and q.sale_id=a.sale_id and q.starts_at<=at_time and at_time<q.ends_at;
end $$;
create function private.track_quota_allocation() returns trigger language plpgsql security invoker set search_path='' as $$
declare old_reserved bigint:=0; old_consumed bigint:=0; new_reserved bigint:=0; new_consumed bigint:=0;
begin
 if tg_op<>'INSERT' then
  old_reserved:=case when old.state='reserved' then old.quantity else 0 end;
  old_consumed:=case when old.state='consumed' then old.quantity else 0 end;
 end if;
 if tg_op<>'DELETE' then
  new_reserved:=case when new.state='reserved' then new.quantity else 0 end;
  new_consumed:=case when new.state='consumed' then new.quantity else 0 end;
 end if;
 if tg_op='UPDATE' and (old.org_id,old.sale_id,old.reservation_id,old.event_registration_id)
  is not distinct from (new.org_id,new.sale_id,new.reservation_id,new.event_registration_id) then
  perform private.shift_quota_allocation(new,new_reserved-old_reserved,new_consumed-old_consumed);
 else
  if tg_op<>'INSERT' then perform private.shift_quota_allocation(old,-old_reserved,-old_consumed); end if;
  if tg_op<>'DELETE' then perform private.shift_quota_allocation(new,new_reserved,new_consumed); end if;
 end if;
 return null;
end $$;

create function private.move_quota_allocations() returns trigger language plpgsql security invoker set search_path='' as $$
declare usage record;
begin
 -- Change existing windows only. The command verifies its final proposal and creates
 -- any new window with the operation's UUID after all session times have moved.
 for usage in
  select a.sale_id,coalesce(sum(a.quantity) filter(where a.state='reserved'),0)::bigint as reserved,
         coalesce(sum(a.quantity) filter(where a.state='consumed'),0)::bigint as consumed
  from (
   select x.sale_id,x.quantity,x.state from core.reservations r
   join core.entitlement_allocations x on x.org_id=r.org_id and x.reservation_id=r.id
   where tg_table_name='sessions' and r.org_id=new.org_id and r.center_id=new.center_id and r.session_id=new.id
   union all
   select x.sale_id,x.quantity,x.state from core.event_registrations er
   join core.entitlement_allocations x on x.org_id=er.org_id and x.event_registration_id=er.id
   where tg_table_name='events' and er.org_id=new.org_id and er.center_id=new.center_id and er.event_id=new.id and x.reservation_id is null
  ) a where a.state in ('reserved','consumed') group by a.sale_id order by a.sale_id
 loop
  update core.quota_buckets q set
   reserved_count=q.reserved_count+case when new.starts_at>=q.starts_at and new.starts_at<q.ends_at then usage.reserved else -usage.reserved end,
   consumed_count=q.consumed_count+case when new.starts_at>=q.starts_at and new.starts_at<q.ends_at then usage.consumed else -usage.consumed end,
   version=q.version+1
  where q.org_id=new.org_id and q.sale_id=usage.sale_id and
   (old.starts_at>=q.starts_at and old.starts_at<q.ends_at)<>(new.starts_at>=q.starts_at and new.starts_at<q.ends_at);
 end loop;
 return null;
end $$;

create trigger session_period_quota after update of starts_at on core.sessions for each row
 when (old.starts_at is distinct from new.starts_at) execute function private.move_quota_allocations();
create trigger event_period_quota after update of starts_at on core.events for each row
 when (old.starts_at is distinct from new.starts_at) execute function private.move_quota_allocations();
create trigger allocation_period_quota after insert or delete or update of org_id,sale_id,reservation_id,event_registration_id,state,quantity
 on core.entitlement_allocations for each row execute function private.track_quota_allocation();

-- Trigger creation holds the source tables against concurrent writers. Reconcile
-- existing bucket IDs and versions only where old reschedules left stale counts.
lock table core.quota_buckets in share row exclusive mode;
with allocations as materialized (
 select a.org_id,a.sale_id,a.state,a.quantity,coalesce(s.starts_at,e.starts_at) as at_time
 from core.entitlement_allocations a
 left join core.reservations r on r.org_id=a.org_id and r.id=a.reservation_id
 left join core.sessions s on s.org_id=r.org_id and s.id=r.session_id
 left join core.event_registrations er on er.org_id=a.org_id and er.id=a.event_registration_id
 left join core.events e on e.org_id=er.org_id and e.id=er.event_id
 where a.state in ('reserved','consumed') and exists(select from core.quota_buckets q where q.org_id=a.org_id and q.sale_id=a.sale_id)
), totals as (
 select q.id,coalesce(sum(a.quantity) filter(where a.state='reserved'),0) as reserved,
  coalesce(sum(a.quantity) filter(where a.state='consumed'),0) as consumed
 from core.quota_buckets q left join allocations a on a.org_id=q.org_id and a.sale_id=q.sale_id
  and a.at_time>=q.starts_at and a.at_time<q.ends_at group by q.id
)
update core.quota_buckets q set reserved_count=t.reserved,consumed_count=t.consumed,version=q.version+1
from totals t where q.id=t.id and (q.reserved_count,q.consumed_count) is distinct from (t.reserved,t.consumed);

CREATE OR REPLACE FUNCTION private.sync_quota(org uuid, sale_id uuid, at_time timestamp with time zone, new_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.sales;p core.product_versions;b record;r bigint;c bigint;
begin
 select * into s from core.sales where org_id=org and id=sale_id;
 select * into p from core.product_versions where org_id=org and id=s.product_version_id;
 if p.kind<>'timed' or p.quota is null then return;end if;
 select * into b from private.quota_bounds(s,p.quota,at_time);
 select usage.reserved,usage.consumed into r,c from private.quota_source_usage(org,s.id,b.starts_at,b.ends_at) usage;
 if r+c>(p.quota->>'limit')::bigint then perform private.fail('QUOTA_EXCEEDED');end if;
 insert into core.quota_buckets(id,org_id,sale_id,starts_at,ends_at,limit_count,reserved_count,consumed_count)
 values(new_id,org,s.id,b.starts_at,b.ends_at,(p.quota->>'limit')::bigint,r,c)
 on conflict(org_id,sale_id,starts_at,ends_at) do update set reserved_count=excluded.reserved_count,consumed_count=excluded.consumed_count,version=core.quota_buckets.version+1;
end$function$;

CREATE OR REPLACE FUNCTION private.available_for(org uuid, sale_id uuid, at_time timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s core.sales;p core.product_versions; b record;used bigint;
begin
 select * into s from core.sales where org_id=org and id=sale_id;
 if not private.sale_active_at(s,at_time) then return 0;end if;
 select * into p from core.product_versions where org_id=org and id=s.product_version_id;
 if p.kind='credits' then return private.credit_available(org,s.id);end if;
 if p.quota is null then return 1;end if;
 select * into b from private.quota_bounds(s,p.quota,at_time);
 select q.reserved_count+q.consumed_count into used from core.quota_buckets q
 where q.org_id=org and q.sale_id=s.id and q.starts_at=b.starts_at and q.ends_at=b.ends_at;
 if not found then
  select u.reserved+u.consumed into used from private.quota_source_usage(org,s.id,b.starts_at,b.ends_at) u;
 end if;
 return greatest(0,(p.quota->>'limit')::bigint-used);
end$function$;

create function private.ensure_quota(target_org uuid,target_sale uuid,at_time timestamptz,bucket_id uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare window_start timestamptz;window_end timestamptz;quota_limit bigint;used bigint;
begin
 select b.starts_at,b.ends_at,(p.quota->>'limit')::bigint into window_start,window_end,quota_limit
 from core.sales s join core.product_versions p on p.org_id=s.org_id and p.id=s.product_version_id
 cross join lateral private.quota_bounds(s,p.quota,at_time) b
 where s.org_id=target_org and s.id=target_sale and p.kind='timed' and p.quota is not null;
 if not found then return; end if;
 select q.reserved_count+q.consumed_count into used from core.quota_buckets q
 where q.org_id=target_org and q.sale_id=target_sale and q.starts_at=window_start and q.ends_at=window_end;
 if not found then
  perform private.sync_quota(target_org,target_sale,at_time,bucket_id);
 elsif used>quota_limit then perform private.fail('QUOTA_EXCEEDED');
 end if;
end $$;

revoke all on function private.quota_source_usage(uuid,uuid,timestamptz,timestamptz),
 private.shift_quota_allocation(core.entitlement_allocations,bigint,bigint),private.track_quota_allocation(),
 private.move_quota_allocations(),private.ensure_quota(uuid,uuid,timestamptz,uuid) from public,anon,authenticated;
grant execute on function private.quota_source_usage(uuid,uuid,timestamptz,timestamptz),
 private.shift_quota_allocation(core.entitlement_allocations,bigint,bigint),private.track_quota_allocation(),
 private.move_quota_allocations(),private.ensure_quota(uuid,uuid,timestamptz,uuid) to service_role;

do $migration$
declare
 source text:=pg_get_functiondef('private.reserve_right'::regproc);
 prior text;
begin
 prior:=$prior$perform private.sync_quota(org,s.id,at_time,private.new_id(ids,offset_i+2));$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected reserve_right definition';
 end if;
 source:=replace(source,prior,$updated$if p.kind='timed' and p.quota is not null then perform private.ensure_quota(org,s.id,at_time,private.new_id(ids,offset_i+2)); end if;$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.set_right_state'::regproc);
 prior text;
begin
 prior:=$prior$ perform private.sync_quota(org,a.sale_id,at_time,private.new_id(ids,offset_i+2));$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected set_right_state definition';
 end if;
 source:=replace(source,prior,$updated$ perform private.ensure_quota(org,a.sale_id,at_time,private.new_id(ids,offset_i+2));$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.schedule_write'::regproc);
 prior text;
begin
 prior:=$prior$  if at_time is not null then perform private.sync_quota(org,q.sale_id,at_time,private.new_id(ids,idx));idx:=idx+1;end if;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected schedule_write definition';
 end if;
 source:=replace(source,prior,$updated$  if at_time is not null then perform private.ensure_quota(org,q.sale_id,at_time,private.new_id(ids,idx));idx:=idx+1;end if;$updated$);
 prior:=$prior$  perform private.sync_quota(org,q.sale_id,at_time,private.new_id(ids,idx));idx:=idx+1;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected schedule_write definition';
 end if;
 source:=replace(source,prior,$updated$  perform private.ensure_quota(org,q.sale_id,at_time,private.new_id(ids,idx));idx:=idx+1;$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.execute_operation'::regproc);
 prior text;
begin
 prior:=$prior$   perform private.sync_quota(org,sale.id,(r#>>'{interval,starts_at}')::timestamptz,private.new_id(p_ids,idx));idx:=idx+1;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected execute_operation definition';
 end if;
 source:=replace(source,prior,$updated$   perform private.ensure_quota(org,sale.id,(r#>>'{interval,starts_at}')::timestamptz,private.new_id(p_ids,idx));idx:=idx+1;$updated$);
 execute source;
end $migration$;

commit;
