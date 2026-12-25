-- XREQ-102: one audit row for an import and one for an export, instant
-- corrections leave the tracked list once applied, calendar links and a
-- member's own name change are listed. The center of a command outlives the
-- 30-day request copy, so rows of deleted subjects stay in the audit list.
begin;

-- The request copy in p06_contexts is erased after 30 days; only its center is kept.
create table private.operation_centers(
 receipt_id uuid primary key references core.operation_receipts(id) on delete cascade,
 org_id uuid not null,
 center_id uuid not null
);
create index operation_centers_org on private.operation_centers(org_id);
alter table private.operation_centers enable row level security;
revoke all on private.operation_centers from public,anon,authenticated;
grant select,insert on private.operation_centers to service_role;

create function private.operation_center_record() returns trigger
 language plpgsql set search_path='' as $function$
begin
 insert into private.operation_centers(receipt_id,org_id,center_id)
 values(new.receipt_id,new.org_id,(new.request->>'center_id')::uuid) on conflict(receipt_id) do nothing;
 return null;
end$function$;
revoke all on function private.operation_center_record() from public,anon,authenticated;
create trigger operation_center_record after insert on private.p06_contexts for each row
 when (new.org_id is not null and new.request->>'center_id' is not null) execute function private.operation_center_record();

insert into private.operation_centers(receipt_id,org_id,center_id)
select c.receipt_id,c.org_id,(c.request->>'center_id')::uuid from private.p06_contexts c
where c.org_id is not null and c.request->>'center_id' is not null;

do $patch$
declare source text;prior text;
begin
 source:=pg_get_functiondef('private.organization_live_database_footprint(text)'::regprocedure);
 prior:=$t$  when 'private.audit_event_sessions' then$t$;
 if cardinality(string_to_array(source,prior))<>2 then raise exception 'Organization footprint anchor drift';end if;
 execute replace(source,prior,$t$  when 'private.operation_centers' then 'r.org_id=$2 and r.receipt_id=any($8)'
$t$||prior);

 source:=pg_get_functiondef('private.audit_visible_events(uuid,uuid,uuid,uuid[],boolean)'::regprocedure);
 prior:=$t$case when s.relation='missing' then 'center' else s.relation end$t$;
 if cardinality(string_to_array(source,prior))<>2 then raise exception 'Audit missing scope anchor drift';end if;
 source:=replace(source,prior,$t$case when s.relation<>'missing' then s.relation when o.receipt_id is null then 'organization' else 'center' end$t$);
 prior:=$t$ from events e join scopes s on s.t=e.t and s.i=e.i$t$;
 if cardinality(string_to_array(source,prior))<>2 then raise exception 'Audit visible join anchor drift';end if;
 source:=replace(source,prior,prior||$t$
 left join private.operation_centers o on s.relation='missing' and o.receipt_id=e.operation_id and o.org_id=p_org$t$);
 prior:=$t$  or s.relation='missing' and (org_reader or manager) 
   and coalesce((select c.org_id=p_org and c.request->>'center_id'=p_center::text from private.p06_contexts c where c.receipt_id=e.operation_id),false)$t$;
 if cardinality(string_to_array(source,prior))<>2 then raise exception 'Audit missing center anchor drift';end if;
 execute replace(source,prior,$t$  -- A deleted subject has only the center its command named; without one the
  -- row belongs to no known center and stays with organization readers.
  or s.relation='missing' and (o.center_id=p_center and (org_reader or manager) or o.receipt_id is null and org_reader)$t$);
end$patch$;

