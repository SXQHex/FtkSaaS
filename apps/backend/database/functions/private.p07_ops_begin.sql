CREATE OR REPLACE FUNCTION private.p07_ops_begin(lane text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict error
declare h private.ops_worker_health;chosen uuid;scoped boolean;
begin
 perform private.ops_identity(lane);
 select * into h from private.ops_worker_health w where w.lane=p07_ops_begin.lane for update;
 if not h.enabled then return jsonb_build_object('enabled',false);end if;
 if lane not in ('p07','p07_privacy') then perform private.fail('FORBIDDEN');end if;
 select s.org_id into chosen from private.ops_next_scope(lane,h.last_org,h.last_started_at is not null) s;
 scoped:=found;
 update private.ops_worker_health w set last_started_at=clock_timestamp(),last_status='running',last_error_code=null,last_org=chosen,ticks=w.ticks+1 where w.lane=p07_ops_begin.lane;
 return jsonb_build_object('enabled',true,'org',chosen,'has_scope',scoped);
end$function$;
