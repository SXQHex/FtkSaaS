CREATE OR REPLACE FUNCTION private.studio_impact(o uuid, c uuid, actor uuid, res jsonb, period jsonb, page jsonb, ver bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare lo timestamptz:=(period->>'starts_at')::timestamptz;hi timestamptz:=(period->>'ends_at')::timestamptz;
 bounds private.offset_page_cursor; data jsonb;proof text; scope_key text; n bigint; booked bigint; pending bigint; rows_json jsonb; events_json jsonb; events_n bigint;
begin
 if lo is null or hi is null or hi<=lo then perform private.fail('VALIDATION_FAILED');end if;
 scope_key:=md5(jsonb_build_array(o,c,actor,res->>'kind',(res->>'id')::uuid,lo,hi,ver)::text);
 bounds:=private.offset_page_bounds(page,scope_key);
 with facts as materialized (select * from private.studio_affected(o,c,res,lo,hi)),
 selected as (select * from facts order by starts_at,session_id limit bounds.page_limit offset bounds.page_offset)
 select count(*),coalesce(sum(reservations),0),coalesce(sum(pending_offers),0),
  md5(scope_key||coalesce(string_agg(md5(f::text),'' order by starts_at,session_id),'')),
  (select coalesce(jsonb_agg(to_jsonb(x) order by starts_at,session_id),'[]') from selected x)
 into n,booked,pending,proof,rows_json from facts f;
 with held as (select e.id event_id,e.name,e.state,e.version,e.starts_at,e.ends_at from core.events e
  where e.org_id=o and e.center_id=c and e.state in ('draft','published') and e.attendance_state='open' and e.starts_at<hi and e.ends_at>lo
   and exists(select from core.resource_bookings b where b.org_id=o and b.event_id=e.id
    and b.resource_kind=res->>'kind' and b.resource_id=(res->>'id')::uuid and b.state='active'))
 select count(*),md5(proof||coalesce(string_agg(md5(h::text),'' order by starts_at,event_id),'')),
  (select coalesce(jsonb_agg(to_jsonb(x) order by starts_at,event_id),'[]') from (select * from held order by starts_at,event_id limit 50) x)
 into events_n,proof,events_json from held h;
 data:=private.offset_page_result('[]',bounds,n,'v2:'||encode(sha256(proof::bytea),'hex'),null,statement_timestamp());
 return data||jsonb_build_object('availability_impact',jsonb_build_object('sessions',rows_json,'total',n,
  'events',events_json,'events_total',events_n,'reservations',booked,'pending_offers',pending,'center_version',ver,'proof',proof));
end$function$;