-- Whether the rows of an export can name or identify a person, from its report,
-- grouping and columns. Unknown reports count as personal.
create function private.report_export_personal(r jsonb) returns boolean
 language sql immutable set search_path='' as $function$
 select case
  when r is null then null
  when r->>'report' in ('occupancy','crm_conversion') then false
  -- Only the instructor detail of the session report names people.
  when r->>'report'='session_metrics' and r#>>'{filters,detail}' is null then false
  when r#>>'{filters,detail}' in ('attendance','sales_occupancy','weekly_sales') then false
  when r#>>'{filters,detail}' is null and (coalesce(r->>'group_by','person')<>'person'
   or r->>'report'='sales' and coalesce(r#>>'{filters,breakdown}','week')<>'person'
   or r->>'report'='collection_breakdown' and coalesce(r#>>'{filters,breakdown}','person')<>'person') then false
  else jsonb_typeof(coalesce(r->'columns','null'))<>'array' or r->'columns' ?| array['person_id','display_name','subscriber_number']
   -- These two carry the person's id in the group key.
   or r->>'report' in ('sales','resource_usage') and r->'columns' ? 'group_key' end
$function$;

-- What a long command came to, read from its job when the audit row is shown.
create function private.audit_job_outcome(p_org uuid,p_action text,p_subject uuid) returns jsonb
 language plpgsql stable set search_path='' as $function$
declare queue_state text;job private.p06_jobs;applied bigint;excluded bigint;outcome text;
begin
 if p_action='audit_center_export_v1' then return '{"job_result":null,"contains_personal_data":true}';end if;
 if p_action not in ('import_apply_v1','report_export_start_v1') then return '{"job_result":null,"contains_personal_data":null}';end if;
 select * into job from private.p06_jobs c where c.org_id=p_org and c.job_id=p_subject;
 select q.state into queue_state from core.outbox_jobs q where q.org_id=p_org and q.id=p_subject;
 if p_action='report_export_start_v1' then
  return jsonb_build_object('job_result',case queue_state when 'succeeded' then 'complete' when 'failed' then 'failed' end,
   'contains_personal_data',private.report_export_personal(job.request));
 end if;
 if queue_state in ('succeeded','failed') and job.phase='apply' then
  select count(*) filter(where x.state='applied'),count(*) filter(where x.state<>'applied') into applied,excluded
  from core.import_rows x where x.org_id=p_org and x.job_id=p_subject;
  outcome:=case when applied=0 and (excluded>0 or queue_state='failed') then 'not_applied' when excluded>0 then 'partial' else 'complete' end;
 end if;
 return jsonb_build_object('job_result',outcome,'contains_personal_data',null);
end$function$;

-- Calendar links and own name changes are recorded on the account, not on the
-- organization. They are listed for the center the person belongs to, without
-- the link address, the account or any other account field.
create index personal_calendar_links_org on private.personal_calendar_links(org_id);
create index personal_calendar_history_link on private.personal_calendar_history(link_id);
create function private.audit_account_records(p_org uuid,p_center uuid,p_actor uuid)
 returns table(id uuid,created_at timestamptz,action text,account_id uuid,person_id uuid,scope text,changes jsonb)
 language plpgsql stable set search_path='' set plan_cache_mode='force_custom_plan' as $function$
declare org_reader boolean:=private.is_org_reader(p_org,p_actor);manager boolean:=private.is_manager(p_org,p_actor,p_center);
begin
 return query
 with records as materialized (
  select h.operation_id record_id,h.created_at at,h.action op,h.account_id account,k.linked,l.studio_center_id studio,
   case h.action when 'calendar_link_create_v1' then '[{"field":"state","old_value":null,"new_value":"active"}]'::jsonb
    when 'calendar_link_revoke_v1' then '[{"field":"state","old_value":"active","new_value":"revoked"}]'::jsonb else '[]'::jsonb end fields
  from private.personal_calendar_links l join private.personal_calendar_history h on h.link_id=l.id
  cross join lateral (select a.person_id linked from core.account_links a
   where a.org_id=p_org and a.account_id=l.account_id order by a.state='active' desc,a.created_at desc,a.id limit 1) k
  where l.org_id=p_org
  union all
  -- A name is this organization's business only while the account is linked to it.
  select e.id,e.created_at,'account_profile_update_v1',e.account_id,a.person_id,null,c.fields
  from core.account_links a join private.p07_account_events e on e.account_id=a.account_id and e.created_at>=a.verified_at
  cross join lateral (select jsonb_agg(jsonb_build_object('field',f,'old_value',e.diff#>array['before',f],'new_value',e.diff#>array['after',f]) order by n) fields
   from unnest(array['display_name','given_name','family_name']) with ordinality names(f,n)
   where e.diff#>array['before',f] is distinct from e.diff#>array['after',f]) c
  where a.org_id=p_org and a.state='active' and c.fields is not null
 ), scopes as materialized (
  select p.linked,x.relation,private.audit_scope_readable(x.relation,x.gate,org_reader,manager,false,false) readable
  from (select distinct z.linked from records z) p cross join lateral private.audit_subject_scope(p_org,p_center,'people',p.linked) x
 )
 select z.record_id,z.at,z.op,z.account,private.p07_person_root(p_org,z.linked),case when z.studio is not null then 'center' else s.relation end,z.fields
 from records z left join scopes s on s.linked=z.linked
 where case when z.studio is not null then z.studio=p_center and (org_reader or manager) else s.readable end;
end$function$;

-- One row's published details. Account records carry theirs already.
create function private.audit_listed_details(p_org uuid,p_id uuid,p_action text,p_subject uuid,p_known jsonb,p_finance boolean) returns jsonb
 language plpgsql stable set search_path='' as $function$
declare details jsonb;outcome jsonb;
begin
 if p_action='account_profile_update_v1' or p_action like 'calendar\_link\_%' then
  return jsonb_build_object('diff',nullif(p_known,'null'),'amount',null,'effects',null,'job_result',null,'contains_personal_data',null);
 end if;
 details:=private.audit_event_details(p_org,p_id,p_known,p_finance);
 outcome:=private.audit_job_outcome(p_org,p_action,p_subject);
 -- An unfinished import has no counts yet.
 if p_action='import_apply_v1' and outcome->>'job_result' is null then details:=details||'{"effects":null}';end if;
 return details||outcome;
end$function$;

do $patch$
declare source text;pair record;
begin
 source:=pg_get_functiondef('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 for pair in select * from (values
  -- Phase 1: which rows are listed.
  ($t$  and (r->>'module' is null or private.tracking_operation_module(a.action)=r->>'module')
 ), visible as materialized ($t$,
   $t$  and (r->>'module' is null or private.tracking_operation_module(a.action)=r->>'module')
  -- An import is its applying row and an export its starting row. The upload
  -- of a document stays; the upload of an import file is part of its import.
  and a.action not in ('import_upload_prepare_v1','import_rows_process_v1','report_build_v1')
  and (a.action<>'file_upload_complete_v1' or not exists(select 1 from core.audit_events u
   where u.org_id=p_org and u.subject_table=a.subject_table and u.subject_id=a.subject_id and u.action='import_upload_prepare_v1'))
 ), account_rows as materialized (
  select x.* from private.audit_account_records(p_org,p_center,p_actor) x where 'recorded'=any(results)
  and (not r?'interval' or x.created_at>=(r#>>'{interval,starts_at}')::timestamptz and x.created_at<(r#>>'{interval,ends_at}')::timestamptz)
  and (r->>'module' is null or private.tracking_operation_module(x.action)=r->>'module')
 ), visible as materialized ($t$),
  ($t$coalesce(z.relation,'center'),false
  from attempts t left join attempt_subjects z on z.subject_table=t.subject_table and z.subject_id=t.subject_id
 ), labels$t$,
   $t$coalesce(z.relation,'center'),false
  from attempts t left join attempt_subjects z on z.subject_table=t.subject_table and z.subject_id=t.subject_id
  union all
  select x.id,x.created_at,x.action,x.person_id,'people',x.person_id,'people',x.person_id,x.scope,false from account_rows x
 ), labels$t$),
  -- Phase 2: the details of the page.
  ($t$null::jsonb request_fields,st.settings_sections,$t$,$t$null::jsonb request_fields,null::jsonb account_changes,st.settings_sections,$t$),
  ($t$~ '(^|[._])(minor|currency)$') end,null::jsonb,$t$,$t$~ '(^|[._])(minor|currency)$') end,null::jsonb,null::jsonb,$t$),
  ($t$  from attempts t left join attempt_subjects z on z.subject_table=t.subject_table and z.subject_id=t.subject_id
 ), labels as materialized (
  select z.label_table,z.label_id,l.title,pp.display_name person_display
  from (select distinct c.label_table$t$,
   $t$  from attempts t left join attempt_subjects z on z.subject_table=t.subject_table and z.subject_id=t.subject_id
  union all
  select x.id,p_org,x.action,'people',x.person_id,'people',x.person_id,x.scope,false,null,null,null,x.account_id,x.person_id,
   x.created_at,'recorded',null,null,null,x.changes,null,null,null,false,null,null,null
  from private.audit_account_records(p_org,p_center,p_actor) x where x.id=any(page_ids)
 ), labels as materialized (
  select z.label_table,z.label_id,l.title,pp.display_name person_display
  from (select distinct c.label_table$t$),
  ($t$case when a.result='recorded' then private.audit_detail_changes($t$,$t$case when a.account_changes is not null then nullif(a.account_changes,'[]') when a.result='recorded' then private.audit_detail_changes($t$),
  ($t$jsonb_build_object('diff',private.audit_event_details(p_org,x.id,to_jsonb(x.item)->'diff',finance)->'diff')$t$,
   $t$jsonb_build_object('diff',private.audit_listed_details(p_org,x.id,x.action,x.subject_id,to_jsonb(x.item)->'diff',finance)->'diff')$t$),
  ($t$private.audit_event_details(p_org,x.id,to_jsonb(x.item)->'diff',finance) else '{"amount":null,"effects":null}' end$t$,
   $t$private.audit_listed_details(p_org,x.id,x.action,x.subject_id,to_jsonb(x.item)->'diff',finance) else '{"amount":null,"effects":null,"job_result":null,"contains_personal_data":null}' end$t$),
  ($t$select a.created_at,a.id,a.label_table,a.label_id,item$t$,$t$select a.created_at,a.id,a.action,a.subject_id,a.label_table,a.label_id,item$t$)
 ) v(anchor,replacement) loop
  if cardinality(string_to_array(source,pair.anchor))<>2 then raise exception 'Audit discovery anchor drift: %',pair.anchor;end if;
  source:=replace(source,pair.anchor,pair.replacement);
 end loop;
 execute source;
end$patch$;

-- An applied correction is finished work: the audit list holds it. Of the
-- collection corrections only a cancellation is one.
create function private.tracking_instant_operation(p_org uuid,p_operation text,p_applied uuid) returns boolean
 language sql stable set search_path='' as $function$
 select case
  when p_operation in ('freeze_apply_v1','freeze_cancel_apply_v1','freeze_end_apply_v1','credit_adjust_v1','entitlement_extend_v1','person_merge_apply_v1',
   'event_register_v1','event_cancel_apply_v1','role_revoke_v1','attendance_correct_apply_v1','policy_publish_v1','settings_reset_apply_v1',
   'freeze_preview_v1','freeze_cancel_preview_v1','freeze_end_preview_v1','person_merge_preview_v1','event_registration_preview_v1','event_cancel_preview_v1',
   'role_revoke_preview_v1','attendance_correct_preview_v1','settings_reset_preview_v1') then true
  when p_operation in ('collection_correct_apply_v1','collection_correct_preview_v1') then
   exists(select 1 from core.audit_events e where e.org_id=p_org and e.operation_id=p_applied and e.diff#>>'{request,action}'='cancel')
  else false end
$function$;

do $patch$
declare source text;prior text;
begin
 source:=pg_get_functiondef((select p.oid from pg_proc p where p.pronamespace='private'::regnamespace and p.proname='tracking_directory'));
 -- A command without a known center stays out of the center's directory.
 prior:=$t$(select array_agg(q.event_id) from receipts q where q.event_id is not null)) x$t$;
 if cardinality(string_to_array(source,prior))<>2 then raise exception 'Tracking events anchor drift';end if;
 source:=replace(source,prior,prior||' where not (x.deleted and x.scope=''organization'')');
 prior:=$t$  where shown='tracked' and (a.matched is not true or r?'interval' and not (q.created_at>=starts and q.created_at<ends))$t$;
 if cardinality(string_to_array(source,prior))<>2 then raise exception 'Tracked skip anchor drift';end if;
 execute replace(source,prior,prior||$t$
  union all
  -- An applied correction leaves the tracked list with its preview.
  select 'operation',q.id from receipts q where shown='tracked' and q.state in ('succeeded','result_expired') and private.tracking_instant_operation(p_org,q.operation,q.id)
  union all
  select 'preview',p.id from previews p where shown='tracked' and p.state='applied' and private.tracking_instant_operation(p_org,p.operation,(p.record->>'applied_operation_id')::uuid)$t$);
end$patch$;

-- Right after many rows arrive the planner still counts almost none, and a
-- lookup by id could walk every row of the organization instead. The organization
-- is therefore checked on the row found by its id, and the details of a row are
-- read only for the page (offset 0).
create index audit_events_operation on core.audit_events(operation_id);
do $patch$
declare source text;prior text;
begin
 source:=pg_get_functiondef('private.audit_visible_events(uuid,uuid,uuid,uuid[],boolean)'::regprocedure);
 prior:=$t$core.audit_events a on a.org_id=p_org and a.id=k$t$;
 if cardinality(string_to_array(source,prior))<>3 then raise exception 'Audit id lookup anchor drift';end if;
 execute replace(source,prior,$t$core.audit_events a on a.id=k and a.org_id is not distinct from p_org$t$);
end$patch$;
do $patch$
declare source text;pair record;
begin
 source:=pg_get_functiondef((select p.oid from pg_proc p where p.pronamespace='private'::regnamespace and p.proname='tracking_directory'));
 for pair in select * from (values
  ($t$cross join lateral (select private.audit_detail_changes(p_org,e.action,e.subject_table,e.subject_id,e.diff) v) k where e.org_id=p_org and e.id=b.audit_event_id) audited on true$t$,
   $t$cross join lateral (select private.audit_detail_changes(p_org,e.action,e.subject_table,e.subject_id,e.diff) v) k where e.id=b.audit_event_id and e.org_id is not distinct from p_org offset 0) audited on true$t$),
  ($t$(select private.audit_preview_shown(p_org,p.record,finance) details from previews p where x.kind='preview' and p.id=x.id) previewed$t$,
   $t$(select private.audit_preview_shown(p_org,p.record,finance) details from previews p where x.kind='preview' and p.id=x.id offset 0) previewed$t$),
  ($t$join core.operation_receipts q on q.id=c.receipt_id and q.org_id=c.org_id
  left join lateral (select e.id,e.actor_person_id from core.audit_events e where e.org_id=c.org_id and e.operation_id=c.receipt_id order by e.id limit 1) a on true$t$,
   $t$join core.operation_receipts q on q.id=c.receipt_id and q.org_id is not distinct from c.org_id
  left join lateral (select e.id,e.actor_person_id from core.audit_events e where e.operation_id=c.receipt_id and e.org_id is not distinct from c.org_id order by coalesce(e.id,e.id) limit 1) a on true$t$)
 ) v(anchor,replacement) loop
  if cardinality(string_to_array(source,pair.anchor))<>2 then raise exception 'Tracked read anchor drift: %',pair.anchor;end if;
  source:=replace(source,pair.anchor,pair.replacement);
 end loop;
 execute source;
end$patch$;

revoke all on function private.report_export_personal(jsonb),private.audit_job_outcome(uuid,text,uuid),private.audit_account_records(uuid,uuid,uuid),
 private.audit_listed_details(uuid,uuid,text,uuid,jsonb,boolean),private.tracking_instant_operation(uuid,text,uuid) from public,anon,authenticated;
grant execute on function private.report_export_personal(jsonb),private.audit_job_outcome(uuid,text,uuid),private.audit_account_records(uuid,uuid,uuid),
 private.audit_listed_details(uuid,uuid,text,uuid,jsonb,boolean),private.tracking_instant_operation(uuid,text,uuid) to service_role;

commit;
