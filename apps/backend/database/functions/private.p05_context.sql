CREATE OR REPLACE FUNCTION private.p05_context(org uuid, center uuid, target uuid, ctx jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare typ text:=ctx#>>'{subject,type}';sid uuid:=(ctx#>>'{subject,id}')::uuid;c uuid;s uuid;e uuid;pv uuid;p uuid;
begin
 if private.current_plan_name(org)='starter' then
  if exists(select 1 from private.person_center_relationships q where q.org_id=org and q.person_id=target and q.kind='student') then perform private.starter_assert_selected(org,'student',target);end if;
  perform private.starter_reference_guard(org,ctx#>>'{subject,type}',(ctx#>>'{subject,id}')::uuid);
  perform private.starter_reference_guard(org,'product_versions',(ctx->>'product_version_id')::uuid);
 end if;
 if ctx?'event_registration_preview_id' then
  if center is null then select center_id into c from core.events where org_id=org and id=sid;
  else c:=center;end if;
  if not exists (
   select from private.event_registration_document_contexts(org,c,target,(ctx->>'event_registration_preview_id')::uuid) candidate
   where ctx-'on_behalf_of_person_id'=candidate.context
  ) then perform private.fail('NOT_FOUND');end if;
  perform private.assert_center(org,c);
  return jsonb_build_object('center_id',c,'event_id',sid,'product_version_id',ctx->'product_version_id');
 end if;
 if typ='lesson_requests' and ctx->>'gate'='reservation' then select center_id,person_id into c,p from core.lesson_requests where org_id=org and id=sid;
 elsif typ='sessions' and ctx->>'gate' in ('reservation','attendance') then select center_id,id into c,s from core.sessions where org_id=org and id=sid;
 elsif typ='reservations' and ctx->>'gate' in ('reservation','attendance') then select center_id,session_id,person_id into c,s,p from core.reservations where org_id=org and id=sid;
 elsif typ='events' and ctx->>'gate' in ('event_registration','attendance') then select center_id,id into c,e from core.events where org_id=org and id=sid;
 elsif typ='event_registrations' and ctx->>'gate' in ('event_registration','attendance') then select center_id,event_id,person_id into c,e,p from core.event_registrations where org_id=org and id=sid;
 elsif typ='product_versions' and ctx->>'gate'='sale' then select v.center_id,v.id into c,pv from core.product_versions v where v.org_id=org and v.id=sid;
 elsif typ='sales' and ctx->>'gate'='sale' then select center_id,product_version_id,person_id into c,pv,p from core.sales where org_id=org and id=sid;
 else perform private.fail('VALIDATION_FAILED');end if;
 if c is null or (center is not null and c<>center) or (p is not null and not private.p07_same_person(org,p,target)) then perform private.fail('NOT_FOUND');end if;
 perform private.assert_center(org,c);
 if not exists(select 1 from core.people where org_id=org and id=target and state='active') then perform private.fail('NOT_FOUND');end if;
 if s is not null then
  select sa.product_version_id into pv from core.entitlement_allocations a join core.sales sa on sa.org_id=a.org_id and sa.id=a.sale_id
  join core.reservations r on r.org_id=a.org_id and r.id=a.reservation_id where a.org_id=org and r.session_id=s and private.p07_same_person(org,r.person_id,target) and a.state in ('reserved','consumed') order by a.created_at desc,a.id desc limit 1;
 end if;
 if e is not null then
  select sa.product_version_id into pv from core.event_registrations r join core.entitlement_allocations a on a.org_id=r.org_id and a.event_registration_id=r.id and a.state in ('reserved','consumed') join core.sales sa on sa.org_id=a.org_id and sa.id=a.sale_id where r.org_id=org and r.event_id=e and private.p07_same_person(org,r.person_id,target) order by r.created_at desc,r.id desc limit 1;
 end if;
 if ctx->>'product_version_id' is not null then
  if pv is not null and pv<>(ctx->>'product_version_id')::uuid then perform private.fail('NOT_FOUND');end if;
  pv:=(ctx->>'product_version_id')::uuid;
  if not exists(select 1 from core.product_versions where org_id=org and id=pv) or (s is not null and not private.lesson_scope_matches(org,s,pv)) or (e is not null and not private.event_package_scope_matches(org,e,pv)) then perform private.fail('NOT_FOUND');end if;
 end if;
 return jsonb_build_object('center_id',c,'session_id',s,'event_id',e,'product_version_id',pv);
end$function$;
