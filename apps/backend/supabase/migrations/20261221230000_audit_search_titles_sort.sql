begin;

-- XREQ-095: name the record behind an audit row from its own source table.
-- The caller has already authorized the subject; this only reads names.
create function private.audit_subject_label(p_org uuid,p_table text,p_id uuid)
returns table(title text,person_id uuid) language plpgsql stable security invoker set search_path='' as $$
begin
 case p_table
 when 'people' then return query select null::text,p_id;
 when 'centers' then return query select c.name,null::uuid from core.centers c where c.org_id=p_org and c.id=p_id;
 when 'rooms' then return query select r.name,null::uuid from core.rooms r where r.org_id=p_org and r.id=p_id;
 when 'classes' then return query select c.name,null::uuid from core.classes c where c.org_id=p_org and c.id=p_id;
 when 'events' then return query select e.name,null::uuid from core.events e where e.org_id=p_org and e.id=p_id;
 when 'products' then return query select p.name,null::uuid from core.products p where p.org_id=p_org and p.id=p_id;
 when 'product_versions' then return query select v.published_name,null::uuid from core.product_versions v where v.org_id=p_org and v.id=p_id;
 when 'documents' then return query select d.name,null::uuid from core.documents d where d.org_id=p_org and d.id=p_id;
 when 'document_versions' then return query select d.name,null::uuid from core.document_versions v join core.documents d on d.org_id=v.org_id and d.id=v.document_id where v.org_id=p_org and v.id=p_id;
 when 'document_acceptances' then return query select d.name,x.person_id from core.document_acceptances x join core.document_versions v on v.org_id=x.org_id and v.id=x.document_version_id join core.documents d on d.org_id=v.org_id and d.id=v.document_id where x.org_id=p_org and x.id=p_id;
 when 'program_versions' then return query select c.name,null::uuid from core.program_versions x join core.classes c on c.org_id=x.org_id and c.id=x.class_id where x.org_id=p_org and x.id=p_id;
 when 'sessions' then return query select c.name,null::uuid from core.sessions x join core.classes c on c.org_id=x.org_id and c.id=x.class_id where x.org_id=p_org and x.id=p_id;
 when 'attendance_closures' then return query select c.name,null::uuid from core.attendance_closures x join core.sessions s on s.org_id=x.org_id and s.id=x.session_id join core.classes c on c.org_id=s.org_id and c.id=s.class_id where x.org_id=p_org and x.id=p_id;
 when 'reservations' then return query select c.name,x.person_id from core.reservations x join core.sessions s on s.org_id=x.org_id and s.id=x.session_id left join core.classes c on c.org_id=s.org_id and c.id=s.class_id where x.org_id=p_org and x.id=p_id;
 when 'waitlist_entries' then return query select c.name,x.person_id from core.waitlist_entries x join core.sessions s on s.org_id=x.org_id and s.id=x.session_id left join core.classes c on c.org_id=s.org_id and c.id=s.class_id where x.org_id=p_org and x.id=p_id;
 when 'attendance_entries' then return query select c.name,v.person_id from core.attendance_entries x join core.reservations v on v.org_id=x.org_id and v.id=x.reservation_id join core.sessions s on s.org_id=v.org_id and s.id=v.session_id left join core.classes c on c.org_id=s.org_id and c.id=s.class_id where x.org_id=p_org and x.id=p_id;
 when 'session_assignments' then return query select c.name,x.person_id from core.session_assignments x join core.sessions s on s.org_id=x.org_id and s.id=x.session_id left join core.classes c on c.org_id=s.org_id and c.id=s.class_id where x.org_id=p_org and x.id=p_id;
 when 'class_assignments' then return query select c.name,x.person_id from core.class_assignments x join core.classes c on c.org_id=x.org_id and c.id=x.class_id where x.org_id=p_org and x.id=p_id;
 when 'sales' then return query select v.published_name,x.person_id from core.sales x join core.product_versions v on v.org_id=x.org_id and v.id=x.product_version_id where x.org_id=p_org and x.id=p_id;
 when 'entitlement_accounts' then return query select v.published_name,x.person_id from core.entitlement_accounts x join core.sales s on s.org_id=x.org_id and s.id=x.sale_id join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id where x.org_id=p_org and x.id=p_id;
 when 'entitlement_movements' then return query select v.published_name,x.person_id from core.entitlement_movements x left join core.sales s on s.org_id=x.org_id and s.id=x.sale_id left join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id where x.org_id=p_org and x.id=p_id;
 when 'freezes' then return query select v.published_name,s.person_id from core.freezes x join core.sales s on s.org_id=x.org_id and s.id=x.sale_id join core.product_versions v on v.org_id=s.org_id and v.id=s.product_version_id where x.org_id=p_org and x.id=p_id;
 when 'event_registrations' then return query select e.name,x.person_id from core.event_registrations x join core.events e on e.org_id=x.org_id and e.id=x.event_id where x.org_id=p_org and x.id=p_id;
 when 'event_assignments' then return query select e.name,x.person_id from core.event_assignments x join core.events e on e.org_id=x.org_id and e.id=x.event_id where x.org_id=p_org and x.id=p_id;
 when 'debts' then return query select null::text,x.person_id from core.debts x where x.org_id=p_org and x.id=p_id;
 when 'debt_adjustments' then return query select null::text,d.person_id from core.debt_adjustments x join core.debts d on d.org_id=x.org_id and d.id=x.debt_id where x.org_id=p_org and x.id=p_id;
 when 'cash_movements' then return query select null::text,x.person_id from core.cash_movements x where x.org_id=p_org and x.id=p_id;
 when 'student_credit_movements' then return query select null::text,x.person_id from core.student_credit_movements x where x.org_id=p_org and x.id=p_id;
 when 'earnings' then return query select null::text,x.person_id from core.earnings x where x.org_id=p_org and x.id=p_id;
 when 'instructor_payments' then return query select null::text,x.person_id from core.instructor_payments x where x.org_id=p_org and x.id=p_id;
 when 'role_assignments' then return query select null::text,x.person_id from core.role_assignments x where x.org_id=p_org and x.id=p_id;
 when 'lesson_requests' then return query select null::text,x.person_id from core.lesson_requests x where x.org_id=p_org and x.id=p_id;
 when 'leads' then return query select null::text,x.person_id from core.leads x where x.org_id=p_org and x.id=p_id;
 when 'credit_deficits' then return query select null::text,x.person_id from core.credit_deficits x where x.org_id=p_org and x.id=p_id;
 else return;
 end case;
