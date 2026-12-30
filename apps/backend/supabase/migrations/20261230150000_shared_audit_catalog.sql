begin;
-- The existing report content channel carries a bounded JSON dictionary in its text field.
-- Existing jobs remain readable during the first publication; published items are immutable.
create function private.audit_dictionary_complete(d jsonb) returns boolean language plpgsql stable set search_path='' as $$
begin
 if jsonb_typeof(d) is distinct from 'object'
    or jsonb_typeof(d->'labels') is distinct from 'object'
    or jsonb_typeof(d->'headers') is distinct from 'array'
    or jsonb_typeof(d->'weekdays') is distinct from 'array'
    or jsonb_typeof(d->'boolean') is distinct from 'object' then return false;end if;
 if jsonb_array_length(d->'headers')<>15 or jsonb_array_length(d->'weekdays')<>7
    or not (d->'boolean')?&array['true','false'] then return false;end if;
 if exists(select 1 from jsonb_each(d->'labels') x where jsonb_typeof(x.value)<>'object') then return false;end if;
 if exists(select 1 from jsonb_each(d->'labels') x cross join lateral jsonb_each(x.value) l
   where jsonb_typeof(l.value)<>'string' or btrim(l.value#>>'{}')='')
    or exists(select 1 from jsonb_array_elements((d->'headers')||(d->'weekdays')||jsonb_build_array(d#>'{boolean,true}',d#>'{boolean,false}')) v
      where jsonb_typeof(v)<>'string' or btrim(v#>>'{}')='') then return false;end if;
 -- Historical codes still visible in the audit require labels, irrespective of the legacy text.
 if exists(select 1 from private.audit_export_labels l where l.kind<>'export' and not coalesce((d->'labels'->l.kind)?l.code,false))
    or exists(select 1 from private.runtime_operations o where private.audit_operation_visibility(o.name) is not null
      and not coalesce((d#>'{labels,action}')?regexp_replace(o.name,'(_preview|_apply)?_v[0-9]+$',''),false)) then return false;end if;
 return true;
end$$;

create or replace function private.content_validate(code text,channel text,lang text,body jsonb) returns void language plpgsql stable set search_path='' as $$
#variable_conflict use_column
declare vars jsonb:=private.content_variables(code,channel);sample jsonb;rendered jsonb;k text;
begin
 if code is null or code!~'^[a-z][a-z0-9_.-]{0,127}$' or lang is null or length(lang)>35 or lang!~'^[a-z]{2,8}(-[a-z0-9]{1,8})*$'
 or jsonb_typeof(body) is distinct from 'object' or (channel<>'document' and octet_length(body::text)>262144) then perform private.fail('VALIDATION_FAILED');end if;
 if channel in ('email','in_app') then
  if not body?&array['title','text'] or exists(select 1 from jsonb_object_keys(body) k where k not in ('title','text'))
   or jsonb_typeof(body->'title') is distinct from 'string' or jsonb_typeof(body->'text') is distinct from 'string'
   or length(btrim(body->>'title')) not between 1 and 200 or length(btrim(body->>'text'))=0 or (body->>'title')~'[\r\n]' then perform private.fail('VALIDATION_FAILED');end if;
 elsif channel='document' then
  perform private.digital_document_hash(body);
  if lower(body->>'language') is distinct from lang then perform private.fail('VALIDATION_FAILED');end if;
 elsif channel='report' and code='report.audit' then
  if not body?'text' or jsonb_typeof(body->'text') is distinct from 'string' or exists(select 1 from jsonb_object_keys(body) k where k<>'text') then perform private.fail('VALIDATION_FAILED');end if;
  begin
   if not private.audit_dictionary_complete((body->>'text')::jsonb) then perform private.fail('VALIDATION_FAILED');end if;
  exception when invalid_text_representation then perform private.fail('VALIDATION_FAILED');end;
  return;
 elsif channel='report' then
  if code<>'report.headers' or not body?'text' or jsonb_typeof(body->'text') is distinct from 'string' or exists(select 1 from jsonb_object_keys(body) k where k<>'text') then perform private.fail('VALIDATION_FAILED');end if;
 else perform private.fail('VALIDATION_FAILED');end if;
 -- Existing organization document/notice JSON is literal text, never executable template syntax.
 if channel='document' and code<>'instructor.agreement' then return;end if;
 select coalesce(jsonb_object_agg(key,to_jsonb('sample'::text)),'{}') into sample from jsonb_each(vars);
 if strpos((body-'text')::text,'{{')>0 or strpos((body-'text')::text,'}}')>0 then perform private.fail('VALIDATION_FAILED');end if;
 rendered:=private.content_render_value(body,sample);
 for k in select jsonb_object_keys(vars) loop
  if strpos(body->>'text','{{'||k||'}}')=0 then perform private.fail('VALIDATION_FAILED');end if;
 end loop;
end$$;

create function private.audit_report_pick(p_org uuid,p_account uuid) returns uuid language plpgsql stable set search_path='' as $$
declare languages text[];chosen uuid;language text;t private.content_templates;
begin
 select array_remove(array[nullif((select s.values->>'language' from private.frontend_settings s where s.scope_key='user:'||p_account),'auto'),
  private.organization_regional_defaults(p_org)->>'application_language',
  private.frontend_settings_defaults('organization')#>>'{regional_defaults,application_language}'],null) into languages;
 foreach language in array languages loop
  t:=private.content_pick('platform','report.audit','report',array[language]);
  if t.id is not null and private.audit_dictionary_complete((t.content->>'text')::jsonb) then chosen:=t.id;exit;end if;
 end loop;
 -- First rollout: keep the existing renderer until an operator publishes the shared catalog.
 -- Once published, an incomplete/unavailable catalog is a controlled failure, never mixed languages.
 if chosen is null and exists(select 1 from private.content_templates c where c.scope_key='platform' and c.code='report.audit' and c.channel='report' and c.state='published') then
  perform private.fail('INTEGRITY_VIOLATION');end if;
 return chosen;
end$$;

create function private.audit_dictionary_label(p_catalog jsonb,p_kind text,p_code text) returns text language sql immutable set search_path='' as $$
 select coalesce(p_catalog->'labels'->p_kind->>p_code,p_code)
$$;
create function private.audit_dictionary_action(p_catalog jsonb,p_action text) returns text language sql immutable set search_path='' as $$
 select case when p_action like '%\_v1' then private.audit_dictionary_label(p_catalog,'action',regexp_replace(p_action,'(_preview|_apply)?_v[0-9]+$','')) else private.audit_dictionary_label(p_catalog,'event',p_action) end
$$;
create function private.audit_dictionary_code(p_catalog jsonb,p_field text,p_code text) returns text language sql immutable set search_path='' as $$
 select coalesce(p_catalog->'labels'->(case when p_field in ('before_cutoff','after_cutoff','no_show','package_usage','effect') then 'value:policy_effect' else 'value:'||p_field end)->>p_code,
  case when p_field like '%state' then p_catalog->'labels'->'state'->>p_code end)
$$;
create function private.audit_dictionary_value(p_catalog jsonb,p_field text,p_value jsonb,p_zone text,p_currency text) returns text language sql stable set search_path='' as $$
 select case jsonb_typeof(p_value) when 'boolean' then p_catalog->'boolean'->>(p_value#>>'{}') when 'null' then null
  when 'array' then (select string_agg(private.audit_dictionary_value(p_catalog,p_field,x,p_zone,p_currency),', ' order by n) from jsonb_array_elements(p_value) with ordinality z(x,n))
  else case when p_field like '%\_minor' and p_value#>>'{}' ~ '^-?[0-9]{1,18}$' then private.export_money((p_value#>>'{}')::bigint,p_currency)
   when p_value#>>'{}' ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$' and pg_input_is_valid(p_value#>>'{}','timestamp with time zone') then private.export_time((p_value#>>'{}')::timestamptz,p_zone)
   when p_field='weekdays' and p_value#>>'{}' ~ '^[1-7](, ?[1-7])*$' then (select string_agg(p_catalog->'weekdays'->>(btrim(d)::int-1),', ' order by n) from unnest(string_to_array(p_value#>>'{}',',')) with ordinality z(d,n))
   -- A comma separated list is named only when each of its parts is known.
   else coalesce(private.audit_dictionary_code(p_catalog,p_field,p_value#>>'{}'),(select case when bool_and(x.label is not null) then string_agg(x.label,', ' order by x.n) end from (select n,private.audit_dictionary_code(p_catalog,p_field,btrim(d)) label from unnest(string_to_array(p_value#>>'{}',',')) with ordinality z(d,n)) x),p_value#>>'{}') end end
$$;
create function private.audit_dictionary_changes(p_catalog jsonb,p_changes jsonb,p_zone text,p_currency text) returns text language sql stable set search_path='' as $$
 select string_agg(private.audit_dictionary_label(p_catalog,'field',c.field)||coalesce(' ('||c.label||')','')||case when c.new_value is null and c.old_value is null then ''
  when c.old_value is null then ': '||c.new_value else ': '||c.old_value||' → '||coalesce(c.new_value,'') end,'; ' order by c.n)
 from (select n,f.field,x->>'label' label,private.audit_dictionary_value(p_catalog,f.field,x->'old_value',p_zone,p_currency) old_value,private.audit_dictionary_value(p_catalog,f.field,x->'new_value',p_zone,p_currency) new_value
  from jsonb_array_elements(coalesce(nullif(p_changes,'null'),'[]')) with ordinality z(x,n)
  -- A rule names its parts by path; the last part is the field.
  cross join lateral (select case when x->>'field' like 'value.%' then regexp_replace(x->>'field','^.*\.','') else x->>'field' end field) f) c
$$;
create function private.audit_catalog_csv(items jsonb,p_org uuid,p_center uuid,p_catalog jsonb) returns jsonb language plpgsql stable set search_path='' as $$
declare csv bytea;byte_limit bigint:=private.export_byte_limit(p_org);zone text;
begin
 if p_catalog is null then return private.audit_center_csv(items,p_org,p_center);end if;
 select c.timezone into zone from core.centers c where c.org_id=p_org and c.id=p_center;
 -- Device, location, address and contact values are never written.
 select private.export_csv(array(select jsonb_array_elements_text(p_catalog->'headers')),
  coalesce(jsonb_agg(jsonb_build_array(x->>'id',to_char((x->>'created_at')::timestamptz at time zone zone,'YYYY-MM-DD HH24:MI:SS'),private.audit_dictionary_label(p_catalog,'module',x->>'module'),private.audit_dictionary_action(p_catalog,x->>'action'),
   case x->>'actor_state' when 'system' then private.audit_dictionary_label(p_catalog,'actor','system') when 'deleted' then private.audit_dictionary_label(p_catalog,'actor','deleted') else x->>'actor_display' end,
   private.audit_dictionary_label(p_catalog,'subject',x#>>'{subject,type}'),x#>>'{subject,id}',case when x#>>'{subject,type}'='report_jobs' then private.audit_dictionary_label(p_catalog,'value:report_kind',x->>'subject_title') else x->>'subject_title' end,
   private.audit_dictionary_label(p_catalog,'result',x->>'result'),private.audit_dictionary_label(p_catalog,'state',x->>'operation_state'),x->>'subject_person_display',x->>'reason',x->>'record_code',private.audit_dictionary_changes(p_catalog,x#>'{diff,changes}',zone,coalesce(x#>>'{amount,currency}',(select c->>'new_value' from jsonb_array_elements(case when jsonb_typeof(x#>'{diff,changes}')='array' then x#>'{diff,changes}' else '[]' end) c where c->>'field'='currency' limit 1))),private.audit_dictionary_label(p_catalog,'error',x->>'error_code')) order by n),'[]')) into csv
 from jsonb_array_elements(items) with ordinality visible(x,n);
 if octet_length(csv)>byte_limit then perform private.fail_plan_limit('max_export_bytes',octet_length(csv),byte_limit);end if;
 return jsonb_build_object('body',encode(csv,'base64'),'row_count',jsonb_array_length(items));
end$$;

create or replace function private.audit_discovery(r jsonb, p_org uuid, p_center uuid, p_actor uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare data jsonb; bounds private.offset_page_cursor; stamp timestamptz:=statement_timestamp(); descending boolean:=false; actions text[];
 results text[]; code_query text; org_reader boolean; manager boolean; finance boolean; imports boolean;
 page_ids uuid[]; total bigint; list_fingerprint text;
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
 -- result keeps its recorded-only meaning; outcome selects attempts too.
 if r?'result' and r->>'result'<>'recorded' then perform private.fail('VALIDATION_FAILED');end if;
 if r?'outcome' and r->>'outcome' not in ('recorded','rejected','failed','all') then perform private.fail('VALIDATION_FAILED');end if;
 results:=case when r->>'outcome'='all' then array['recorded','rejected','failed']
  else array[coalesce(r->>'outcome','recorded')] end;
 code_query:=lower(ltrim(btrim(r->>'query'),'#'));
 if code_query !~ '^[0-9a-f]{4,32}$' then code_query:=null;end if;
 org_reader:=private.is_org_reader(p_org,p_actor);
 manager:=private.is_manager(p_org,p_actor,p_center);
 finance:=org_reader or manager or private.p06_granted(p_org,p_actor,p_center,'finance.read');
 imports:=org_reader or manager or private.tracking_import_viewer(p_org,p_center,p_actor,false);
 if r->'export_csv' is distinct from 'true'::jsonb then
  descending:=private.audit_page_sort(r->'page')='created_at_desc';
  bounds:=private.offset_page_bounds((r->'page')-'sort',encode(extensions.digest(jsonb_build_object('account',p_account,'actor',p_actor,
   'request',case when descending then r-'page'-'request_id'||jsonb_build_object('sort','created_at_desc') else r-'page'-'request_id' end)::text,'sha256'),'hex'));
 end if;
 -- Which rows are listed, in which order and how many. Names are read here only
 -- for a search; changes, sessions and the other row details wait for the page.
 with events as materialized (
  select a.* from core.audit_events a where 'recorded'=any(results) and a.org_id=p_org and exists(select 1 from private.runtime_operations o where o.name=a.action)
  and (not r?'interval' or a.created_at>=(r#>>'{interval,starts_at}')::timestamptz and a.created_at<(r#>>'{interval,ends_at}')::timestamptz)
  and (r->>'module' is null or private.tracking_operation_module(a.action)=r->>'module')
  -- An import is its applying row, an export its starting row and a document
  -- its publication. An upload alone changes nothing.
  and a.action not in ('import_upload_prepare_v1','import_rows_process_v1','document_upload_prepare_v1','file_upload_complete_v1')
  and (a.action<>'report_build_v1' or a.diff->>'phase'='organization_data')
 ), account_rows as materialized (
  select x.* from private.audit_account_records(p_org,p_center,p_actor) x where 'recorded'=any(results)
  and (not r?'interval' or x.created_at>=(r#>>'{interval,starts_at}')::timestamptz and x.created_at<(r#>>'{interval,ends_at}')::timestamptz)
  and (r->>'module' is null or private.tracking_operation_module(x.action)=r->>'module')
 ), access_rows as materialized (
  select x.* from (select 1 where 'recorded'=any(results) and coalesce(r->>'module','SECURITY')='SECURITY') wanted
  cross join lateral private.audit_account_access(p_org,p_center,p_actor,p_account,(r#>>'{interval,starts_at}')::timestamptz,(r#>>'{interval,ends_at}')::timestamptz) x
 ), run_rows as materialized (
  -- An automation run is one row for all the records its worker wrote.
  select x.*,a.name from private.audit_automation_runs(p_org,p_center,org_reader or manager,null) x join core.automations a on a.org_id=p_org and a.id=x.automation_id
  where 'recorded'=any(results) and x.created_at<=stamp
  and (not r?'interval' or x.created_at>=(r#>>'{interval,starts_at}')::timestamptz and x.created_at<(r#>>'{interval,ends_at}')::timestamptz)
  and (r->>'module' is null or r->>'module'='M17')
 ), visible as materialized (
  select x.* from private.audit_visible_events(p_org,p_center,p_actor,(select array_agg(e.id) from events e),false) x
 ), attempts as materialized (
  select t.* from private.audit_attempts t where t.org_id=p_org and t.center_id=p_center
   and private.audit_operation_visibility(t.action) is distinct from 'hidden'
   and t.created_at>=stamp-interval '90 days'
   and (case when t.error_code in ('INTEGRITY_VIOLATION','SERVICE_UNAVAILABLE') then 'failed' else 'rejected' end)=any(results)
   and (not r?'interval' or t.created_at>=(r#>>'{interval,starts_at}')::timestamptz and t.created_at<(r#>>'{interval,ends_at}')::timestamptz)
   and (r->>'module' is null or private.tracking_operation_module(t.action)=r->>'module')
 ), attempt_subjects as materialized (
  select s.subject_table,s.subject_id,x.relation from (select distinct t.subject_table,t.subject_id from attempts t where t.subject_id is not null) s
  cross join lateral private.audit_subject_scope(p_org,p_center,s.subject_table,s.subject_id) x
  where private.audit_scope_readable(x.relation,x.gate,org_reader,manager,finance,imports)
 ), keys as materialized (
  select a.id,a.created_at,a.action,a.actor_person_id,case when a.subject_table='product_drafts' then st.subject_table else a.subject_table end subject_table,
   case when a.subject_table='product_drafts' then st.subject_id else a.subject_id end subject_id,st.subject_table label_table,st.subject_id label_id,st.scope,st.deleted
  from events a join visible st on st.event_id=a.id
  union all
  select t.id,t.created_at,t.action,t.actor_person_id,case when z.subject_table in ('settlement_requests','instructor_offers') then 'centers' else coalesce(z.subject_table,'centers') end,
   case when z.subject_table in ('settlement_requests','instructor_offers') then p_center else coalesce(z.subject_id,p_center) end,coalesce(z.subject_table,'centers'),coalesce(z.subject_id,p_center),coalesce(z.relation,'center'),false
  from attempts t left join attempt_subjects z on z.subject_table=t.subject_table and z.subject_id=t.subject_id
  union all
  select x.id,x.created_at,x.action,x.person_id,'people',x.person_id,'people',x.person_id,x.scope,false from account_rows x
  union all
  select x.id,x.created_at,x.action,x.person_id,'people',x.person_id,'people',x.person_id,x.scope,false from access_rows x
  union all
  select x.id,x.created_at,'automation_run_v1',x.initiator_person_id,'automations',x.automation_id,'automations',x.automation_id,'center',false from run_rows x
 ), labels as materialized (
  select z.label_table,z.label_id,l.title,pp.display_name person_display
  from (select distinct k.label_table,k.label_id from keys k where r->>'query' is not null) z left join lateral private.audit_subject_label(p_org,z.label_table,z.label_id) l on true
  left join core.people pp on pp.org_id=p_org and pp.id=private.p07_person_root(p_org,l.person_id)
 ), actor_names as materialized (
  select ids.actor_person_id,p.display_name from (select distinct k.actor_person_id from keys k where r->>'query' is not null) ids
  join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,ids.actor_person_id)
 ), listed as materialized (
  select a.id,a.scope,a.deleted,row_number() over(order by case when descending then a.created_at end desc,case when descending then a.id end desc,a.created_at,a.id) position
  from keys a left join labels label using(label_table,label_id) left join actor_names p using(actor_person_id)
 where (r->>'query' is null or a.action ilike '%'||(r->>'query')||'%' or a.action=any(actions) or p.display_name ilike '%'||(r->>'query')||'%'
  or label.title ilike '%'||(r->>'query')||'%' or label.person_display ilike '%'||(r->>'query')||'%' or a.subject_table ilike '%'||(r->>'query')||'%' or a.subject_id::text=r->>'query'
  or (code_query is not null and replace(a.id::text,'-','') like '%'||code_query))
 )
 select (select array_agg(x.id order by x.position) from listed x where bounds.page_limit is null or x.position>bounds.page_offset and x.position<=bounds.page_offset::bigint+bounds.page_limit),
  size.n,case when (bounds.has_cursor and not bounds.legacy) or bounds.page_offset::bigint+bounds.page_limit<size.n then
   (select 'v2:'||encode(sha256(convert_to(coalesce(string_agg(concat_ws(':',x.id,x.scope,x.deleted),',' order by x.position),''),'UTF8')),'hex') from listed x) end
 into page_ids,total,list_fingerprint from (select count(*) n from listed) size;
 with events as materialized (
  select a.* from core.audit_events a where a.org_id=p_org and a.id=any(page_ids)
 ), visible as materialized (
  select x.* from private.audit_visible_events(p_org,p_center,p_actor,(select array_agg(e.id) from events e),true) x
 ), attempts as materialized (
  select t.* from private.audit_attempts t where t.org_id=p_org and t.center_id=p_center and t.id=any(page_ids)
 ), attempt_subjects as materialized (
  select s.subject_table,s.subject_id,x.relation from (select distinct t.subject_table,t.subject_id from attempts t where t.subject_id is not null) s
  cross join lateral private.audit_subject_scope(p_org,p_center,s.subject_table,s.subject_id) x
  where private.audit_scope_readable(x.relation,x.gate,org_reader,manager,finance,imports)
 ), candidates as materialized (
  select a.id,a.org_id,a.action,case when a.subject_table='product_drafts' then st.subject_table else a.subject_table end subject_table,
   case when a.subject_table='product_drafts' then st.subject_id else a.subject_id end subject_id,st.subject_table label_table,st.subject_id label_id,st.scope,st.deleted subject_deleted,private.audit_recorded_reason(a) reason,a.diff,a.operation_id,a.actor_account_id,a.actor_person_id,
   a.created_at,'recorded'::text result,null::text error_code,null::text failure_reason,null::jsonb request_fields,null::jsonb account_changes,st.settings_sections,
   actor_session.session_id,actor_session.account_id session_account_id,actor_session.audit_event_id is not null session_linked,
   actor_session.session_started_at,actor_session.device,
   private.session_location_view(actor_session.country,actor_session.city,actor_session.asn,actor_session.provider,actor_session.country_changed) location
  from events a join visible st on st.event_id=a.id
  left join private.audit_event_sessions actor_session on actor_session.audit_event_id=a.id and actor_session.org_id=a.org_id
  union all
  select t.id,t.org_id,t.action,case when z.subject_table in ('settlement_requests','instructor_offers') then 'centers' else coalesce(z.subject_table,'centers') end,case when z.subject_table in ('settlement_requests','instructor_offers') then p_center else coalesce(z.subject_id,p_center) end,coalesce(z.subject_table,'centers'),coalesce(z.subject_id,p_center),coalesce(z.relation,'center'),false,null,null,null,t.actor_account_id,t.actor_person_id,
   t.created_at,case when t.error_code in ('INTEGRITY_VIOLATION','SERVICE_UNAVAILABLE') then 'failed' else 'rejected' end,t.error_code,t.failure_reason,
   -- A refused money command keeps its amounts from readers without finance.read.
   case when finance then t.request_fields else (select jsonb_agg(x order by n) from jsonb_array_elements(t.request_fields) with ordinality f(x,n) where x->>'path' !~ '(^|[._])(minor|currency)$') end,null::jsonb,null::jsonb,
   t.session_id,t.actor_account_id,t.session_id is not null,t.session_started_at,t.device,
   (select private.session_location_view(l.country,l.city,l.asn,l.provider,l.country_changed) from private.account_session_locations l
    where l.session_id=t.session_id and l.account_id=t.actor_account_id)
  from attempts t left join attempt_subjects z on z.subject_table=t.subject_table and z.subject_id=t.subject_id
  union all
  select x.id,p_org,x.action,'people',x.person_id,'people',x.person_id,x.scope,false,null,null,null,x.account_id,x.person_id,
   x.created_at,'recorded',null,null,null,x.changes,null,null,null,false,null,null,null
  from private.audit_account_records(p_org,p_center,p_actor) x where x.id=any(page_ids)
  union all
  select x.id,p_org,x.action,'people',x.person_id,'people',x.person_id,x.scope,false,null,null,null,x.account_id,x.person_id,
   x.created_at,'recorded',null,null,null,'[]',null,x.session_id,null,x.session_known,x.started_at,x.device,x.location
  from private.audit_account_access(p_org,p_center,p_actor,p_account,null,null,coalesce(page_ids,'{}')) x
  union all
  select x.id,p_org,'automation_run_v1','automations',x.automation_id,'automations',x.automation_id,'center',false,null,null,null,private.tracking_person_account(p_org,x.initiator_person_id),x.initiator_person_id,
   x.created_at,'recorded',null,null,null,'[]',null,null,null,false,null,null,null
  from private.audit_automation_runs(p_org,p_center,org_reader or manager,coalesce(page_ids,'{}')) x
 ), labels as materialized (
  select z.label_table,z.label_id,l.title,pp.display_name person_display
  from (select distinct c.label_table,c.label_id from candidates c) z left join lateral private.audit_subject_label(p_org,z.label_table,z.label_id) l on true
  left join core.people pp on pp.org_id=p_org and pp.id=private.p07_person_root(p_org,l.person_id)
 ), actor_names as materialized (
  select ids.actor_person_id,p.display_name from (select distinct actor_person_id from candidates) ids
  join core.people p on p.org_id=p_org and p.id=private.p07_person_root(p_org,ids.actor_person_id)
 ), listed as materialized (
  select a.created_at,a.id,a.action,a.subject_id,a.label_table,a.label_id,item
 from candidates a join labels label using(label_table,label_id) left join actor_names p using(actor_person_id)
 left join core.operation_receipts receipt on receipt.org_id=a.org_id and receipt.id=a.operation_id
 left join private.account_session_labels session_label on session_label.session_id=a.session_id and session_label.account_id=a.session_account_id
 left join lateral(select jsonb_agg(jsonb_build_object('field',k,'old_value',null,'new_value',v) order by k) v from jsonb_each(coalesce(a.diff,'{}')) d(k,v)
  where k in ('state','version','progress_count','total_count') and jsonb_typeof(v) in ('string','number','boolean','null')) changes on true
 cross join lateral (select case when a.account_changes is not null then nullif(a.account_changes,'[]') when a.result='recorded' then private.audit_detail_changes(p_org,a.action,a.subject_table,a.subject_id,a.diff) end v) details
 cross join lateral (
  select a.id,a.action,jsonb_build_object('type',a.subject_table,'id',a.subject_id) subject,coalesce(p.display_name,'System') actor_display,
   a.created_at,a.reason,case when changes.v is not null or details.v is not null then jsonb_build_object('changes',coalesce(changes.v,'[]')||coalesce(details.v,'[]')) end diff,
   case when a.action='automation_run_v1' then 'M17' when a.action like '%\_v1' then private.tracking_operation_module(a.action) else 'SECURITY' end module,a.result,a.operation_id,
   coalesce(label.title,label.person_display) subject_title,label.person_display subject_person_display,receipt.state operation_state,
   case when a.session_linked then jsonb_build_object('device',a.device,'label',session_label.label,
    'started_at',a.session_started_at,'location',a.location,'active',a.session_id is not null and exists(select 1 from auth.sessions s
     where s.id=a.session_id and (s.not_after is null or s.not_after>now()))) end actor_session,
   upper(right(replace(a.id::text,'-',''),8)) record_code,a.settings_sections,a.error_code,a.failure_reason,a.request_fields,
   private.audit_actor_state(a.actor_account_id,a.actor_person_id) actor_state,a.scope,a.subject_deleted
 ) item
 )
 select case when r->'export_csv'='true'::jsonb then
  (select private.audit_catalog_csv(coalesce(jsonb_agg(to_jsonb(x.item)-'actor_session'||case when (to_jsonb(x.item)->>'result')='recorded' then jsonb_build_object('diff',private.audit_listed_details(p_org,x.id,x.action,x.subject_id,to_jsonb(x.item)->'diff',finance)->'diff') else '{}' end order by x.created_at,x.id),'[]'),p_org,p_center,r->'_audit_catalog') from listed x)
 else private.offset_page_result(
  (select coalesce(jsonb_agg(to_jsonb(x.item)-case when to_jsonb(x.item)->>'subject_title' is null then 'subject_title' else '' end||jsonb_build_object('subject_context',private.audit_subject_context(p_org,x.label_table,x.label_id))||case when (to_jsonb(x.item)->>'result')='recorded' then private.audit_listed_details(p_org,x.id,x.action,x.subject_id,to_jsonb(x.item)->'diff',finance) else '{"amount":null,"effects":null,"job_result":null,"contains_personal_data":null,"affected_session_count":null}' end
   ||private.audit_tracking_link(p_org,p_center,x.id,x.action,p_account,org_reader,manager) order by array_position(page_ids,x.id)),'[]') from listed x),
  bounds,total,list_fingerprint,null,stamp)
  ||jsonb_build_object('total_count',total,'retention',jsonb_build_object('recorded','until_organization_erasure','attempt_days',90)) end into data;
 return data;
end
$function$;

create or replace function private.work_export_start(p_kind text,r jsonb,p_org uuid,p_center uuid,p_actor uuid,p_account uuid,p_job uuid) returns jsonb language plpgsql set search_path='' as $$
declare request jsonb;centers uuid[];
begin
 if r?'interval' and (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
 if r?'query_actions' and (r->>'query' is null or jsonb_typeof(r->'query_actions')<>'array') or r?'result' and r->>'result'<>'recorded' or r?'outcome' and r->>'outcome' not in ('recorded','rejected','failed','all') then perform private.fail('VALIDATION_FAILED');end if;
 request:=jsonb_build_object('client_api_version',r->'client_api_version','request_id',r->'request_id','org_id',p_org,'operation_key',r->'operation_key','report',p_kind,
  'filters',case when p_kind='audit_log' then r-array['client_api_version','request_id','org_id','center_id','operation_key'] else '{}' end)
  ||case when p_center is not null then jsonb_build_object('center_id',p_center) else '{}' end;
 centers:=private.work_export_scope(request,p_org,p_center,p_actor);
 if p_kind='audit_log' then request:=request||jsonb_build_object('audit_template_id',private.audit_report_pick(p_org,p_account));end if;
 return private.p06_enqueue_report(request,p_org,p_center,p_actor,p_account,p_job,centers,null);
end$$;

create or replace function private.work_export_build(c private.p06_jobs) returns table(body bytea,mime text,row_count bigint) language plpgsql set search_path='' as $$
declare asked timestamptz;filters jsonb:=c.request->'filters';made jsonb;
begin
 perform private.work_export_scope(c.request,c.org_id,c.center_id,c.person_id);
 select j.created_at into asked from core.report_jobs j where j.org_id=c.org_id and j.id=c.job_id;
 if c.request->>'report'='organization_data' then
  return query select x.body,'application/zip',x.row_count from private.organization_export_archive(c.org_id,asked,private.export_byte_limit(c.org_id)) x;return;
 end if;
 if c.request->>'audit_template_id' is not null then
  select filters||jsonb_build_object('_audit_catalog',(t.content->>'text')::jsonb) into filters
  from private.content_templates t where t.id=(c.request->>'audit_template_id')::uuid
   and t.scope_key='platform' and t.code='report.audit' and t.channel='report' and t.state='published'
   and not exists(select 1 from private.content_invalidations i where i.template_id=t.id);
  if filters is null then perform private.fail('INTEGRITY_VIOLATION');end if;
 end if;
 made:=private.audit_discovery(filters||jsonb_build_object('export_csv',true,'interval',jsonb_build_object('starts_at',coalesce(filters#>>'{interval,starts_at}','1970-01-01T00:00:00Z'),
  'ends_at',greatest(least(coalesce((filters#>>'{interval,ends_at}')::timestamptz,asked),asked),coalesce((filters#>>'{interval,starts_at}')::timestamptz,'-infinity')+interval '1 microsecond'))),c.org_id,c.center_id,c.person_id,c.account_id);
 return query select decode(made->>'body','base64'),'text/csv',(made->>'row_count')::bigint;
end$$;

do $grants$
declare f regprocedure;
begin
 foreach f in array array['private.audit_dictionary_complete(jsonb)','private.audit_report_pick(uuid,uuid)',
  'private.audit_dictionary_label(jsonb,text,text)','private.audit_dictionary_action(jsonb,text)','private.audit_dictionary_code(jsonb,text,text)',
  'private.audit_dictionary_value(jsonb,text,jsonb,text,text)','private.audit_dictionary_changes(jsonb,jsonb,text,text)','private.audit_catalog_csv(jsonb,uuid,uuid,jsonb)']::regprocedure[] loop
  execute format('revoke all on function %s from public,anon,authenticated',f);execute format('grant execute on function %s to service_role',f);
 end loop;
end$grants$;
commit;
