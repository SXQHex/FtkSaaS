CREATE OR REPLACE FUNCTION private.p07_merge(op text, r jsonb, org uuid, center uuid, actor uuid, account uuid, operation uuid, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare ctx jsonb;source uuid;target uuid;snap jsonb;payload jsonb;preview core.previews;preview_private private.preview_payloads;vsource bigint;vtarget bigint;dep jsonb;blocks jsonb;pid uuid;token text;scoped_hash text;req core.merge_requests;approval uuid;c uuid;ref record;members uuid[];has_link boolean;grant_owner uuid;
begin
 ctx:=private.p07_merge_access(op,r,org,center,actor,account);source:=(ctx->>'source_id')::uuid;target:=(ctx->>'target_id')::uuid;snap:=ctx->'snapshot';
 if op='person_merge_preview_v1' then
  if r?'reason' and (r->>'reason' is null or btrim(r->>'reason')='' or length(r->>'reason')>2000) then perform private.fail('VALIDATION_FAILED');end if;
  if coalesce(r->>'decision','merge') not in ('merge','not_duplicate') then perform private.fail('VALIDATION_FAILED');end if;
  if r->>'decision'='not_duplicate' and (r->>'reason' is null or center is null or private.merge_review_person(org,center,actor,source,false) is null or private.merge_review_person(org,center,actor,target,false) is null) then perform private.fail('VALIDATION_FAILED');end if;
  if exists(select 1 from core.people p where p.org_id=org and p.id in (source,target) and p.state<>'active') then perform private.fail('PREVIEW_STALE');end if;
  select version into vsource from core.people where org_id=org and id=source;select version into vtarget from core.people where org_id=org and id=target;
  token:=aux->>'token';if token is null then perform private.fail('INTEGRITY_VIOLATION');end if;pid:=private.new_id(ids,2);
  dep:=jsonb_build_object('versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','people','id',source),'version',vsource),jsonb_build_object('entity',jsonb_build_object('type','people','id',target),'version',vtarget)),'policy_hashes',jsonb_build_array(snap->>'hash'),'permission_hash',private.p07_merge_authority(org,account));
  scoped_hash:=md5(jsonb_build_object('actor',account,'org',org,'source',source,'target',target,'centers',snap->'centers')::text);
  blocks:=case when coalesce(r->>'decision',payload->>'decision')='not_duplicate' then '[]'::jsonb else private.p07_merge_conflicts(org,source,target) end;
  select coalesce(jsonb_agg(x||jsonb_build_object('trace_id',private.new_id(ids,1))),'[]'::jsonb) into blocks from jsonb_array_elements(blocks) x;
  insert into core.previews(id,org_id,operation,actor_account_id,scope_hash,dependencies,result,state) values(pid,org,op,account,scoped_hash,dep,'{}','current');
  payload:=jsonb_build_object('source_id',source,'target_id',target,'snapshot',snap,'account',account,'authority_hash',private.p07_merge_authority(org,account),'center_id',center,'reason',r->'reason','decision',coalesce(r->>'decision','merge'));
  insert into private.preview_payloads values(pid,payload,clock_timestamp()+interval '15 minutes',encode(extensions.digest(token,'sha256'),'hex'));
  return jsonb_build_object('data',jsonb_build_object('id',pid,'token',token,'scope_hash',scoped_hash,'dependencies',dep,'effects',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','people','id',source),'action','adjust','reason',case when r->>'decision'='not_duplicate' then 'Mark this pair as not duplicate in this center; no identity or history transfer' else 'merge alias; history IDs and center ownership retained' end)),'blockers',blocks,'merge_summary',jsonb_build_object('source_id',source,'target_id',target,'affected_center_ids',snap->'centers','required_approval_center_ids',case when r->>'decision'='not_duplicate' then '[]'::jsonb else (select coalesce(jsonb_agg(x),'[]') from jsonb_array_elements_text(snap->'centers') x where not private.is_manager(org,actor,x::uuid)) end,'linked_history',coalesce(r->>'decision','merge')<>'not_duplicate','reason',r->'reason','decision',coalesce(r->>'decision','merge')),'expires_at',(select expires_at from private.preview_payloads where preview_id=pid)),'primary_id',pid,'subject','previews');
 end if;
 select p.* into preview from core.previews p where p.id=(ctx->>'preview_id')::uuid for update;payload:=ctx->'payload';select * into preview_private from private.preview_payloads where preview_id=preview.id;
 if preview.state<>'current' or preview_private.expires_at<=clock_timestamp() or snap->>'hash' is distinct from payload#>>'{snapshot,hash}' or private.p07_merge_authority(org,(payload->>'account')::uuid) is distinct from payload->>'authority_hash' then perform private.fail('PREVIEW_STALE');end if;
 if r?'reason' and r->>'reason' is distinct from payload->>'reason' then perform private.fail('PREVIEW_STALE');end if;
 if payload->>'decision'='not_duplicate' then
  if op<>'person_merge_apply_v1' then perform private.fail('VALIDATION_FAILED');end if;
  if center is distinct from (payload->>'center_id')::uuid then perform private.fail('FORBIDDEN');end if;
  return private.merge_review_dismiss(jsonb_build_object('reason',payload->'reason'),org,(payload->>'center_id')::uuid,actor,account,source,target,preview.id,ids);
 end if;
 blocks:=private.p07_merge_conflicts(org,source,target);if jsonb_array_length(blocks)>0 then perform private.fail(blocks->0->>'code');end if;
 insert into core.merge_requests(id,org_id,source_person_id,target_person_id,preview_id,state,reason,decision_center_id,affected_center_ids) values(private.new_id(ids,11),org,source,target,preview.id,'pending',payload->>'reason',center,array(select x::uuid from jsonb_array_elements_text(snap->'centers') x)) on conflict(org_id,preview_id) do nothing;
 select m.* into req from core.merge_requests m where m.org_id=org and m.preview_id=preview.id for update;
 if op='person_merge_approve_v1' then
  c:=(r->>'approval_center_id')::uuid;approval:=private.new_id(ids,12);
  insert into core.merge_approvals(id,org_id,center_id,merge_request_id,approver_person_id,scope_hash,approved_at) values(approval,org,c,req.id,actor,snap->>'hash',clock_timestamp()) on conflict(org_id,merge_request_id,center_id) do update set approver_person_id=excluded.approver_person_id,scope_hash=excluded.scope_hash,approved_at=excluded.approved_at,version=core.merge_approvals.version+1 returning id into approval;
  insert into private.p07_merge_approval_context values(approval,account,private.p07_merge_authority(org,account)) on conflict(approval_id) do update set account_id=excluded.account_id,authority_hash=excluded.authority_hash;
  return jsonb_build_object('primary_id',approval,'version',(select version from core.merge_approvals where id=approval),'subject','merge_approvals');
 end if;
 for c in select value::uuid from jsonb_array_elements_text(snap->'centers') loop
  if not private.is_manager(org,actor,c) and not exists(select 1 from core.merge_approvals m join private.p07_merge_approval_context a on a.approval_id=m.id where m.org_id=org and m.merge_request_id=req.id and m.center_id=c and m.scope_hash=snap->>'hash' and private.person_for(org,a.account_id)=m.approver_person_id and private.is_manager(org,m.approver_person_id,c) and a.authority_hash=private.p07_merge_authority(org,a.account_id)) then perform private.fail('APPROVAL_REQUIRED');end if;
 end loop;
 members:=private.p07_person_members(org,source); update private.subscriber_numbers n set person_id=target where n.org_id=org and n.person_id=any(members);
 select l.person_id into grant_owner from core.account_links l where l.org_id=org and l.person_id=any(members) and l.state='active' and l.verified_at is not null;has_link:=grant_owner is not null;
 perform private.starter_merge_scope(org,members,target);
 -- Current operational references move; inactive rows remain linked history.
 for ref in select * from (values('center_relationships','center_id,kind'),('person_disciplines','center_id,discipline_id,kind')) v(tab,keys) loop
  execute format('update core.%I s set state=''inactive'',version=s.version+1 where s.org_id=$1 and s.person_id=any($2) and s.state=''active'' and exists(select 1 from core.%I t where t.org_id=s.org_id and t.person_id=$3 and t.state=''active'' and %s)',ref.tab,ref.tab,(select string_agg(format('t.%I is not distinct from s.%I',k,k),' and ') from unnest(string_to_array(ref.keys,',')) k)) using org,members,target;
  execute format('update core.%I s set person_id=$3,version=s.version+1 where s.org_id=$1 and s.person_id=any($2) and s.state=''active''',ref.tab) using org,members,target;
 end loop;
 for ref in select * from (values('reservations',array['active']),('event_registrations',array['active']),('event_payment_preparations',array['prepared']),('lesson_requests',array['pending','alternative_offered']),('waitlist_entries',array['waiting','offered']),('seat_offers',array['active']),('session_assignments',array['active']),('class_assignments',array['active'])) v(tab,states) loop
  execute format('update core.%I s set person_id=$3,version=s.version+1 where s.org_id=$1 and s.person_id=any($2) and s.state=any($4)'||case when ref.tab='session_assignments' then ' and exists(select 1 from core.sessions p where p.org_id=s.org_id and p.id=s.session_id and p.state=''planned'' and p.actual_started_at is null)' else '' end,ref.tab) using org,members,target,ref.states;
 end loop;
 update core.negative_limit_overrides s set person_id=target,version=s.version+1 where s.org_id=org and s.person_id=source and not exists(select 1 from core.negative_limit_overrides t where t.org_id=org and t.person_id=target and t.center_id=s.center_id and t.discipline_id=s.discipline_id);
 for ref in select unnest(array['resource_bookings','availability_rules','availability_exceptions']) tab loop
  execute format('update core.%I x set resource_id=$3,version=x.version+1 where x.org_id=$1 and x.resource_kind=''person'' and x.resource_id=any($2)'||' and x.state=''active''',ref.tab) using org,members,target;
 end loop;
 if has_link then
  update core.role_assignments s set state='inactive',version=s.version+1 where s.org_id=org and (s.person_id=any(members) or s.person_id=target) and s.state='active' and not (s.role='instructor' and s.account_link_id is null) and not exists(select 1 from core.account_links l where l.id=s.account_link_id and l.org_id=s.org_id and l.state='active' and l.verified_at is not null);
  update core.account_links l set person_id=target,version=l.version+1 where l.org_id=org and l.person_id=any(members) and l.state='active';
  update core.role_assignments s set state='inactive',version=s.version+1 where s.org_id=org and s.person_id=any(members) and s.state='active' and exists(select 1 from core.role_assignments t where t.org_id=org and t.person_id=target and t.state='active' and t.role=s.role and t.scope_center_id is not distinct from s.scope_center_id);
  update core.role_assignments s set person_id=target,version=s.version+1 where s.org_id=org and s.person_id=any(members) and s.state='active' and exists(select 1 from core.account_links l where l.id=s.account_link_id and l.org_id=s.org_id and l.state='active' and l.verified_at is not null);
  update core.permission_overrides s set enabled=false,version=s.version+1 where s.org_id=org and s.person_id=any(members) and exists(select 1 from core.permission_overrides t where t.org_id=org and t.person_id=target and t.center_id=s.center_id and t.permission=s.permission);
  update core.permission_overrides s set person_id=target,version=s.version+1 where s.org_id=org and s.person_id=grant_owner and s.enabled;
  update private.settlement_grants s set granted=false,version=s.version+1 where s.org_id=org and s.person_id=any(members) and exists(select 1 from private.settlement_grants t where t.org_id=org and t.person_id=target and t.center_id is not distinct from s.center_id);
  update private.settlement_grants s set person_id=target,version=s.version+1 where s.org_id=org and s.person_id=grant_owner and s.granted;
  update core.permission_overrides s set enabled=false,version=s.version+1 where s.org_id=org and s.person_id=any(members) and s.enabled;
  update private.settlement_grants s set granted=false,version=s.version+1 where s.org_id=org and s.person_id=any(members) and s.granted;
  update core.organizations o set owner_person_id=target,version=o.version+1 where o.id=org and o.owner_person_id=any(members);
 else
  update core.permission_overrides s set enabled=false,version=s.version+1 where s.org_id=org and s.person_id=any(members) and s.enabled;
  update private.settlement_grants s set granted=false,version=s.version+1 where s.org_id=org and s.person_id=any(members) and s.granted;
 end if;
 update core.people p set state='merged',merged_into_id=target,version=p.version+1 where p.org_id=org and p.id=any(members);
 update core.role_assignments s set state='inactive',version=s.version+1
 where s.org_id=org and s.person_id=any(members) and s.role='instructor' and s.account_link_id is null and s.state='active'
 and exists(select 1 from core.role_assignments t where t.org_id=org and t.person_id=target and t.role='instructor' and t.state='active' and t.scope_center_id=s.scope_center_id);
 with ranked as (select id,row_number() over(partition by scope_center_id order by created_at,id) n from core.role_assignments
  where org_id=org and person_id=any(members) and role='instructor' and account_link_id is null and state='active')
 update core.role_assignments s set state='inactive',version=s.version+1 from ranked r where s.id=r.id and r.n>1;
 update core.role_assignments s set person_id=target,version=s.version+1
 where s.org_id=org and s.person_id=any(members) and s.role='instructor' and s.account_link_id is null and s.state='active';
 update core.people p set version=p.version+1 where p.org_id=org and p.id=target returning p.version into vtarget;
 update core.merge_requests set state='accepted',decided_at=clock_timestamp(),version=version+1 where id=req.id;
 update core.previews set state='applied',version=version+1 where id=preview.id;
 return jsonb_build_object('primary_id',target,'version',vtarget,'subject','people','audit_reason',payload->>'reason','audit',jsonb_build_object('source_id',source,'target_id',target,'merge_request_id',req.id));
end$function$;
