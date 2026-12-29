CREATE OR REPLACE FUNCTION private.ops_begin(lane text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict error
declare h private.ops_worker_health;chosen uuid;
begin
 if lane in ('p07','p07_privacy') then return private.p07_ops_begin(lane);end if;
 perform private.ops_identity(lane);
 select * into h from private.ops_worker_health w where w.lane=ops_begin.lane for update;
 if not h.enabled then return jsonb_build_object('enabled',false);end if;
 select s.org_id into chosen from private.ops_next_scope(lane,h.last_org,h.last_started_at is not null) s;
 update private.ops_worker_health w set last_started_at=clock_timestamp(),last_status='running',last_error_code=null,last_org=chosen,ticks=w.ticks+1 where w.lane=ops_begin.lane;
 return jsonb_build_object('enabled',true,'org',chosen);
end$function$;