end$$;

-- Accepts created_at_desc on lists that page by offset; the ascending scope keeps old cursors valid.
create function private.audit_page_sort(page jsonb) returns text language plpgsql immutable security invoker set search_path='' as $$
begin
 if coalesce(page->>'sort','created_at_asc') not in ('created_at_asc','created_at_desc') then perform private.fail('VALIDATION_FAILED');end if;
 return coalesce(page->>'sort','created_at_asc');
end$$;

CREATE OR REPLACE FUNCTION private.audit_discovery(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb; bounds private.offset_page_cursor; stamp timestamptz:=statement_timestamp(); descending boolean:=false; actions text[];
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;
 perform private.assert_center(p_org,p_center);

 if r->'export_csv'='true'::jsonb and not private.is_org_reader(p_org,p_actor)
  and not private.is_manager(p_org,p_actor,p_center) and not private.p06_granted(p_org,p_actor,p_center,'report.export')
 then perform private.fail('FORBIDDEN');end if;

 if not private.is_org_reader(p_org,p_actor) and not private.is_manager(p_org,p_actor,p_center) and not private.p06_granted(p_org,p_actor,p_center,'report.read') then perform private.fail('FORBIDDEN');end if;
 if r?'interval' and (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
 if r?'query_actions' then
  if r->>'query' is null or jsonb_typeof(r->'query_actions')<>'array' then perform private.fail('VALIDATION_FAILED');end if;
  select array_agg(x) into actions from jsonb_array_elements_text(r->'query_actions') x;
 end if;
 if r->'export_csv' is distinct from 'true'::jsonb then
  descending:=private.audit_page_sort(r->'page')='created_at_desc';
  bounds:=private.offset_page_bounds((r->'page')-'sort',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,
   'request',case when descending then r-'page'-'request_id'||jsonb_build_object('sort','created_at_desc') else r-'page'-'request_id' end)::text,'sha256'),'hex'));
 end if;
 with candidates as materialized (
  select a.* from core.audit_events a where a.org_id=p_org and exists(select 1 from private.runtime_operations o where o.name=a.action)
  and (not r?'interval' or a.created_at>=(r#>>'{interval,starts_at}')::timestamptz and a.created_at<(r#>>'{interval,ends_at}')::timestamptz)
  and (r->>'module' is null or private.tracking_operation_module(a.action)=r->>'module')
 ), allowed as materialized (
  select s.* from (select distinct subject_table,subject_id from candidates) s where
   private.audit_discovery_allowed(jsonb_build_object('subject',jsonb_build_object('type',s.subject_table,'id',s.subject_id)),p_org,p_center,p_actor)
 ), labels as materialized (
  select z.subject_table,z.subject_id,l.title,pp.display_name person_display
  from allowed z left join lateral private.audit_subject_label(p_org,z.subject_table,z.subject_id) l on true
  left join core.people pp on pp.org_id=p_org and pp.id=private.p07_person_root(p_org,l.person_id)
 ), actor_names as materialized (
  select ids.actor_person_id,p.display_name from (select distinct actor_person_id from candidates) ids
  join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,ids.actor_person_id)
 ), listed as materialized (
  select a.created_at,a.id,item
 from candidates a join labels label using(subject_table,subject_id) left join actor_names p using(actor_person_id)
 left join core.operation_receipts receipt on receipt.org_id=a.org_id and receipt.id=a.operation_id
 left join lateral(select jsonb_agg(jsonb_build_object('field',k,'old_value',null,'new_value',v) order by k) v from jsonb_each(coalesce(a.diff,'{}')) d(k,v)
  where k in ('state','version','progress_count','total_count') and jsonb_typeof(v) in ('string','number','boolean','null')) changes on true
 cross join lateral (
  select a.id,a.action,jsonb_build_object('type',a.subject_table,'id',a.subject_id) subject,coalesce(p.display_name,'System') actor_display,
   a.created_at,null::text reason,case when changes.v is not null then jsonb_build_object('changes',changes.v) end diff,
   private.tracking_operation_module(a.action) module,'recorded'::text result,a.operation_id,
   coalesce(label.title,label.person_display,a.subject_table) subject_title,label.person_display subject_person_display,receipt.state operation_state
 ) item
 where (r->>'query' is null or a.action ilike '%'||(r->>'query')||'%' or a.action=any(actions) or p.display_name ilike '%'||(r->>'query')||'%'
  or label.title ilike '%'||(r->>'query')||'%' or label.person_display ilike '%'||(r->>'query')||'%' or a.subject_table ilike '%'||(r->>'query')||'%' or a.subject_id::text=r->>'query')
 ), ordered as materialized (
  select x.*,row_number() over(order by case when descending then x.created_at end desc,case when descending then x.id end desc,x.created_at,x.id) position from listed x
 ), selected as (
  select * from ordered x order by x.position limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from listed)
 select case when r->'export_csv'='true'::jsonb then
  (select private.audit_center_csv(coalesce(jsonb_agg(to_jsonb(x.item)-'subject_person_display' order by x.created_at,x.id),'[]'),p_org,p_center) from listed x)
 else private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item) order by x.position),'[]') from selected x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)),''::bytea order by x.position),''::bytea)),'hex') from ordered x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item) order by x.position),'[]')::text) from ordered x) end,stamp)||jsonb_build_object('total_count',size.n) end into data from size;
 return data;
