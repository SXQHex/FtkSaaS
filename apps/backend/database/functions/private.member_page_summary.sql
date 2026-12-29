CREATE OR REPLACE FUNCTION private.member_page_summary(org uuid, center uuid, actor uuid, target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare members uuid[]:=private.p07_person_members(org,target);stamp timestamptz:=statement_timestamp();self boolean:=private.p07_same_person(org,actor,target);
 org_reader boolean:=private.is_org_reader(org,actor);cm boolean:=private.is_manager(org,actor,center);rights jsonb;debt jsonb;lesson jsonb;data jsonb;timed boolean;request jsonb:=jsonb_build_object('org_id',org,'center_id',center,'person_id',target);
begin
 if center is null then perform private.fail('VALIDATION_FAILED');end if;
 if not private.center_accessible(org,center) then perform private.fail('NOT_FOUND');end if;
 -- The no-session entitlement reader's original person/role boundary.
 if not (self or org_reader or (cm and private.person_operational_access(org,actor,center,target))) then rights:='{"status":"restricted"}';
 elsif not private.member_summary_enabled(org,array['entitlements_get_v1'],request) then rights:='{"status":"not_enabled"}';
 else
  timed:=true;
  begin perform private.require_feature(org,'F16');exception when sqlstate 'P0001' then if sqlerrm='PLAN_FEATURE_UNAVAILABLE' then timed:=false;else raise;end if;end;
  select jsonb_build_object('status','available','available_credits',coalesce(sum(greatest(0,private.available_for(org,s.id,stamp))) filter(where p.kind='credits'),0)::text)
   ||case when timed then jsonb_build_object('available_timed_packages',count(*) filter(where p.kind='timed' and private.available_for(org,s.id,stamp)>0)) else '{}'::jsonb end
   into rights from core.sales s join core.product_versions p on p.org_id=s.org_id and p.id=s.product_version_id
   where s.org_id=org and s.center_id=center and s.person_id=any(members) and (p.kind='credits' or timed);
 end if;
 -- A collector reads the debt they collect, with the finance_get boundary.
 if not (self or org_reader or private.person_finance_reader(org,actor,center)) or (not self and not exists(select 1 from private.person_center_relationships x where x.org_id=org and x.center_id=center and x.person_id=any(members))) then debt:='{"status":"restricted"}';
 elsif not private.member_summary_enabled(org,array['finance_get_v1'],request) then debt:='{"status":"not_enabled"}';
 else
  select coalesce(jsonb_agg(jsonb_build_object('currency',x.currency,'remaining_minor',x.remaining::text) order by x.currency),'[]'::jsonb) into data
   from (
    select d.currency,sum(balance.remaining_minor) remaining from core.debts d
    cross join lateral (
     select f.remaining_minor from private.debt_balance_facts f
     where (f.org_id,f.center_id,f.id)=(d.org_id,d.center_id,d.id) offset 0
    ) balance
    where d.org_id=org and d.center_id=center and d.person_id=any(members)
    group by d.currency
   ) x where x.remaining>0;
  debt:=jsonb_build_object('status','available','by_currency',data);
 end if;
 if not private.schedule_scope(org,actor,center) then lesson:='{"status":"restricted"}';
 elsif not private.member_summary_enabled(org,array['reservation_list_v1','session_get_v1'],request) then lesson:='{"status":"not_enabled"}';
 else
  -- Existing schedule_sessions_interval plus active_reservation supports a
  -- future-session lookup; no client or server pagination through old bookings.
  select jsonb_build_object('session_id',s.id,'starts_at',s.starts_at,'ends_at',s.ends_at) into data
   from (
    select x.* from core.sessions x where x.org_id=org and x.center_id=center
     and x.id in (select b.session_id from core.reservations b where b.org_id=org and b.center_id=center
      and b.person_id=any(members) and b.state='active')
    offset 0 -- keeps the per-session authorization below off unbooked sessions
   ) s where s.org_id=org and s.center_id=center
    and s.state='planned' and s.actual_started_at is null and s.starts_at>=stamp
    and private.session_readable(org,actor,s.id)
    and private.member_summary_enabled(org,array['session_get_v1'],request||jsonb_build_object('session_id',s.id))
    and exists(select 1 from core.reservations v where v.org_id=s.org_id and v.center_id=s.center_id and v.session_id=s.id
     and v.person_id=any(members) and v.state='active'
     and (org_reader or cm or private.schedule_staff(org,actor,center) or private.p07_same_person(org,v.person_id,actor) or private.session_assignee(org,actor,s.id)))
   order by s.starts_at,s.id limit 1;
  lesson:=jsonb_build_object('status','available','lesson',data);
 end if;
 return jsonb_build_object('as_of',stamp,'rights',rights,'debt',debt,'next_lesson',lesson);
end$function$;
