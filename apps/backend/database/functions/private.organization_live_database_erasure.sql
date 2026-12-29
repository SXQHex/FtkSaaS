CREATE OR REPLACE FUNCTION private.organization_live_database_erasure(target_request uuid, target_org uuid, stage_receipt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare j private.p07_privacy_jobs;p core.privacy_requests;o core.organizations;proof private.organization_live_database_erasure_receipts;
 rel record;qualified text;allowed text;scope_pattern text;erasures_pattern text;scope_prefixes text[];erased_prefixes text[];found_residual boolean;
 people_ids uuid[];erased_ids uuid[];shared_user uuid;link uuid;operation_ids uuid[];references_ids uuid[];file_ids uuid[];
 notification_ids uuid[];default_ids uuid[];initial_policy jsonb;
 covered text[]:='{}';blocked text[]:='{}';fingerprint text;removed bigint;
begin
 perform private.p07_privacy_scope(target_org);
 perform 1 from private.organization_live_database_erasure_scopes
 where db_role=session_user and request_id=target_request and org_id=target_org
  and instance_id=(pg_catalog.pg_control_system()).system_identifier::text for share;
 if not found then return jsonb_build_object('state','unbound');end if;
 select * into j from private.p07_privacy_jobs where request_id=target_request and org_id=target_org for update;
 if j.id is null or j.state<>'running' or j.lease_until is null or j.lease_until<=clock_timestamp() then
  perform private.fail('OPERATION_IN_PROGRESS');
 end if;
 select * into p from core.privacy_requests where id=target_request and org_id=target_org for update;
 if p.id is null or p.kind<>'organization_delete' or p.state not in ('requested','running','partial')
  or p.scope is distinct from jsonb_build_object('kind','organization','org_id',target_org,'account_id',null,'all_data',true) then
  perform private.fail('FORBIDDEN');
 end if;
 select * into o from core.organizations where id=target_org and state='deletion_pending' for no key update;
 if o.id is null then perform private.fail('FORBIDDEN');end if;

 -- A closed source can still receive a privileged write or a provider callback.
 -- Bind the classified footprint to one quiescent transaction without waiting for a writer.
 for rel in
  select n.nspname as schema_name,c.relname as table_name
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where c.relkind in ('r','p') and not c.relispartition and n.nspname in ('core','private','public')
  order by n.nspname,c.relname
 loop
  execute format('lock table %I.%I in share mode nowait',rel.schema_name,rel.table_name);
  covered:=array_append(covered,format('%I.%I',rel.schema_name,rel.table_name));
 end loop;
 select a.auth_user_id,l.id into shared_user,link from core.account_links l
 join core.accounts a on a.id=l.account_id and a.state='active'
 join auth.users u on u.id=a.auth_user_id
 where l.org_id=target_org and l.person_id=o.owner_person_id and l.account_id=p.requester_account_id
  and l.state='active' and l.verified_at is not null;
 if link is null or not exists(
  select 1 from core.people where id=o.owner_person_id and org_id=target_org and state='active' and merged_into_id is null
 ) then perform private.fail('INTEGRITY_VIOLATION');end if;
 select * into proof from private.organization_live_database_erasure_receipts where request_id=target_request;
 if proof.request_id is not null and proof.org_id<>target_org then perform private.fail('INTEGRITY_VIOLATION');end if;
 select array(
  select id from core.people where org_id=target_org and id<>o.owner_person_id
   and state='active' and merged_into_id is null order by id limit 101
 ) into people_ids;
 if cardinality(people_ids)>100 then return jsonb_build_object('state','blocked','blocked_relations',jsonb_build_array('core.people'));end if;
 if proof.request_id is not null and cardinality(people_ids)>0 then
  return jsonb_build_object('state','blocked','blocked_relations',jsonb_build_array('core.people'));
 end if;
 erased_ids:=coalesce(proof.erased_subject_ids,people_ids);
 select array(
  select id from core.operation_receipts r where r.org_id=target_org and (
   (r.business_reference=target_request and r.operation in ('privacy_execute_v1','organization_delete_apply_v1') and r.state='succeeded')
   or (r.business_reference=target_org and r.operation='organization_create_v1' and r.state='succeeded'
    and r.result#>>'{data,primary_id}'=target_org::text)
  ) order by id
 ) into operation_ids;
 if private.p07_owns_privacy_stage(j,stage_receipt) is not true then perform private.fail('INTEGRITY_VIOLATION');end if;
 operation_ids:=array_append(operation_ids,stage_receipt);
 select array(
  select f.id from core.files f join private.p07_storage_erasures e on e.file_id=f.id and e.request_id=target_request
  where f.org_id=target_org and f.checksum=e.checksum and f.size_bytes=e.removed_bytes
   and ((f.purpose='document' and exists(
    select 1 from private.p05_files s where s.file_id=f.id and s.account_id=p.requester_account_id and s.name=s.file_id::text
   )) or (f.purpose='import' and exists(
    select 1 from private.p06_files s where s.file_id=f.id and s.account_id=p.requester_account_id and s.filename=s.file_id::text
   )) or (f.purpose='import' and f.center_id is null and f.owner_person_id is null and exists(
    select 1 from private.organization_directory_erasures a where a.request_id=target_request and a.org_id=target_org
     and a.completed_at is not null and f.id=any(a.erased_subject_ids)
   ))) union
  select f.id from core.files f join private.p06_export_purges e on e.file_id=f.id and e.checksum=f.checksum and e.removed_bytes=f.size_bytes
  join private.organization_directory_erasures a on a.request_id=target_request and a.org_id=f.org_id and a.completed_at is not null and f.id=any(a.erased_subject_ids)
  where f.org_id=target_org and f.purpose='export' and f.center_id is null and f.owner_person_id is null order by 1
 ) into file_ids;
 select array(
  select n.id from core.notifications n where n.org_id=target_org and n.recipient_person_id=o.owner_person_id
   and ((n.kind='organization_create_v1' and n.subject_id=target_org
    and n.payload=jsonb_build_object('template_key',n.kind,'subject',jsonb_build_object('type','organizations','id',target_org)))
   or (n.kind='organization_delete_apply_v1' and n.subject_id=target_request
    and n.payload=jsonb_build_object('template_key',n.kind,'subject',jsonb_build_object('type','privacy_requests','id',target_request))))
  order by n.id
 ) into notification_ids;
 with defaults as (
  select v.key,v.id from core.policy_versions v
  where v.org_id=target_org and v.scope_center_id is null and v.previous_id is null and v.version=1 and not v.mandatory
   and ((v.key='negative_default' and v.value='{"kind":"integer","value":0}'::jsonb)
    or (v.key in ('debt_booking','debt_participation') and v.value='{"kind":"boolean","value":true}'::jsonb)
    or (v.key='reservation_window' and v.value='{"kind":"window","opens_minutes_before":10080,"closes_minutes_before":0,"manager_exception":false}'::jsonb))
   and exists(select 1 from core.operation_receipts r where r.id=any(operation_ids) and r.operation='organization_create_v1')
 )
 select array(select id from defaults order by id),case when count(*)=4 and count(distinct key)=4 then
  jsonb_build_object('initial_policy',jsonb_build_object('key','negative_default','value',0,'source','FD07',
   'policy_version_id',min(id::text) filter(where key='negative_default'),
   'debt_booking_policy_id',min(id::text) filter(where key='debt_booking'),
   'debt_participation_policy_id',min(id::text) filter(where key='debt_participation'),
   'reservation_window_policy_id',min(id::text) filter(where key='reservation_window')))
 end into default_ids,initial_policy from defaults;
 if cardinality(default_ids)<>4 or initial_policy is null then default_ids:='{}';end if;
 references_ids:=array[target_org,target_request,j.id,o.owner_person_id,link]||erased_ids||operation_ids||file_ids||notification_ids||default_ids
  ||array(select id from private.p07_lifecycle_events where operation_id=any(operation_ids))
  ||array(select id from private.organization_invoice_erasures a
    cross join lateral unnest(array[a.invoice_id,a.object_id]) as subject(id)
    where a.request_id=target_request and a.org_id=target_org and a.completed_at is not null)
  ||coalesce((select a.erased_subject_ids from private.organization_billing_erasures a
    where a.request_id=target_request and a.org_id=target_org and a.completed_at is not null),'{}')
  ||coalesce((select a.erased_subject_ids from private.organization_billing_history_erasures a
    where a.request_id=target_request and a.org_id=target_org and a.completed_at is not null),'{}')
  ||coalesce((select a.erased_subject_ids from private.organization_signed_document_erasures a
    where a.request_id=target_request and a.org_id=target_org and a.completed_at is not null),'{}')
  ||coalesce((select a.erased_subject_ids from private.organization_sale_erasures a
    where a.request_id=target_request and a.org_id=target_org and a.completed_at is not null),'{}')
  ||coalesce((select a.erased_subject_ids from private.organization_directory_erasures a
    where a.request_id=target_request and a.org_id=target_org and a.completed_at is not null),'{}')
  ||coalesce((select a.erased_asset_ids from private.organization_media_erasures a
    where a.request_id=target_request and a.org_id=target_org and a.completed_at is not null),'{}');
 if exists(
  select 1 from core.retention_holds h where h.org_id=target_org or h.subject_id=any(references_ids)
   or (h.subject_table in ('accounts','core.accounts','users','auth.users') and h.subject_id in (p.requester_account_id,shared_user))
 ) then return jsonb_build_object('state','held');end if;

 case private.organization_erasure_scrub_intake(target_request,target_org,stage_receipt)
  when 'held' then return jsonb_build_object('state','held');
  when 'blocked' then return jsonb_build_object('state','blocked','blocked_relations',
   jsonb_build_array('core.audit_events','private.p07_lifecycle_previews'));
  else null;
 end case;
 delete from private.audit_attempts where org_id=target_org;
 delete from private.account_link_usage u using core.account_links l where l.id=u.link_id and l.org_id=target_org;
 scope_pattern:=array_to_string(references_ids,'|');
 scope_prefixes:=private.erasure_reference_prefixes(references_ids);
 erased_prefixes:=private.erasure_reference_prefixes(erased_ids);
 erasures_pattern:=nullif(array_to_string(erased_ids,'|'),'');
 foreach qualified in array covered loop
  if j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
  allowed:=private.organization_live_database_footprint(qualified);
  execute format('select exists(select 1 from %s r where private.erasure_reference_match(lower(to_jsonb(r)::text),$1,$13) and not coalesce((%s),false))',
   qualified,allowed)
  into found_residual using scope_pattern,target_org,o.owner_person_id,people_ids,p.requester_account_id,target_request,j.id,operation_ids,file_ids,
   notification_ids,default_ids,initial_policy,scope_prefixes;
  if found_residual then blocked:=array_append(blocked,qualified);end if;
 end loop;
 if cardinality(blocked)>0 then return jsonb_build_object('state','blocked','blocked_relations',blocked);end if;
 if proof.request_id is null then
  delete from core.people where org_id=target_org and id=any(people_ids);
  get diagnostics removed=row_count;
  if removed<>cardinality(people_ids) then perform private.fail('INTEGRITY_VIOLATION');end if;
  update core.people set display_name=id::text,given_name=null,family_name=null,gender=null,birth_date=null
  where org_id=target_org and id=o.owner_person_id;
  update core.organizations set name=id::text where id=target_org;
 end if;
 if not exists(select 1 from core.organizations where id=target_org and name=id::text and state='deletion_pending')
  or not exists(select 1 from core.people where id=o.owner_person_id and org_id=target_org
   and display_name=id::text and given_name is null and family_name is null and gender is null and birth_date is null) then
  return jsonb_build_object('state','blocked','blocked_relations',jsonb_build_array('core.organizations','core.people'));
 end if;
 if erasures_pattern is not null then
  foreach qualified in array covered loop
   if j.lease_until<=clock_timestamp() then perform private.fail('OPERATION_IN_PROGRESS');end if;
   if qualified='private.organization_live_database_erasure_receipts' then continue;end if;
   execute format('select exists(select 1 from %s r where private.erasure_reference_match(lower(to_jsonb(r)::text),$1,$2))',qualified)
   into found_residual using erasures_pattern,erased_prefixes;
   if found_residual then
    if proof.request_id is null then perform private.fail('INTEGRITY_VIOLATION');end if;
    blocked:=array_append(blocked,qualified);
   end if;
  end loop;
 end if;
 if cardinality(blocked)>0 then return jsonb_build_object('state','blocked','blocked_relations',blocked);end if;
 if proof.request_id is null then
  fingerprint:=encode(extensions.digest(jsonb_build_object(
   'request_id',target_request,'org_id',target_org,'covered_tables',covered,'erased_subject_ids',erased_ids
  )::text,'sha256'),'hex');
  insert into private.organization_live_database_erasure_receipts(request_id,org_id,covered_tables,erased_subject_ids,census_sha256)
  values(target_request,target_org,covered,erased_ids,fingerprint) returning * into proof;
 end if;
 return jsonb_build_object('state','completed','completed_at',proof.completed_at,'removed_rows',cardinality(proof.erased_subject_ids));
end$function$;