end
$function$;

CREATE OR REPLACE FUNCTION private.tracking_directory(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid, p_auth uuid, p_session uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb;summary jsonb;stamp timestamptz:=statement_timestamp();bounds private.offset_page_cursor;descending boolean;
begin
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;perform private.assert_center(p_org,p_center);
 if r?'interval' and (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
 descending:=private.audit_page_sort(r->'page')='created_at_desc';
 bounds:=private.offset_page_bounds((r->'page')-'sort',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,
  'request',case when descending then r-'page'-'request_id'||jsonb_build_object('sort','created_at_desc') else r-'page'-'request_id' end)::text,'sha256'),'hex'));
 with entries as (
  select q.id,q.created_at,'operation'::text kind,q.operation,
   case when q.result_expires_at<=stamp then 'result_expired' else q.state end state,q.state native_state,
   q.result_expires_at expires_at,null::bigint progress_count,null::bigint total_count,null::text safe_error_code,
   null::timestamptz next_attempt_at,case when q.business_reference is not null and q.result_expires_at>stamp then jsonb_build_object('type',c.subject,'id',q.business_reference) end result_reference,
   null::private.p06_jobs job
  from private.p06_contexts c join core.operation_receipts q on q.id=c.receipt_id and q.org_id=c.org_id
  where c.org_id=p_org and c.account_id=p_account and q.actor_account_id=p_account and (c.request->>'center_id')::uuid=p_center
   and private.tracking_original_allowed(c.operation,c.request,p_auth,p_session,ids)
  union all
  select p.id,p.created_at,'preview',c.operation,case when p.state='current' and c.expires_at<=stamp then 'expired' else p.state end,p.state,
   c.expires_at,null,null,null,null,null,null
  from private.p06_previews c join core.previews p on p.org_id=c.org_id and p.id=c.preview_id
  where c.org_id=p_org and c.account_id=p_account and p.actor_account_id=p_account and (c.request->>'center_id')::uuid=p_center
   and private.tracking_original_allowed(c.operation,c.request,p_auth,p_session,ids)
  union all
  select q.id,q.created_at,'job',c.operation,q.state,q.state,null,c.progress_count,c.total_count,c.safe_error_code,
   case when q.state in ('pending','retry_wait') then q.next_attempt_at end,c.result_reference,c
  from private.p06_jobs c join core.outbox_jobs q on q.org_id=c.org_id and q.id=c.job_id
  where c.org_id=p_org and c.account_id=p_account and c.center_id=p_center
   and private.import_discovery_job_allowed(jsonb_build_object('job_id',c.job_id),p_org,p_center,p_actor,p_account)
 ), visible as materialized (
  select * from entries where (not r?'interval' or created_at>=(r#>>'{interval,starts_at}')::timestamptz and created_at<(r#>>'{interval,ends_at}')::timestamptz)
   and (r->>'query' is null or operation ilike '%'||(r->>'query')||'%' or id::text=r->>'query')
 ), listed as materialized (
  select v.created_at,v.id,v.kind,item,case when v.kind='job' then private.tracking_job_result(v.job,v.state,p_actor) else '{}'::jsonb end extra,
   row_number() over(order by case when descending then v.created_at end desc,case when descending then v.id end desc,case when descending then v.kind end desc,v.created_at,v.id,v.kind) position
  from visible v cross join lateral (select v.kind,v.id,v.created_at,v.operation,v.state,v.expires_at,v.progress_count,v.total_count,v.safe_error_code,v.next_attempt_at,v.result_reference) item
  where (coalesce(r->>'kind','all')='all' or v.kind=r->>'kind') and (r->>'state' is null or v.state=r->>'state')
 ), selected as (
  select * from listed x order by x.position limit bounds.page_limit offset bounds.page_offset
 ), size as (select count(*) n from listed)
 select private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item)||x.extra order by x.position),'[]') from selected x),
  bounds,size.n,
  case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(coalesce(string_agg(sha256(pg_catalog.record_send(x.item)||pg_catalog.jsonb_send(x.extra)),''::bytea order by x.position),''::bytea)),'hex') from listed x) end,
  case when bounds.legacy and bounds.page_offset<=size.n then
   (select md5(coalesce(jsonb_agg(to_jsonb(x.item)||x.extra order by x.position),'[]')::text) from listed x) end,stamp)||jsonb_build_object('total_count',size.n),
 (select jsonb_build_object('total',count(*),'previews',count(*) filter(where kind='preview'),'operations',count(*) filter(where kind='operation'),'jobs',count(*) filter(where kind='job'),
  'attention',count(*) filter(where kind='preview' and state='current'),'running',count(*) filter(where kind='job' and state in ('pending','running')),
  'retry',count(*) filter(where kind='job' and state='retry_wait'),'completed',count(*) filter(where kind in ('operation','job') and native_state='succeeded' or kind='preview' and native_state='applied')) from visible)
 into data,summary from size;
 return data||jsonb_build_object('summary',summary);
end
$function$;

revoke all on function private.audit_subject_label(uuid,text,uuid),private.audit_page_sort(jsonb) from public,anon,authenticated;
grant execute on function private.audit_subject_label(uuid,text,uuid),private.audit_page_sort(jsonb) to service_role;

commit;
